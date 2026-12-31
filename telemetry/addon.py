"""mitmproxy addon for local-first agent telemetry.

Loaded by mitmdump (`-s telemetry/addon.py`).  Uses stdlib only and never
raises out of a hook: capture failures must not break the proxied request.

Note: the Homebrew mitmproxy cask embeds a Python without the sqlite3 module,
so metadata is stored as gzipped JSONL (one file per UTC day) rather than
SQLite.  `telemetry/report.py` aggregates the JSONL directly and
`telemetry/sqlite_import.py` can build a SQLite copy for SQL queries.

State lives under ~/.local/state/agentctl/telemetry/ by default; config under
~/.config/agent-telemetry/config.json.  Both can be overridden with
AGENT_TELEMETRY_STATE / AGENT_TELEMETRY_CONFIG.
"""

from __future__ import annotations

import base64
import gzip
import json
import os
import sys
import time
from datetime import datetime, timezone
from typing import Any

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

from parsers import (  # noqa: E402
    DEFAULT_LLM_HOSTS,
    agent_from_ua,
    detect_provider,
    header_value,
    is_llm_host,
    sanitize_headers,
    sanitize_path,
    summarize_content,
    summarize_ws,
)

DEFAULT_CONFIG: dict[str, Any] = {
    "port": 48217,
    "captureBodies": True,
    "bodyMaxBytes": 5 * 1024 * 1024,
    "keepBodiesDays": 7,
    "keepMetaDays": 30,
    "llmHosts": list(DEFAULT_LLM_HOSTS),
    "noProxyExtra": [],
}

_WS_MAX_FRAMES = 500
_WS_MAX_BYTES = 4 * 1024 * 1024


def default_state_dir() -> str:
    override = os.environ.get("AGENT_TELEMETRY_STATE")
    if override:
        return override
    return os.path.join(os.path.expanduser("~"), ".local", "state", "agentctl", "telemetry")


def default_config_path() -> str:
    override = os.environ.get("AGENT_TELEMETRY_CONFIG")
    if override:
        return override
    return os.path.join(os.path.expanduser("~"), ".config", "agent-telemetry", "config.json")


def normalize_config(raw: Any) -> dict[str, Any]:
    cfg = dict(DEFAULT_CONFIG)
    if not isinstance(raw, dict):
        return cfg
    for key in ("port", "bodyMaxBytes", "keepBodiesDays", "keepMetaDays"):
        value = raw.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool) and int(value) > 0:
            cfg[key] = int(value)
    if cfg["port"] > 65535:
        cfg["port"] = DEFAULT_CONFIG["port"]
    if isinstance(raw.get("captureBodies"), bool):
        cfg["captureBodies"] = raw["captureBodies"]
    if isinstance(raw.get("llmHosts"), list) and all(isinstance(x, str) for x in raw["llmHosts"]):
        cfg["llmHosts"] = [x.strip() for x in raw["llmHosts"] if x.strip()]
    if isinstance(raw.get("noProxyExtra"), list) and all(isinstance(x, str) for x in raw["noProxyExtra"]):
        cfg["noProxyExtra"] = [x.strip() for x in raw["noProxyExtra"] if x.strip()]
    return cfg


def load_config(path: str | None = None) -> dict[str, Any]:
    cfg_path = path or default_config_path()
    try:
        with open(cfg_path, "r", encoding="utf-8") as fh:
            return normalize_config(json.load(fh))
    except (OSError, ValueError, TypeError):
        return normalize_config({})


def _trim_for_json(content: bytes | None, max_bytes: int) -> tuple[str | None, str | None, bool]:
    """Return (text_or_b64, encoding ('utf-8'|'base64'|None), truncated)."""
    if content is None:
        return None, None, False
    raw = bytes(content)
    truncated = len(raw) > max_bytes
    if truncated:
        raw = raw[:max_bytes]
    try:
        return raw.decode("utf-8"), "utf-8", truncated
    except UnicodeDecodeError:
        return base64.b64encode(raw).decode("ascii"), "base64", truncated


def _day_for(ts: float) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%d")


