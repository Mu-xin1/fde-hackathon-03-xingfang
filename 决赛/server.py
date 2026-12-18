"""本地销售助手，提供静态页面及无会话的业务接口。"""
import argparse
import json
import mimetypes
import os
import threading
import time
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from socketserver import TCPServer
from urllib.parse import urlsplit

from core.agentos_client import get_agentos_config, get_cached_results, get_public_status, probe_agent, set_runtime_config
from core.fde_engine import apply_standard_s01_mutation
from core.llm_task_loop import TaskLoopRunner, get_llm_config
from core.pilot import calculate
from generate_deliverables import validate_input, render_materials, compare_materials

ROOT = Path(__file__).resolve().parent
FILES = {"index.html", "data/public.json", "data/retest_sample_bakery.json",
         "data/pilot_orders.csv", "data/pilot_mapping.csv"}
FILES.update("static/" + p.name for p in (ROOT / "static").iterdir()
             if p.suffix in {".css", ".js", ".woff2", ".png", ".webp", ".ico"})
MAX_BODY = 8 * 1024 * 1024
MODEL_SLOTS = threading.BoundedSemaphore(4)
_JOBS_LOCK = threading.Lock()
_AGENTOS_JOBS = {}
_AGENTOS_JOB_ORDER = []


def start_agentos_job(payload, data):
    """在后台线程启动商汤 AgentOS 调用并立即返回 job_id，供前端短轮询穿透 Cloudflare 100s 524 与反代缓冲。"""
    validate_input(payload)
    if len(payload["visit_records"]) != 1:
        raise ValueError("请选择一位客户再操作。")
    task = data.get("task") or "visit"
    if task == "coach":
        slot = "coach"
    elif task == "chain":
        slot = "chain" if get_agentos_config("chain")["configured"] else "visit"
    else:
        slot = "visit"
    cfg = get_agentos_config(slot)
    if not cfg["configured"]:
        target_name = get_agentos_config("chain")["name"] if task == "chain" else cfg["name"]
        raise ValueError(f"请先配置商汤 AgentOS「{target_name}」的 API Key（点击顶部「商汤 AgentOS」连接）。")

    job_id = str(uuid.uuid4())
    label_map = {
        "coach": "新人陪练原话复评",
        "chain": "连锁运营/IT双卡分析",
        "change": "条件变更对比分析",
        "visit": "单店拜访事实分析",
    }
    started = time.monotonic()
    job = {
        "job_id": job_id,
        "done": False,
        "ok": None,
        "stage": 1,
        "status": "connecting",
        "task": task,
        "slot": slot,
        "label": label_map.get(task, "智能体调用"),
        "agent_name": cfg["name"],
        "version": cfg["version"],
        "task_id": "",
        "conversation_id": "",
        "started_mono": started,
        "elapsed_ms": 0,
        "partial_answer": "",
        "result": None,
        "error": "",
    }
    with _JOBS_LOCK:
        _AGENTOS_JOBS[job_id] = job
        _AGENTOS_JOB_ORDER.append(job_id)
        while len(_AGENTOS_JOB_ORDER) > 24:
            old_id = _AGENTOS_JOB_ORDER.pop(0)
            _AGENTOS_JOBS.pop(old_id, None)

    def worker():
        from core.advisor import agentos_deep_analyze

        def on_event(ev):
            ev_type = ev.get("type") or "status"
            with _JOBS_LOCK:
                job["elapsed_ms"] = int((time.monotonic() - started) * 1000)
                if ev.get("task_id"):
                    job["task_id"] = ev["task_id"]
                if ev.get("conversation_id"):
                    job["conversation_id"] = ev["conversation_id"]
                if ev_type == "status":
                    st = str(ev.get("status") or "")
                    if st:
                        job["status"] = st
                    if st == "accepted":
                        job["stage"] = max(job["stage"], 2)
                    elif st:
                        job["stage"] = max(job["stage"], 3)
                elif ev_type == "chunk":
                    job["stage"] = 3
                    job["status"] = "running"
                    if ev.get("answer"):
                        job["partial_answer"] = ev["answer"]

        try:
            result = agentos_deep_analyze(payload, data, on_event=on_event)
            with _JOBS_LOCK:
                job["elapsed_ms"] = int((time.monotonic() - started) * 1000)
                job["stage"] = 4
                job["status"] = "completed"
                job["result"] = result
                job["ok"] = True
                job["done"] = True
        except ValueError as exc:
            with _JOBS_LOCK:
                job["elapsed_ms"] = int((time.monotonic() - started) * 1000)
                job["status"] = "error"
                job["error"] = str(exc)
                job["ok"] = False
                job["done"] = True
        except Exception:
            with _JOBS_LOCK:
                job["elapsed_ms"] = int((time.monotonic() - started) * 1000)
                job["status"] = "error"
                job["error"] = "商汤 AgentOS 调用异常，已保留本地规则结果。"
                job["ok"] = False
                job["done"] = True

    threading.Thread(target=worker, daemon=True).start()
    return {
        "job_id": job_id,
        "done": False,
        "stage": 1,
        "status": "connecting",
        "label": job["label"],
        "agent_name": job["agent_name"],
        "version": job["version"],
    }


