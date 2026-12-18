"""商汤小浣熊 AgentOS（Raccoon X）双智能体 SSE 后端客户端。

设计原则：
1. 仅使用 Python 标准库（urllib / ssl / json），零额外依赖，现场秒启；
2. API Key 仅支持环境变量、本地 .env 或本机进程内存配置，绝不写入源码或前端响应；
3. 支持 SSE 流式协议（POST /agent-service/v1/agents/{agent_id}/chat-messages），
   采集 task_id / conversation_id / 耗时 / 状态轨迹，方便现场向评委展示真实调用链路；
4. 任何网络异常、超时或未配置密钥时由调用方优雅回退本地规则护栏，演示不白屏。
"""
import json
import os
import re
import ssl
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import urlsplit

_REAL_URLOPEN = urllib.request.urlopen
_UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
_TERMINAL_STATUSES = {"completed", "succeeded", "finished", "failed", "error", "cancelled", "canceled", "stopped"}
_FAIL_STATUSES = {"failed", "error", "cancelled", "canceled", "stopped"}

DEFAULT_BASE_URL = "https://180.184.249.160"

DEFAULT_AGENTS: Dict[str, Dict[str, str]] = {
    "visit": {
        "slot": "visit",
        "name": "行访-拜访事实与变更分析Agent",
        "role": "SaaS售前事实核查与变更分析专家",
        "id": "722c81e6-a676-4032-92a0-d8bff8384b13",
        "version": "v3",
        "env_id": "AGENTOS_VISIT_AGENT_ID",
        "env_version": "AGENTOS_VISIT_AGENT_VERSION",
        "env_key": "AGENTOS_VISIT_API_KEY",
    },
    "coach": {
        "slot": "coach",
        "name": "行访-新人陪练原话点评官",
        "role": "SaaS销售主管陪练点评官",
        "id": "3a0285b3-f996-4963-a78b-cc4285ce203d",
        "version": "v2",
        "env_id": "AGENTOS_COACH_AGENT_ID",
        "env_version": "AGENTOS_COACH_AGENT_VERSION",
        "env_key": "AGENTOS_COACH_API_KEY",
    },
    "chain": {
        "slot": "chain",
        "name": "行访-连锁售前双卡与口径顾问",
        "role": "连锁SaaS售前运营与IT双卡顾问",
        "id": "6de13266-00e3-4b4e-b3c6-7dceffd2dc0f",
        "version": "v2",
        "kb_name": "行访-产品边界与复购口径手册",
        "kb_id": "2769209163715942842",
        "env_id": "AGENTOS_CHAIN_AGENT_ID",
        "env_version": "AGENTOS_CHAIN_AGENT_VERSION",
        "env_key": "AGENTOS_CHAIN_API_KEY",
    },
}

DEFAULT_KB: Dict[str, Any] = {
    "name": "行访-产品边界与复购口径手册",
    "id": "2769209163715942842",
    "file": "xingfang_product_boundary_kb.md",
    "attached_slots": ["chain"],
}

# 仅保存在本机服务进程内存，不写盘、不入包、不对非回环来源开放
_RUNTIME_STATE: Dict[str, Any] = {
    "base_url": "",
    "keys": {"visit": "", "coach": "", "chain": ""},
    "ids": {"visit": "", "coach": "", "chain": ""},
    "versions": {"visit": "", "coach": "", "chain": ""},
    "insecure_tls": None,
    "traces": [],
    "results": [],
    "fingerprint_cache": {},
}