class TelemetryStore:
    """Append-only gzipped JSONL store for metadata events and LLM bodies."""

    def __init__(self, state_dir: str, config: dict[str, Any] | None = None):
        self.state_dir = state_dir
        self.config = normalize_config(config or {})
        self.events_dir = os.path.join(state_dir, "events")
        self.bodies_dir = os.path.join(state_dir, "bodies")
        self.error_log = os.path.join(state_dir, "addon-errors.log")
        for d in (self.events_dir, self.bodies_dir):
            os.makedirs(d, mode=0o700, exist_ok=True)
            try:
                os.chmod(d, 0o700)
            except OSError:
                pass
        self._last_prune = 0.0
        self._seq = 0
        self.prune()

    def close(self) -> None:
        return

    def _prune_dir(self, directory: str, keep_days: int, now: float) -> None:
        cutoff = _day_for(now - max(1, keep_days) * 86400)
        try:
            for name in os.listdir(directory):
                if not name.endswith(".jsonl.gz"):
                    continue
                day = name[:10]
                if len(day) == 10 and day < cutoff:
                    try:
                        os.remove(os.path.join(directory, name))
                    except OSError:
                        pass
        except OSError:
            pass

    def prune(self, now: float | None = None) -> None:
        now = time.time() if now is None else now
        self._last_prune = now
        self._prune_dir(self.events_dir, int(self.config.get("keepMetaDays", 30)), now)
        self._prune_dir(self.bodies_dir, int(self.config.get("keepBodiesDays", 7)), now)

    def _append(self, directory: str, subdir: str, ts: float, record: dict[str, Any]) -> str | None:
        try:
            day = _day_for(ts)
            rel = f"{subdir}/{day}.jsonl.gz"
            path = os.path.join(directory, f"{day}.jsonl.gz")
            line = json.dumps(record, ensure_ascii=False, separators=(",", ":"))
            with gzip.open(path, "at", encoding="utf-8") as fh:
                fh.write(line + "\n")
            try:
                os.chmod(path, 0o600)
            except OSError:
                pass
            return rel
        except (OSError, TypeError, ValueError):
            return None

    def _write_body(self, ts: float, record: dict[str, Any]) -> str | None:
        if not self.config.get("captureBodies", True):
            return None
        return self._append(self.bodies_dir, "bodies", ts, record)

    def _record_event(self, values: dict[str, Any]) -> int:
        self._seq += 1
        values.setdefault("id", self._seq)
        self._append(self.events_dir, "events", float(values.get("ts") or time.time()), values)
        now = time.time()
        if now - self._last_prune > 3600:
            self.prune(now)
        return self._seq

    def record_http(
        self,
        *,
        ts: float,
        duration_ms: int | None,
        host: str,
        method: str,
        path: str,
        status: int | None,
        streamed: bool = False,
        request_headers: Any = None,
        response_headers: Any = None,
        request_content: bytes | None = None,
        response_content: bytes | None = None,
        error: str | None = None,
        flow_id: str | None = None,
        method_override: str | None = None,
    ) -> int:
        host_clean = (host or "").strip().lower()
        path_clean = sanitize_path(path)
        provider = detect_provider(host_clean, path_clean)
        req_headers = sanitize_headers(request_headers)
        res_headers = sanitize_headers(response_headers)
        user_agent = header_value(request_headers, "user-agent") or ""
        agent = agent_from_ua(user_agent)
        res_ctype = header_value(response_headers, "content-type") or ""
        req_ctype = header_value(request_headers, "content-type") or ""

        summary = summarize_content(response_content, res_ctype, provider)
        if not summary.get("model") and request_content:
            req_summary = summarize_content(request_content, req_ctype, provider)
            if req_summary.get("model"):
                summary["model"] = req_summary["model"]
        if summary.get("provider") in (None, "custom"):
            summary["provider"] = provider
        request_id = (
            summary.get("response_id")
            or header_value(response_headers, "request-id")
            or header_value(response_headers, "x-request-id")
            or header_value(response_headers, "openai-request-id")
            or header_value(request_headers, "x-request-id")
        )

        body_file = None
        if is_llm_host(host_clean, self.config.get("llmHosts")):
            max_bytes = max(1, int(self.config.get("bodyMaxBytes", 5 * 1024 * 1024)))
            req_text, req_enc, req_trunc = _trim_for_json(request_content, max_bytes)
            res_text, res_enc, res_trunc = _trim_for_json(response_content, max_bytes)
            body_file = self._write_body(
                ts,
                {
                    "ts": ts,
                    "flow_id": flow_id,
                    "kind": "http",
                    "agent": agent,
                    "provider": summary.get("provider") or provider,
                    "host": host_clean,
                    "method": method_override or method,
                    "path": path_clean,
                    "status": status,
                    "request_headers": req_headers,
                    "response_headers": res_headers,
                    "request_body": req_text,
                    "request_body_encoding": req_enc,
                    "request_truncated": req_trunc,
                    "response_body": res_text,
                    "response_body_encoding": res_enc,
                    "response_truncated": res_trunc,
                },
            )

        return self._record_event(
            {
                "ts": ts,
                "duration_ms": duration_ms,
                "kind": "http",
                "agent": agent,
                "user_agent": user_agent[:512] if user_agent else None,
                "provider": summary.get("provider") or provider,
                "host": host_clean,
                "method": method_override or method,
                "path": path_clean,
                "status": status,
                "streamed": 1 if streamed else 0,
                "model": summary.get("model"),
                "request_id": request_id,
                "input_tokens": summary.get("input_tokens"),
                "output_tokens": summary.get("output_tokens"),
                "cache_read_tokens": summary.get("cache_read_tokens"),
                "cache_write_tokens": summary.get("cache_write_tokens"),
                "reasoning_tokens": summary.get("reasoning_tokens"),
                "stop_reason": summary.get("stop_reason"),
                "error": (error or summary.get("error")),
                "request_bytes": len(request_content) if request_content is not None else None,
                "response_bytes": len(response_content) if response_content is not None else None,
                "frames": None,
                "ws_bytes": None,
                "body_file": body_file,
            }
        )

    def record_websocket(
        self,
        *,
        ts: float,
        duration_ms: int | None,
        host: str,
        path: str,
        request_headers: Any = None,
        response_headers: Any = None,
        frames: list[tuple[bool, bytes | str]] | None = None,
        frame_count: int | None = None,
        total_bytes: int | None = None,
        status: int = 101,
        flow_id: str | None = None,
    ) -> int:
        host_clean = (host or "").strip().lower()
        path_clean = sanitize_path(path)
        provider = detect_provider(host_clean, path_clean)
        summary_info = summarize_ws(frames or [])
        summary = summary_info["summary"]
        if summary.get("provider") in (None, "custom"):
            summary["provider"] = provider
        req_headers = sanitize_headers(request_headers)
        res_headers = sanitize_headers(response_headers)
        user_agent = header_value(request_headers, "user-agent") or ""
        agent = agent_from_ua(user_agent)
        count = frame_count if frame_count is not None else summary_info["frames"]
        size = total_bytes if total_bytes is not None else summary_info["bytes"]

        body_file = None
        if is_llm_host(host_clean, self.config.get("llmHosts")):
            max_bytes = max(1, int(self.config.get("bodyMaxBytes", 5 * 1024 * 1024)))
            kept_text = "\n".join(summary_info.get("text_frames") or [])
            text, enc, truncated = _trim_for_json(kept_text.encode("utf-8"), max_bytes)
            body_file = self._write_body(
                ts,
                {
                    "ts": ts,
                    "flow_id": flow_id,
                    "kind": "websocket",
                    "agent": agent,
                    "provider": summary.get("provider") or provider,
                    "host": host_clean,
                    "method": "GET",
                    "path": path_clean,
                    "status": status,
                    "request_headers": req_headers,
                    "response_headers": res_headers,
                    "websocket_text": text,
                    "websocket_encoding": enc,
                    "websocket_truncated": truncated,
                    "frames": count,
                    "ws_bytes": size,
                },
            )

        return self._record_event(
            {
                "ts": ts,
                "duration_ms": duration_ms,
                "kind": "websocket",
                "agent": agent,
                "user_agent": user_agent[:512] if user_agent else None,
                "provider": summary.get("provider") or provider,
                "host": host_clean,
                "method": "GET",
                "path": path_clean,
                "status": status,
                "streamed": 1,
                "model": summary.get("model"),
                "request_id": summary.get("response_id"),
                "input_tokens": summary.get("input_tokens"),
                "output_tokens": summary.get("output_tokens"),
                "cache_read_tokens": summary.get("cache_read_tokens"),
                "cache_write_tokens": summary.get("cache_write_tokens"),
                "reasoning_tokens": summary.get("reasoning_tokens"),
                "stop_reason": summary.get("stop_reason"),
                "error": summary.get("error"),
                "request_bytes": None,
                "response_bytes": size,
                "frames": count,
                "ws_bytes": size,
                "body_file": body_file,
            }
        )

    def log_error(self, context: str, exc: BaseException) -> None:
        try:
            os.makedirs(self.state_dir, mode=0o700, exist_ok=True)
            stamp = datetime.now(timezone.utc).isoformat()
            with open(self.error_log, "a", encoding="utf-8") as fh:
                fh.write(f"{stamp} {context}: {type(exc).__name__}: {exc}\n")
            try:
                os.chmod(self.error_log, 0o600)
            except OSError:
                pass
        except OSError:
            pass