def get_agentos_job_snapshot(job_id):
    with _JOBS_LOCK:
        job = _AGENTOS_JOBS.get(job_id)
        if not job:
            return None
        elapsed = job["elapsed_ms"] if job["done"] else int((time.monotonic() - job["started_mono"]) * 1000)
        return {
            "job_id": job["job_id"],
            "done": job["done"],
            "ok": job["ok"],
            "stage": job["stage"],
            "status": job["status"],
            "task": job["task"],
            "slot": job["slot"],
            "label": job["label"],
            "agent_name": job["agent_name"],
            "version": job["version"],
            "task_id": job["task_id"],
            "conversation_id": job["conversation_id"],
            "elapsed_ms": elapsed,
            "partial_answer": job["partial_answer"],
            "result": job["result"],
            "error": job["error"],
        }


def route(path, data):
    if path == "/api/pilot":
        return calculate(data)
    if path == "/api/agentos/config":
        status = set_runtime_config(data)
        probes = {}
        if data.get("probe") is True:
            for slot in ("visit", "coach", "chain"):
                if status["agents"][slot]["configured"]:
                    try:
                        probes[slot] = probe_agent(slot)
                    except ValueError as err:
                        probes[slot] = {"ok": False, "error": str(err)}
        return {"status": get_public_status(), "probes": probes}
    payload = data.get("payload")
    validate_input(payload)
    if path == "/api/validate":
        return {"count": len(payload["visit_records"])}
    if len(payload["visit_records"]) != 1:
        raise ValueError("请选择一位客户再操作。")
    if path == "/api/mutate":
        return apply_standard_s01_mutation(payload)
    if path == "/api/agentos/analyze":
        from core.advisor import agentos_deep_analyze
        return agentos_deep_analyze(payload, data)
    if path not in {"/api/advice", "/api/generate", "/api/score", "/api/reply", "/api/ask"}:
        raise ValueError("此操作不可用。")
    cfg = get_llm_config() if data.get("use_model") is True else {}
    worker = TaskLoopRunner()
    if not MODEL_SLOTS.acquire(timeout=2):
        raise ValueError("正在处理其他请求，请稍后重试。")
    try:
        if path == "/api/advice":
            from core.advisor import analyze
            result = analyze(payload, data, cfg)
            if "materials" in result:
                materials = result["materials"]
                result["markdown"] = render_materials(materials)
                result["diff"] = compare_materials(data["previous"], materials) if data.get("previous") else []
            return result
        if path == "/api/generate":
            materials = worker.generate_materials(payload, config=cfg)
            previous = data.get("previous")
            diff = compare_materials(previous, materials) if previous else []
            return {"materials": materials, "markdown": render_materials(materials), "diff": diff}
        if payload["visit_records"][0]["kind"] != "单店":
            raise ValueError("请先选择单店客户。")
        answer = data.get("answer")
        if not isinstance(answer, str) or not answer.strip() or len(answer) > 12000:
            raise ValueError("请输入 1 至 12000 字的内容。")
        if path == "/api/score":
            return worker.evaluate_practice(payload, answer, config=cfg, signals=data.get("signals"))
        if path == "/api/ask":
            from core.visit_questions import respond
            return respond(payload, answer, cfg, signals=data.get("signals"), include_context=data.get("include_context") is True)
        turn = data.get("turn", 1)
        if type(turn) is not int or not 1 <= turn <= 20:
            raise ValueError("练习轮次无效，请重新开始练习。")
        return worker.owner_reply(payload, answer, turn=turn, config=cfg, signals=data.get("signals"))
    finally:
        MODEL_SLOTS.release()