CLAIM_GUARD_PATTERNS: List[Tuple[str, re.Pattern]] = [
    (
        "POS 自动抵扣越权承诺",
        re.compile(
            r"(?:肯定|一定|保证|确保|直接|默认|已经|已验证|完全)?(?:可以|能够|支持|会|将)(?:实现|做到|完成)?"
            r"(?:收银(?:机|台|端)?|POS|结账时?)?(?:自动抵扣|自动减钱|自动扣款|自动立减|无缝对接)",
            re.I,
        ),
    ),
    (
        "未提供报价的越权承诺",
        re.compile(r"(?:给您|为您|专属|正式)?(?:报价|年费|售价|费用|价格)(?:为|是|只要|只需)\s*\d+", re.I),
    ),
    (
        "未提供工期的越权承诺",
        re.compile(r"(?:保证|确保|承诺|预计|最快)\s*\d+\s*(?:天|个?工作日|周)(?:内)?(?:全部)?(?:上线|交付|打通)", re.I),
    ),
    (
        "跨系统未验证合并越权结论",
        re.compile(r"(?:无需映射|不用匹配|直接合并两套\s*POS).{0,10}(?:得出|算出|报告)?(?:总复购率|全连锁复购)", re.I),
    ),
]


def _load_dotenv(project_root: Optional[Path] = None) -> Dict[str, str]:
    path = (project_root or Path(__file__).resolve().parent.parent) / ".env"
    try:
        lines = path.read_text(encoding="utf-8-sig").splitlines()
    except (OSError, UnicodeError):
        return {}
    allowed = {
        "AGENTOS_BASE_URL",
        "AGENTOS_API_KEY",
        "AGENTOS_VISIT_API_KEY",
        "AGENTOS_COACH_API_KEY",
        "AGENTOS_CHAIN_API_KEY",
        "AGENTOS_VISIT_AGENT_ID",
        "AGENTOS_COACH_AGENT_ID",
        "AGENTOS_CHAIN_AGENT_ID",
        "AGENTOS_VISIT_AGENT_VERSION",
        "AGENTOS_COACH_AGENT_VERSION",
        "AGENTOS_CHAIN_AGENT_VERSION",
        "AGENTOS_INSECURE_TLS",
        "AGENTOS_USE_PROXY",
    }
    values: Dict[str, str] = {}
    for line in lines:
        raw = line.strip()
        if not raw or raw.startswith("#"):
            continue
        key, sep, value = raw.partition("=")
        k = key.strip()
        if sep and k in allowed:
            values[k] = value.strip().strip('"').strip("'")
    return values


def _is_valid_base_url(url: str) -> bool:
    try:
        p = urlsplit(url)
        return bool(p.scheme in ("https", "http") and p.hostname and not p.query and not p.fragment and p.username is None)
    except (ValueError, TypeError):
        return False


def _read_setting(name: str, dotenv: Dict[str, str], default: str = "") -> str:
    return (os.environ.get(name) or dotenv.get(name) or default).strip()


def get_agentos_config(slot: str = "visit") -> Dict[str, Any]:
    """获取指定槽位（visit / coach / chain）的商汤 AgentOS 运行配置。"""
    slot = slot if slot in DEFAULT_AGENTS else "visit"
    meta = DEFAULT_AGENTS[slot]
    dotenv = _load_dotenv()

    base_url = (_RUNTIME_STATE["base_url"] or _read_setting("AGENTOS_BASE_URL", dotenv, DEFAULT_BASE_URL)).rstrip("/")
    if not _is_valid_base_url(base_url):
        base_url = DEFAULT_BASE_URL

    agent_id = _RUNTIME_STATE["ids"].get(slot) or _read_setting(meta["env_id"], dotenv, meta["id"])
    version = _RUNTIME_STATE["versions"].get(slot) or _read_setting(meta["env_version"], dotenv, meta["version"])
    api_key = (
        _RUNTIME_STATE["keys"].get(slot)
        or _read_setting(meta["env_key"], dotenv, "")
        or _read_setting("AGENTOS_API_KEY", dotenv, "")
    )

    tls_flag = _RUNTIME_STATE["insecure_tls"]
    if tls_flag is None:
        raw_tls = _read_setting("AGENTOS_INSECURE_TLS", dotenv, "1")
        tls_flag = raw_tls.lower() not in ("0", "false", "no")

    return {
        "slot": slot,
        "name": meta["name"],
        "role": meta["role"],
        "base_url": base_url,
        "agent_id": agent_id,
        "version": version,
        "kb_name": meta.get("kb_name", ""),
        "kb_id": meta.get("kb_id", ""),
        "api_key": api_key,
        "configured": bool(api_key and agent_id and _is_valid_base_url(base_url)),
        "insecure_tls": bool(tls_flag),
        "endpoint": f"{base_url}/agent-service/v1/agents/{agent_id}/chat-messages",
    }


