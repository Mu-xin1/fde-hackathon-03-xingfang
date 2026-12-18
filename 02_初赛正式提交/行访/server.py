"""本地销售助手，提供静态页面及无会话的业务接口。"""
import argparse
import json
import mimetypes
import os
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from socketserver import TCPServer
from urllib.parse import urlsplit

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


def route(path, data):
    if path == "/api/pilot":
        return calculate(data)
    payload = data.get("payload")
    validate_input(payload)
    if path == "/api/validate":
        return {"count": len(payload["visit_records"])}
    if len(payload["visit_records"]) != 1:
        raise ValueError("请选择一位客户再操作。")
    if path == "/api/mutate":
        return apply_standard_s01_mutation(payload)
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

    def private_model_allowed(self):
        # The standard-library server can also run on a shared host. Never offer
        # its credentials to remote users or another origin on the same network.
        return (self.server.server_address[0] in ("127.0.0.1", "::1") and
                self.client_address[0] in ("127.0.0.1", "::1") and
                urlsplit("//" + self.headers.get("Host","")).hostname in ("127.0.0.1","localhost","::1"))

    def do_GET(self):
        path = urlsplit(self.path).path.lstrip("/") or "index.html"
        if path == "api/status":
            from core.advisor import approved_target
            cfg = get_llm_config() if self.private_model_allowed() else {}
            destination = approved_target(cfg)
            self.send_json(200, {"online": bool(destination), "target": destination,
                                 "model": cfg.get("model") if destination else ""})
        elif path in FILES and (ROOT / path).is_file():
            mime = mimetypes.guess_type(path)[0] or "application/octet-stream"
            self.send_content(200, (ROOT / path).read_bytes(), mime)
        else:
            self.send_json(404, {"error": "文件不存在。"})

    def do_POST(self):
        try:
            origin = self.headers.get("Origin")
            if origin and urlsplit(origin).netloc != self.headers.get("Host"):
                return self.send_json(403, {"error": "请从本应用发起请求。"})
            if self.headers.get_content_type() != "application/json":
                return self.send_json(415, {"error": "请提交 JSON 数据。"})
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_BODY:
                raise ValueError("请求为空或超过 8 MB，请缩小文件。")
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError("请检查提交的数据格式。")
            if data.get("use_model") is True and not self.private_model_allowed():
                return self.send_json(403, {"error": "当前服务不允许使用本机模型配置。"})
            self.send_json(200, route(urlsplit(self.path).path, data))
        except (BrokenPipeError, ConnectionResetError):
            return
        except (KeyError, IndexError, TypeError, AttributeError, UnicodeError, json.JSONDecodeError):
            self.send_json(400, {"error": "字段缺失或内容格式不正确，请核对样例。"})
        except ValueError as exc:
            self.send_json(400, {"error": str(exc)})
        except Exception:
            self.send_json(500, {"error": "处理失败，请检查资料或重新启动服务后重试。"})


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
    args = parser.parse_args()
    try:
        server = VisitServer((args.host, args.port), Handler)
    except OSError as error:
        parser.error(f"无法监听 {args.host}:{args.port}，可改用 --port 8766。{error}")
    url = f"http://{args.host}:{server.server_port}/"
    print(f"行访销售助手已启动  {url}    按 Ctrl+C 结束。", flush=True)
    if args.open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