class Handler(BaseHTTPRequestHandler):
    def send_content(self, code, content, mime):
        self.send_response(code)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; "
                         "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
                         "connect-src 'self' https://dashscope.aliyuncs.com https://dashscope-intl.aliyuncs.com "
                         "https://*.cn-beijing.maas.aliyuncs.com https://*.ap-southeast-1.maas.aliyuncs.com")
        self.end_headers()
        self.wfile.write(content)

    def send_json(self, code, obj):
        content = json.dumps(obj, ensure_ascii=False, allow_nan=False).encode()
        self.send_content(code, content, "application/json")

    def is_loopback_client(self):
        return (self.client_address[0] in ("127.0.0.1", "::1") and
                urlsplit("//" + self.headers.get("Host", "")).hostname in ("127.0.0.1", "localhost", "::1"))

    def private_model_allowed(self):
        # The standard-library server can also run on a shared host. Never offer
        # its credentials to remote users or another origin on the same network.
        return (self.server.server_address[0] in ("127.0.0.1", "::1") and
                self.is_loopback_client())

    def agentos_invoke_allowed(self):
        return self.is_loopback_client() or bool(getattr(self.server, "share_agentos", False))

    def do_GET(self):
        path = urlsplit(self.path).path.lstrip("/") or "index.html"
        if path == "api/status":
            from core.advisor import approved_target
            cfg = get_llm_config() if self.private_model_allowed() else {}
            destination = approved_target(cfg)
            self.send_json(200, {"online": bool(destination), "target": destination,
                                 "model": cfg.get("model") if destination else "",
                                 "agentos": get_public_status() if self.agentos_invoke_allowed() else {"online": False, "agents": {}, "recent_traces": []}})
        elif path == "api/agentos/status":
            self.send_json(200, get_public_status() if self.agentos_invoke_allowed() else {"online": False, "agents": {}, "recent_traces": []})
        elif path == "api/agentos/results":
            self.send_json(200, {"results": get_cached_results() if self.agentos_invoke_allowed() else []})
        elif path.startswith("api/agentos/jobs/"):
            if not self.agentos_invoke_allowed():
                return self.send_json(403, {"error": "当前服务未开启 AgentOS 共享，请加 --share 参数启动。"})
            job_id = path[len("api/agentos/jobs/"):].strip("/")
            snap = get_agentos_job_snapshot(job_id)
            if not snap:
                return self.send_json(404, {"error": "未找到对应的推理任务。"})
            self.send_json(200, snap)
        elif path in FILES and (ROOT / path).is_file():
            mime = mimetypes.guess_type(path)[0] or "application/octet-stream"
            self.send_content(200, (ROOT / path).read_bytes(), mime)
        else:
            self.send_json(404, {"error": "文件不存在。"})

    def do_POST(self):
        try:
            origin = self.headers.get("Origin")
            allowed_hosts = {self.headers.get("Host", "")}
            if getattr(self.server, "share_agentos", False):
                xfh = (self.headers.get("X-Forwarded-Host") or "").split(",")[0].strip()
                if xfh:
                    allowed_hosts.add(xfh)
            if origin and urlsplit(origin).netloc not in allowed_hosts:
                return self.send_json(403, {"error": "请从本应用发起请求。"})
            if self.headers.get_content_type() != "application/json":
                return self.send_json(415, {"error": "请提交 JSON 数据。"})
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_BODY:
                raise ValueError("请求为空或超过 8 MB，请缩小文件。")
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError("请检查提交的数据格式。")
            req_path = urlsplit(self.path).path
            if req_path == "/api/agentos/config" and not self.is_loopback_client():
                mutation_keys = {
                    "clear", "visit_api_key", "coach_api_key", "chain_api_key",
                    "visit_agent_id", "coach_agent_id", "chain_agent_id",
                    "visit_version", "coach_version", "chain_version", "insecure_tls",
                }
                has_mutation = any(data.get(k) for k in mutation_keys)
                if not self.agentos_invoke_allowed() or has_mutation:
                    return self.send_json(403, {"error": "当前为共享访问，已复用主机商汤配置（无需重填密钥）；如需修改密钥请在本机打开 http://127.0.0.1:8765/。"})
                # 远程共享模式下允许只读实测连通性（probe），不改写任何配置
                probes = {}
                st = get_public_status()
                if data.get("probe") is True:
                    for slot in ("visit", "coach", "chain"):
                        if st["agents"][slot]["configured"]:
                            try:
                                probes[slot] = probe_agent(slot)
                            except ValueError as err:
                                probes[slot] = {"ok": False, "error": str(err)}
                return self.send_json(200, {"status": get_public_status(), "probes": probes, "readonly_remote": True})
            if (data.get("provider") == "agentos" or req_path in ("/api/agentos/analyze", "/api/agentos/stream", "/api/agentos/jobs")) and not self.agentos_invoke_allowed():
                return self.send_json(403, {"error": "当前服务未开启局域网 AgentOS 共享，请加 --share 参数启动。"})
            if data.get("use_model") is True and not self.private_model_allowed():
                return self.send_json(403, {"error": "当前服务不允许使用本机模型配置。"})
            if req_path == "/api/agentos/jobs":
                return self.send_json(200, start_agentos_job(data.get("payload"), data))
            if req_path == "/api/agentos/stream":
                return self.handle_agentos_stream(data)
            self.send_json(200, route(req_path, data))
        except (BrokenPipeError, ConnectionResetError):
            return
        except (KeyError, IndexError, TypeError, AttributeError, UnicodeError, json.JSONDecodeError):
            self.send_json(400, {"error": "字段缺失或内容格式不正确，请核对样例。"})
        except ValueError as exc:
            self.send_json(400, {"error": str(exc)})
        except Exception:
            self.send_json(500, {"error": "处理失败，请检查资料或重新启动服务后重试。"})

    def handle_agentos_stream(self, data):
        """将商汤 AgentOS 的 SSE 实时进度与增量正文持续透传到前端，避免长耗时任务被浏览器超时掐断。"""
        payload = data.get("payload")
        validate_input(payload)
        if len(payload["visit_records"]) != 1:
            raise ValueError("请选择一位客户再操作。")

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Connection", "close")
        self.end_headers()

        write_lock = threading.Lock()
        client_alive = {"ok": True}
        started = time.monotonic()

        def send_sse(event_name, obj):
            if not client_alive["ok"]:
                return
            chunk = f"event: {event_name}\ndata: {json.dumps(obj, ensure_ascii=False, allow_nan=False)}\n\n".encode("utf-8")
            with write_lock:
                if not client_alive["ok"]:
                    return
                try:
                    self.wfile.write(chunk)
                    self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, OSError):
                    client_alive["ok"] = False

        stop_hb = threading.Event()

        def heartbeat():
            while not stop_hb.wait(8.0):
                if not client_alive["ok"]:
                    break
                send_sse("heartbeat", {"elapsed_ms": int((time.monotonic() - started) * 1000)})

        hb_thread = threading.Thread(target=heartbeat, daemon=True)
        hb_thread.start()

        try:
            from core.advisor import agentos_deep_analyze

            def on_event(ev):
                send_sse(ev.get("type") or "status", ev)

            result = agentos_deep_analyze(payload, data, on_event=on_event)
            send_sse("result", result)
        except ValueError as exc:
            send_sse("error", {"error": str(exc)})
        except Exception:
            send_sse("error", {"error": "商汤 AgentOS 流式调用异常，已保留本地规则结果。"})
        finally:
            stop_hb.set()
            hb_thread.join(timeout=0.5)


class VisitServer(ThreadingHTTPServer):
    def server_bind(self):
        # This HTTP service needs only the bound IP and port. A reverse DNS lookup
        # can stall startup on a disconnected machine before the browser opens.
        TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address[:2]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="启动行访销售助手")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=int(os.getenv("PORT", "8765")))
    parser.add_argument("--open", action="store_true", help="启动后打开浏览器")
    parser.add_argument("--share", action="store_true", help="允许同局域网队友体验已配置的 AgentOS 实时调用（仅本机可改密钥）")
    args = parser.parse_args()
    try:
        server = VisitServer((args.host, args.port), Handler)
        server.share_agentos = bool(args.share)
    except OSError as error:
        parser.error(f"无法监听 {args.host}:{args.port}，可改用 --port 8766。{error}")
    display_host = "127.0.0.1" if args.host in ("0.0.0.0", "") else args.host
    url = f"http://{display_host}:{server.server_port}/"
    mode_note = "（已开启局域网协作共享）" if args.share else ""
    print(f"行访销售助手已启动  {url}  {mode_note}  按 Ctrl+C 结束。", flush=True)
    if args.open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