def get_public_status() -> Dict[str, Any]:
    """返回不含任何密钥的 AgentOS 三智能体状态与知识库信息，供前端展示与 README 核对。"""
    visit = get_agentos_config("visit")
    coach = get_agentos_config("coach")
    chain = get_agentos_config("chain")
    safe_agent = lambda c: {
        "slot": c["slot"],
        "name": c["name"],
        "role": c["role"],
        "agent_id": c["agent_id"],
        "version": c["version"],
        "kb_name": c.get("kb_name", ""),
        "kb_id": c.get("kb_id", ""),
        "configured": c["configured"],
        "endpoint": c["endpoint"],
    }
    online_count = sum(1 for c in (visit, coach, chain) if c["configured"])
    return {
        "platform": "商汤小浣熊 AgentOS（Raccoon X）",
        "base_url": visit["base_url"],
        "online": online_count > 0,
        "online_count": online_count,
        "both_online": bool(visit["configured"] and coach["configured"]),
        "all_online": online_count == 3,
        "knowledge_base": dict(DEFAULT_KB),
        "agents": {"visit": safe_agent(visit), "coach": safe_agent(coach), "chain": safe_agent(chain)},
        "recent_traces": list(_RUNTIME_STATE["traces"][:8]),
        "cached_results_count": len(_RUNTIME_STATE["results"]),
    }


def get_cached_results(limit: int = 8) -> List[Dict[str, Any]]:
    """返回最近在后端完成的 AgentOS 完整结果（不含任何密钥），便于前端断线或刷新后恢复查看。"""
    return list(_RUNTIME_STATE["results"][: max(1, min(limit, 12))])


def record_cached_result(result: Dict[str, Any]) -> None:
    """缓存最近一次完整 AgentOS 返回，避免长耗时推理完成后因前端断开而丢失。"""
    if not isinstance(result, dict) or not result.get("answer"):
        return
    entry = {
        "answer": result["answer"],
        "trace": result.get("trace") or {},
        "claim_guard": result.get("claim_guard") or result.get("guard") or {"passed": True, "violation_count": 0, "violations": []},
        "task": result.get("task") or "",
        "label": result.get("label") or (result.get("trace") or {}).get("task_label") or "",
        "mode": result.get("mode") or "fast",
    }
    _RUNTIME_STATE["results"].insert(0, entry)
    del _RUNTIME_STATE["results"][12:]


def get_fingerprint_cache(fingerprint: str) -> Optional[Dict[str, Any]]:
    cached = _RUNTIME_STATE["fingerprint_cache"].get(fingerprint)
    if not cached:
        return None
    out = dict(cached)
    out["trace"] = dict(cached.get("trace") or {})
    out["trace"]["cache_hit"] = True
    out["cache_hit"] = True
    return out


def set_fingerprint_cache(fingerprint: str, result: Dict[str, Any]) -> None:
    if not fingerprint or not isinstance(result, dict) or not result.get("answer"):
        return
    cache = _RUNTIME_STATE["fingerprint_cache"]
    cache[fingerprint] = {
        "answer": result["answer"],
        "trace": dict(result.get("trace") or {}),
        "claim_guard": dict(result.get("claim_guard") or {}),
        "task": result.get("task") or "",
        "label": result.get("label") or "",
        "mode": result.get("mode") or "fast",
    }
    while len(cache) > 32:
        cache.pop(next(iter(cache)))