# ---------------------------------------------------------------- mitmproxy hooks


def _msg_content(msg: Any) -> bytes | None:
    if msg is None:
        return None
    try:
        content = msg.get_content(strict=False)
        if isinstance(content, (bytes, bytearray)):
            return bytes(content)
    except Exception:
        pass
    try:
        content = msg.content
        if isinstance(content, (bytes, bytearray)):
            return bytes(content)
    except Exception:
        pass
    return None


def _timestamps(flow: Any) -> tuple[float, int | None]:
    req = getattr(flow, "request", None)
    res = getattr(flow, "response", None)
    start = getattr(req, "timestamp_start", None)
    end = getattr(res, "timestamp_end", None)
    if start is None:
        start = time.time()
    if end is None:
        end = time.time()
    try:
        duration_ms = max(0, int((float(end) - float(start)) * 1000))
    except (TypeError, ValueError):
        duration_ms = None
    return float(start), duration_ms


def _host_of(flow: Any) -> str:
    req = getattr(flow, "request", None)
    for attr in ("host", "pretty_host"):
        value = getattr(req, attr, None)
        if value:
            return str(value)
    return ""


class TelemetryAddon:
    """mitmproxy addon class; safe if any hook raises."""

    def __init__(self, state_dir: str | None = None, config_path: str | None = None):
        self._state_dir = state_dir
        self._config_path = config_path
        self._store: TelemetryStore | None = None
        self._store_failed = False
        self._ws: dict[str, dict[str, Any]] = {}

    def _get_store(self) -> TelemetryStore | None:
        if self._store is not None:
            return self._store
        if self._store_failed:
            return None
        try:
            state_dir = self._state_dir or default_state_dir()
            cfg = load_config(self._config_path)
            self._store = TelemetryStore(state_dir, cfg)
            return self._store
        except Exception as exc:  # pragma: no cover - defensive
            self._store_failed = True
            self._log("init", exc)
            return None

    def _log(self, context: str, exc: BaseException) -> None:
        store = self._store
        if store is not None:
            store.log_error(context, exc)
            return
        try:
            state_dir = self._state_dir or default_state_dir()
            os.makedirs(state_dir, mode=0o700, exist_ok=True)
            with open(os.path.join(state_dir, "addon-errors.log"), "a", encoding="utf-8") as fh:
                fh.write(f"{datetime.now(timezone.utc).isoformat()} {context}: {type(exc).__name__}: {exc}\n")
        except OSError:
            pass

    # mitmproxy lifecycle
    def load(self, loader: Any = None) -> None:  # noqa: ARG002
        self._get_store()

    def done(self) -> None:
        if self._store is not None:
            self._store.close()
            self._store = None

    def request(self, flow: Any) -> None:
        # Timestamps live on flow.request/response; nothing needed here.
        return

    def response(self, flow: Any) -> None:
        try:
            store = self._get_store()
            if store is None:
                return
            req = getattr(flow, "request", None)
            res = getattr(flow, "response", None)
            if req is None or res is None:
                return
            ts, duration_ms = _timestamps(flow)
            req_headers = getattr(req, "headers", None)
            res_headers = getattr(res, "headers", None)
            res_ctype = header_value(res_headers, "content-type") or ""
            streamed = "text/event-stream" in res_ctype.lower() or bool(getattr(res, "stream", False))
            store.record_http(
                ts=ts,
                duration_ms=duration_ms,
                host=_host_of(flow),
                method=str(getattr(req, "method", "") or ""),
                path=str(getattr(req, "path", "") or "/"),
                status=getattr(res, "status_code", None),
                streamed=streamed,
                request_headers=req_headers,
                response_headers=res_headers,
                request_content=_msg_content(req),
                response_content=_msg_content(res),
                flow_id=str(getattr(flow, "id", "") or ""),
            )
        except Exception as exc:
            self._log("response", exc)

    def error(self, flow: Any) -> None:
        try:
            store = self._get_store()
            if store is None:
                return
            req = getattr(flow, "request", None)
            err = getattr(flow, "error", None)
            message = getattr(err, "msg", None) or (str(err) if err else "unknown error")
            ts, duration_ms = _timestamps(flow)
            store.record_http(
                ts=ts,
                duration_ms=duration_ms,
                host=_host_of(flow),
                method=str(getattr(req, "method", "") or ""),
                path=str(getattr(req, "path", "") or "/"),
                status=None,
                request_headers=getattr(req, "headers", None),
                response_headers=None,
                request_content=_msg_content(req),
                error=str(message)[:2000],
                flow_id=str(getattr(flow, "id", "") or ""),
            )
        except Exception as exc:
            self._log("error", exc)

    # WebSocket hooks
    def websocket_start(self, flow: Any) -> None:
        try:
            key = str(getattr(flow, "id", "") or id(flow))
            self._ws[key] = {"frames": [], "count": 0, "bytes": 0, "start": time.time()}
        except Exception as exc:
            self._log("websocket_start", exc)

    def websocket_message(self, flow: Any) -> None:
        try:
            key = str(getattr(flow, "id", "") or id(flow))
            state = self._ws.get(key)
            if state is None:
                state = {"frames": [], "count": 0, "bytes": 0, "start": time.time()}
                self._ws[key] = state
            ws = getattr(flow, "websocket", None)
            messages = getattr(ws, "messages", None) or []
            if not messages:
                return
            msg = messages[-1]
            from_client = bool(getattr(msg, "from_client", False))
            content = getattr(msg, "content", b"") or b""
            if isinstance(content, str):
                raw = content.encode("utf-8", "replace")
            else:
                raw = bytes(content)
            state["count"] += 1
            state["bytes"] += len(raw)
            if state["frames"] and len(state["frames"]) >= _WS_MAX_FRAMES:
                return
            kept_bytes = sum(len(f[1]) for f in state["frames"])
            if kept_bytes + len(raw) > _WS_MAX_BYTES:
                return
            state["frames"].append((from_client, raw))
        except Exception as exc:
            self._log("websocket_message", exc)

    def websocket_end(self, flow: Any) -> None:
        try:
            store = self._get_store()
            if store is None:
                return
            key = str(getattr(flow, "id", "") or id(flow))
            state = self._ws.pop(key, None) or {"frames": [], "count": 0, "bytes": 0, "start": time.time()}
            req = getattr(flow, "request", None)
            res = getattr(flow, "response", None)
            start = state.get("start") or getattr(req, "timestamp_start", None) or time.time()
            end = time.time()
            try:
                duration_ms = max(0, int((float(end) - float(start)) * 1000))
            except (TypeError, ValueError):
                duration_ms = None
            status = 101
            if res is not None:
                status = getattr(res, "status_code", 101) or 101
            store.record_websocket(
                ts=float(start),
                duration_ms=duration_ms,
                host=_host_of(flow),
                path=str(getattr(req, "path", "") or "/"),
                request_headers=getattr(req, "headers", None),
                response_headers=getattr(res, "headers", None) if res is not None else None,
                frames=state["frames"],
                frame_count=state["count"],
                total_bytes=state["bytes"],
                status=status,
                flow_id=key,
            )
        except Exception as exc:
            self._log("websocket_end", exc)

    def websocket_error(self, flow: Any) -> None:
        try:
            store = self._get_store()
            if store is None:
                return
            key = str(getattr(flow, "id", "") or id(flow))
            self._ws.pop(key, None)
            err = getattr(flow, "error", None)
            message = getattr(err, "msg", None) or (str(err) if err else "websocket error")
            ts, duration_ms = _timestamps(flow)
            req = getattr(flow, "request", None)
            store.record_http(
                ts=ts,
                duration_ms=duration_ms,
                host=_host_of(flow),
                method="GET",
                path=str(getattr(req, "path", "") or "/"),
                status=None,
                request_headers=getattr(req, "headers", None),
                error=str(message)[:2000],
                flow_id=key,
                method_override="WEBSOCKET",
            )
        except Exception as exc:
            self._log("websocket_error", exc)


addons = [TelemetryAddon()]