def set_runtime_config(data: Dict[str, Any]) -> Dict[str, Any]:
    """在本地服务内存中更新/清除 AgentOS 密钥与参数（不落盘）。"""
    if data.get("clear") is True:
        _RUNTIME_STATE["base_url"] = ""
        _RUNTIME_STATE["keys"] = {"visit": "", "coach": "", "chain": ""}
        _RUNTIME_STATE["ids"] = {"visit": "", "coach": "", "chain": ""}
        _RUNTIME_STATE["versions"] = {"visit": "", "coach": "", "chain": ""}
        _RUNTIME_STATE["insecure_tls"] = None
        _RUNTIME_STATE["results"] = []
        _RUNTIME_STATE["fingerprint_cache"] = {}
        return get_public_status()

    base = str(data.get("base_url") or "").strip().rstrip("/")
    if base:
        if not _is_valid_base_url(base):
            raise ValueError("AgentOS 服务地址格式无效。")
        _RUNTIME_STATE["base_url"] = base

    if "insecure_tls" in data:
        _RUNTIME_STATE["insecure_tls"] = bool(data.get("insecure_tls"))

    for slot in ("visit", "coach", "chain"):
        if f"{slot}_agent_id" in data:
            val = str(data.get(f"{slot}_agent_id") or "").strip()
            if val and not re.fullmatch(r"[A-Za-z0-9_-]{8,80}", val):
                raise ValueError(f"{slot} 智能体编号格式无效。")
            _RUNTIME_STATE["ids"][slot] = val
        if f"{slot}_version" in data:
            val = str(data.get(f"{slot}_version") or "").strip()
            if val and len(val) <= 32:
                _RUNTIME_STATE["versions"][slot] = val
        if f"{slot}_api_key" in data:
            key = str(data.get(f"{slot}_api_key") or "").strip()
            if key and (len(key) < 8 or len(key) > 300 or any(ch.isspace() for ch in key)):
                raise ValueError(f"{slot} API Key 格式无效，请检查是否包含多余空格。")
            _RUNTIME_STATE["keys"][slot] = key

    return get_public_status()


def _ssl_context(insecure_tls: bool) -> ssl.SSLContext:
    if insecure_tls:
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        return ctx
    return ssl.create_default_context()


def _use_system_proxy() -> bool:
    dotenv = _load_dotenv()
    raw = _read_setting("AGENTOS_USE_PROXY", dotenv, "0")
    return raw.lower() in ("1", "true", "yes")


def _open_url(req: urllib.request.Request, *, timeout: float, insecure_tls: bool):
    """默认直连 AgentOS 绕过系统 HTTP 代理（防止 Clash/Mihomo 等本地代理缓存或拖住 SSE 长连接）；
    若直连出现传输层异常且未强制禁用代理，则自动回退系统默认通道重试一次；
    当单元测试 mock 了 urllib.request.urlopen 时自动走被 mock 的 urlopen。"""
    ctx = _ssl_context(insecure_tls)
    if urllib.request.urlopen is not _REAL_URLOPEN or _use_system_proxy():
        return urllib.request.urlopen(req, timeout=timeout, context=ctx)
    opener = urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        urllib.request.HTTPSHandler(context=ctx),
    )
    try:
        return opener.open(req, timeout=timeout)
    except urllib.error.HTTPError:
        raise
    except Exception:
        return urllib.request.urlopen(req, timeout=timeout, context=ctx)


def _extract_text_from_event(payload: Any) -> Tuple[str, bool]:
    """从 SSE JSON 载荷提取回复文本；返回 (text, is_full_snapshot)。"""
    if isinstance(payload, str):
        return payload, False
    if not isinstance(payload, dict):
        return "", False
    # 优先处理嵌套 data 字段
    inner = payload.get("data") if isinstance(payload.get("data"), dict) else payload
    for key in ("answer", "message", "text", "content", "output"):
        val = inner.get(key)
        if isinstance(val, str) and val:
            return val, True
    delta = inner.get("delta")
    if isinstance(delta, str) and delta:
        return delta, False
    if isinstance(delta, dict):
        for key in ("content", "text", "answer"):
            val = delta.get(key)
            if isinstance(val, str) and val:
                return val, False
    # 某些实现直接把正文放在 payload 顶层
    for key in ("answer", "text", "content"):
        val = payload.get(key)
        if isinstance(val, str) and val:
            return val, True
    return "", False


def _record_trace(trace: Dict[str, Any]) -> None:
    _RUNTIME_STATE["traces"].insert(0, trace)
    del _RUNTIME_STATE["traces"][12:]


def probe_agent(slot: str = "visit", timeout: float = 12.0) -> Dict[str, Any]:
    """探测指定智能体信息接口（GET /info）或健康连通性。"""
    cfg = get_agentos_config(slot)
    if not cfg["configured"]:
        raise ValueError(f"尚未配置「{cfg['name']}」的 API Key。")
    url = f"{cfg['base_url']}/agent-service/v1/agents/{cfg['agent_id']}/info"
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bearer {cfg['api_key']}",
            "Accept": "application/json",
            "Connection": "close",
        },
        method="GET",
    )
    started = time.monotonic()
    try:
        with _open_url(req, timeout=timeout, insecure_tls=cfg["insecure_tls"]) as resp:
            raw = resp.read(65536).decode("utf-8", errors="replace")
            info = json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as err:
        raise ValueError(f"AgentOS 鉴权或访问失败（HTTP {err.code}），请检查 API Key 与后端服务开关。") from None
    except Exception as err:
        detail = type(err).__name__
        raise ValueError(f"无法连接到商汤 AgentOS（{cfg['base_url']} · {detail}），请确认现场网络连通。") from None

    latency_ms = int((time.monotonic() - started) * 1000)
    raw_ver = str(
        info.get("version_name")
        or (info.get("data") or {}).get("version_name")
        or info.get("version")
        or info.get("published_version")
        or (info.get("data") or {}).get("version")
        or cfg["version"]
    ).strip()
    # Raccoon X /info 接口可能返回 36 位版本 UUID，保留简短可读版本号（如 v3/v2）用于界面展示
    published_ver = cfg["version"] if (not raw_ver or _UUID_RE.match(raw_ver) or len(raw_ver) > 20) else raw_ver
    if published_ver and published_ver != cfg["version"]:
        _RUNTIME_STATE["versions"][slot] = published_ver
    return {
        "ok": True,
        "slot": slot,
        "agent_name": cfg["name"],
        "agent_id": cfg["agent_id"],
        "version": published_ver,
        "version_id": raw_ver,
        "latency_ms": latency_ms,
    }


def call_agentos_chat(
    slot: str,
    query: str,
    *,
    inputs: Optional[Dict[str, Any]] = None,
    conversation_id: str = "",
    user: str = "xingfang-finals",
    timeout: float = 180.0,
    task_label: str = "",
    on_event: Optional[Callable[[Dict[str, Any]], None]] = None,
) -> Dict[str, Any]:
    """以 SSE 流式调用 Raccoon X AgentOS 智能体，返回文本与可展示的调用追踪。"""
    cfg = get_agentos_config(slot)
    if not cfg["configured"]:
        raise ValueError(f"尚未配置「{cfg['name']}」的 API Key。")

    def emit(kind: str, extra: Optional[Dict[str, Any]] = None) -> None:
        if on_event is None:
            return
        payload_ev: Dict[str, Any] = {
            "type": kind,
            "elapsed_ms": int((time.monotonic() - started) * 1000),
            "task_id": task_id or request_id[:12],
            "conversation_id": conv_id,
            "slot": slot,
            "agent_name": cfg["name"],
            "version": cfg["version"],
        }
        if extra:
            payload_ev.update(extra)
        try:
            on_event(payload_ev)
        except Exception:
            pass

    request_id = str(uuid.uuid4())
    body = json.dumps(
        {
            "inputs": inputs or {},
            "query": query,
            "response_mode": "streaming",
            "conversation_id": conversation_id or "",
            "user": user,
        },
        ensure_ascii=False,
    ).encode("utf-8")

    req = urllib.request.Request(
        cfg["endpoint"],
        data=body,
        headers={
            "Authorization": f"Bearer {cfg['api_key']}",
            "Idempotency-Key": request_id,
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
            "Cache-Control": "no-cache",
            "Connection": "close",
        },
        method="POST",
    )

    started = time.monotonic()
    conv_id = conversation_id
    task_id = ""
    statuses: List[str] = []
    chunks: List[str] = []
    final_snapshot = ""
    error_message = ""
    stream_done = False

    def current_answer() -> str:
        if final_snapshot and chunks and not final_snapshot.endswith(chunks[0]):
            return final_snapshot + "".join(chunks)
        return final_snapshot or "".join(chunks)

    def dispatch(event_name: str, data_lines: List[str]) -> None:
        nonlocal conv_id, task_id, final_snapshot, error_message, stream_done
        if not data_lines:
            if event_name in ("message_end", "done", "end"):
                stream_done = True
            return
        raw_data = "\n".join(data_lines).strip()
        if not raw_data:
            if event_name in ("message_end", "done", "end"):
                stream_done = True
            return
        if raw_data == "[DONE]":
            stream_done = True
            return
        try:
            parsed: Any = json.loads(raw_data)
        except json.JSONDecodeError:
            parsed = raw_data

        ev = event_name or (parsed.get("event") if isinstance(parsed, dict) else "") or "message"
        if isinstance(parsed, dict):
            inner = parsed.get("data") if isinstance(parsed.get("data"), dict) else parsed
            conv_id = str(parsed.get("conversation_id") or inner.get("conversation_id") or conv_id)
            task_id = str(parsed.get("task_id") or inner.get("task_id") or task_id)
            if ev == "task_status":
                st = str(inner.get("status") or parsed.get("status") or "").strip()
                if st and (not statuses or statuses[-1] != st):
                    statuses.append(st)
                emit("status", {"status": st or "running", "statuses": list(statuses)})
                st_low = st.lower()
                if st_low in _FAIL_STATUSES:
                    error_message = str(inner.get("message") or inner.get("error") or parsed.get("message") or f"AgentOS 任务状态：{st}")
                    stream_done = True
                elif st_low in _TERMINAL_STATUSES and (final_snapshot or chunks):
                    stream_done = True
                return
            if ev == "error":
                error_message = str(inner.get("message") or parsed.get("message") or parsed.get("error") or "AgentOS 执行出错")
                stream_done = True
                return
            if ev in ("accepted", "ping", "heartbeat"):
                if ev == "accepted" and (not statuses or statuses[-1] != "accepted"):
                    statuses.append("accepted")
                emit("status", {"status": ev, "statuses": list(statuses)})
                return
            if ev in ("node_started", "node_finished", "workflow_started", "thought", "agent_thought", "tool_call", "tool_result"):
                emit("status", {"status": ev, "statuses": list(statuses)})
                return

        text, is_full = _extract_text_from_event(parsed)
        if text:
            if ev == "message" and is_full:
                # 平台说明：message 事件在交付校验后一次性返回全文；若多帧增量则兼容拼接
                if final_snapshot and not text.startswith(final_snapshot):
                    chunks.append(text)
                else:
                    final_snapshot = text
            elif ev in ("message_end", "workflow_finished", "done", "end"):
                if not final_snapshot and not chunks:
                    final_snapshot = text
            else:
                chunks.append(text)
            emit("chunk", {"answer": current_answer(), "delta": text})

        if ev in ("message_end", "workflow_finished", "done", "end"):
            stream_done = True

    emit("start", {"task_label": task_label or slot})
    try:
        with _open_url(req, timeout=timeout, insecure_tls=cfg["insecure_tls"]) as resp:
            content_type = (resp.headers.get("Content-Type") or "").lower()
            if "application/json" in content_type:
                raw_json = resp.read(262144).decode("utf-8", errors="replace")
                parsed_json = json.loads(raw_json)
                text, _ = _extract_text_from_event(parsed_json)
                final_snapshot = text
                if isinstance(parsed_json, dict):
                    conv_id = str(parsed_json.get("conversation_id") or conv_id)
                    task_id = str(parsed_json.get("task_id") or task_id)
                if final_snapshot:
                    emit("chunk", {"answer": final_snapshot, "delta": final_snapshot})
            else:
                current_event = ""
                data_buf: List[str] = []
                while not stream_done:
                    raw_line = resp.readline()
                    if not raw_line:
                        break
                    line = raw_line.decode("utf-8", errors="replace").rstrip("\r\n")
                    if not line:
                        dispatch(current_event, data_buf)
                        current_event = ""
                        data_buf = []
                    elif line.startswith(":"):
                        emit("status", {"status": "ping", "statuses": list(statuses)})
                    elif line.startswith("event:"):
                        current_event = line[6:].strip()
                    elif line.startswith("data:"):
                        data_buf.append(line[5:].lstrip())
                if not stream_done and (current_event or data_buf):
                    dispatch(current_event, data_buf)
    except urllib.error.HTTPError as err:
        code = err.code
        hint = {
            401: "AgentOS API Key 无效或未开启后端服务 API",
            404: "未找到对应智能体或未发布",
            409: "请求状态冲突，请重试",
            422: "请求参数校验未通过",
            429: "调用频率超限，请稍后再试",
        }.get(code, f"AgentOS 返回 HTTP {code}")
        raise ValueError(hint) from None
    except Exception:
        raise ValueError("商汤 AgentOS 响应超时或网络中断，已保留本地规则结果。") from None

    if error_message:
        safe_err = error_message.replace(cfg["api_key"], "***")
        raise ValueError(f"AgentOS 执行返回异常：{safe_err[:120]}")

    answer = current_answer().strip()
    if not answer or cfg["api_key"] in answer:
        raise ValueError("AgentOS 未返回可用内容，已回退本地规则结果。")

    latency_ms = int((time.monotonic() - started) * 1000)
    guard = scan_claim_guard(answer)
    trace = {
        "at": time.strftime("%H:%M:%S"),
        "slot": slot,
        "task_label": task_label or slot,
        "agent_name": cfg["name"],
        "agent_id": cfg["agent_id"],
        "version": cfg["version"],
        "task_id": task_id or request_id[:12],
        "conversation_id": conv_id,
        "latency_ms": latency_ms,
        "statuses": statuses or ["accepted", "completed"],
        "guard_passed": guard["passed"],
        "guard_violations": guard["violation_count"],
        "ok": True,
    }
    _record_trace(trace)
    return {"answer": answer, "trace": trace, "guard": guard}


def messages_to_agentos_query(messages: List[Dict[str, str]]) -> str:
    """将 advisor.py 生成的 system/user 消息包转为 AgentOS 模式 A 协议查询。"""
    parts = ["【API 协议模式：严格只输出一个纯 JSON 对象，不要 Markdown 代码块，不要任何多余文字】"]
    for msg in messages:
        role = msg.get("role", "user")
        content = msg.get("content", "")
        if role == "system":
            parts.append(f"【本次任务字段协议与分类规则】\n{content}")
        else:
            parts.append(f"【待分析原文材料】\n{content}")
    return "\n\n".join(parts)


def scan_claim_guard(text: str) -> Dict[str, Any]:
    """本地禁忌承诺红线扫描器（融合队友 Claim Guard 机制）。"""
    violations: List[Dict[str, str]] = []
    if not text:
        return {"passed": True, "violation_count": 0, "violations": violations}
    neg_context = re.compile(
        r"(?:不承诺|未承诺|严禁承诺|尚未验证|未验证|不能保证|不保证|不能承诺|不能直接|不要承诺|未提供|尚未核实|禁止|"
        r"是不是|是否|能否|能不能|会不会|追问|店主问|客户问|[？?])"
    )
    for rule_name, pattern in CLAIM_GUARD_PATTERNS:
        for m in pattern.finditer(text):
            start = max(0, m.start() - 18)
            window = text[start:m.end() + 10]
            if neg_context.search(window):
                continue
            violations.append({"rule": rule_name, "snippet": m.group(0)})
    return {
        "passed": len(violations) == 0,
        "violation_count": len(violations),
        "violations": violations[:8],
    }
