"""Pure helpers for extracting model and token usage from agent API traffic.

No third-party imports: this module runs both inside mitmproxy's Python and in
plain `python3 -m unittest`.  Everything here is deterministic parsing so it can
be covered by fixtures; addon.py does the I/O.
"""

from __future__ import annotations

import json
import re
from typing import Any, Iterable

# Headers we never persist in bodies/JSONL.
_SENSITIVE_HEADER_PARTS = (
    "authorization",
    "proxy-authorization",
    "cookie",
    "set-cookie",
    "api-key",
    "api_key",
    "apikey",
    "token",
    "secret",
    "password",
    "passwd",
)

DEFAULT_LLM_HOSTS = [
    "api.anthropic.com",
    "api.openai.com",
    "chatgpt.com",
    "api.deepseek.com",
    "api.minimax.io",
    "api.minimax.cn",
    "opencode.ai",
    "api.openrouter.ai",
    "zenmux.ai",
    "api.venice.ai",
]

SUMMARY_KEYS = (
    "provider",
    "model",
    "input_tokens",
    "output_tokens",
    "cache_read_tokens",
    "cache_write_tokens",
    "reasoning_tokens",
    "stop_reason",
    "response_id",
)


def empty_summary(provider: str | None = None) -> dict[str, Any]:
    return {key: (provider if key == "provider" else None) for key in SUMMARY_KEYS}


def _as_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        try:
            return int(value)
        except (TypeError, ValueError, OverflowError):
            return None
    return None


def _put(result: dict[str, Any], key: str, value: Any) -> None:
    if value is not None:
        result[key] = value


def _merge(base: dict[str, Any], extra: dict[str, Any]) -> dict[str, Any]:
    for key in SUMMARY_KEYS:
        if base.get(key) is None and extra.get(key) is not None:
            base[key] = extra[key]
    return base


def _host_no_port(host: str) -> str:
    host = (host or "").strip().lower()
    if host.startswith("["):
        return host[1:].split("]", 1)[0]
    return host.split(":", 1)[0]


def is_llm_host(host: str, patterns: Iterable[str] | None = None) -> bool:
    """True when host matches an allowlisted host (exact or subdomain)."""
    h = _host_no_port(host)
    for pattern in patterns if patterns is not None else DEFAULT_LLM_HOSTS:
        p = str(pattern).strip().lower().lstrip(".")
        if not p:
            continue
        if p.startswith("^") or p.endswith("$") or ".*" in p:
            try:
                if re.search(p, h):
                    return True
            except re.error:
                continue
        elif h == p or h.endswith("." + p):
            return True
    return False


def detect_provider(host: str, path: str) -> str:
    h = _host_no_port(host)
    p = (path or "").lower().split("?", 1)[0]
    if h.endswith("api.anthropic.com"):
        return "anthropic"
    if "minimax" in h and "/anthropic" in p:
        return "anthropic"
    if h.endswith("chatgpt.com") and "/backend-api" in p:
        return "openai_responses"
    if h.endswith("api.openai.com"):
        if "/responses" in p:
            return "openai_responses"
        if "/chat/completions" in p:
            return "openai_chat"
    if "minimax" in h or "deepseek" in h:
        return "anthropic" if "/anthropic" in p else "openai_chat"
    if h.endswith("opencode.ai") or "openrouter" in h or "zenmux" in h:
        if "/messages" in p:
            return "anthropic"
        if "/chat/completions" in p or "/inference" in p:
            return "openai_chat"
    if "/health" in p or p.endswith("/models"):
        return "custom"
    if "/v1/messages" in p or p.endswith("/messages"):
        return "anthropic"
    if "/chat/completions" in p:
        return "openai_chat"
    if "/responses" in p:
        return "openai_responses"
    return "custom"


def sanitize_path(path: str) -> str:
    """Store a path without query/fragment; keep it bounded."""
    if not path:
        return "/"
    p = str(path).split("#", 1)[0].split("?", 1)[0]
    return p[:512] or "/"


def sanitize_headers(headers: Any) -> dict[str, str]:
    """Return a plain dict with credential-bearing headers removed."""
    out: dict[str, str] = {}
    if headers is None:
        return out
    items: list[tuple[Any, Any]]
    if isinstance(headers, dict):
        items = list(headers.items())
    else:
        try:
            items = list(headers.items())
        except AttributeError:
            try:
                items = list(headers)
            except TypeError:
                return out
    for raw_name, raw_value in items:
        name = raw_name.decode("utf-8", "replace") if isinstance(raw_name, bytes) else str(raw_name)
        lower = name.lower()
        if any(part in lower for part in _SENSITIVE_HEADER_PARTS):
            continue
        value = raw_value.decode("utf-8", "replace") if isinstance(raw_value, bytes) else str(raw_value)
        if len(value) > 1024:
            value = value[:1024] + "…[truncated]"
        out[name] = value
    return out


def header_value(headers: Any, name: str) -> str | None:
    target = name.lower()
    try:
        items = headers.items()
    except AttributeError:
        return None
    for k, v in items:
        key = k.decode("utf-8", "replace") if isinstance(k, bytes) else str(k)
        if key.lower() == target:
            if isinstance(v, bytes):
                return v.decode("utf-8", "replace")
            return str(v)
    return None


def agent_from_ua(user_agent: str | None) -> str:
    ua = (user_agent or "").lower()
    if not ua:
        return "unknown"
    if "claude" in ua:
        return "claude"
    if "codex" in ua:
        return "codex"
    if "opencode" in ua:
        return "opencode"
    if re.search(r"(^|[/\s])omp([/\s]|$)", ua):
        return "omp"
    if re.search(r"(^|[/\s])pi([/\s]|$)|pi-coding-agent", ua):
        return "pi"
    return "unknown"


def iter_sse_events(text: str) -> Iterable[dict[str, Any]]:
    """Yield JSON payloads from a text/event-stream body (and bare data: lines)."""
    event_name: str | None = None
    data_lines: list[str] = []

    def dispatch() -> Iterable[dict[str, Any]]:
        nonlocal event_name, data_lines
        if data_lines:
            raw = "\n".join(data_lines)
            if raw.strip() != "[DONE]":
                try:
                    payload = json.loads(raw)
                except (ValueError, TypeError):
                    payload = None
                if isinstance(payload, dict):
                    if event_name and not payload.get("event") and not payload.get("type"):
                        payload = dict(payload)
                        payload["event"] = event_name
                    yield payload
        event_name = None
        data_lines = []

    for line in text.splitlines():
        if line == "":
            yield from dispatch()
            continue
        if line.startswith(":"):
            continue
        field, sep, value = line.partition(":")
        if sep and value.startswith(" "):
            value = value[1:]
        if field == "event":
            event_name = value.strip()
        elif field == "data":
            data_lines.append(value)
    yield from dispatch()


def parse_json_frames(text: str) -> list[dict[str, Any]]:
    """JSON objects from a text body that may hold one object or JSONL."""
    stripped = text.strip()
    if not stripped:
        return []
    try:
        payload = json.loads(stripped)
    except (ValueError, TypeError):
        payload = None
    if isinstance(payload, dict):
        return [payload]
    if isinstance(payload, list):
        return [item for item in payload if isinstance(item, dict)]
    out: list[dict[str, Any]] = []
    for line in stripped.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
        except (ValueError, TypeError):
            continue
        if isinstance(obj, dict):
            out.append(obj)
    return out


def _anthropic_summary(events: Iterable[dict[str, Any]], result: dict[str, Any]) -> None:
    for event in events:
        etype = event.get("type") or event.get("event")
        if etype == "message_start":
            msg = event.get("message") if isinstance(event.get("message"), dict) else {}
            _put(result, "model", msg.get("model") or result.get("model"))
            _put(result, "response_id", msg.get("id") or result.get("response_id"))
            _apply_usage(result, msg.get("usage"))
        elif etype == "message_delta":
            delta = event.get("delta") if isinstance(event.get("delta"), dict) else {}
            _put(result, "stop_reason", delta.get("stop_reason"))
            usage = event.get("usage") if isinstance(event.get("usage"), dict) else {}
            if _as_int(usage.get("output_tokens")) is not None:
                result["output_tokens"] = _as_int(usage.get("output_tokens"))
            if _as_int(usage.get("input_tokens")) is not None:
                result["input_tokens"] = _as_int(usage.get("input_tokens"))
            _apply_usage(result, usage)
        elif etype == "response.failed":
            err = event.get("error") or (event.get("response") or {}).get("error")
            if isinstance(err, dict):
                _put(result, "error", err.get("message") or err.get("type"))


def _openai_chat_summary(events: Iterable[dict[str, Any]], result: dict[str, Any]) -> None:
    for chunk in events:
        if not isinstance(chunk, dict):
            continue
        _put(result, "model", chunk.get("model") or result.get("model"))
        _put(result, "response_id", chunk.get("id") or result.get("response_id"))
        choices = chunk.get("choices")
        if isinstance(choices, list) and choices:
            first = choices[0] if isinstance(choices[0], dict) else {}
            _put(result, "stop_reason", first.get("finish_reason") or result.get("stop_reason"))
        usage = chunk.get("usage")
        if isinstance(usage, dict):
            _apply_usage(result, usage)


def _responses_summary(events: Iterable[dict[str, Any]], result: dict[str, Any]) -> None:
    for event in events:
        if not isinstance(event, dict):
            continue
        etype = event.get("type") or event.get("event")
        payload = event.get("response") if isinstance(event.get("response"), dict) else event
        if etype in ("response.completed", "response.done", "response.in_progress", "response.created") or isinstance(event.get("response"), dict):
            _put(result, "model", payload.get("model") or event.get("model") or result.get("model"))
            _put(result, "response_id", payload.get("id") or result.get("response_id"))
            _put(result, "stop_reason", payload.get("status") or result.get("stop_reason"))
            _apply_usage(result, payload.get("usage"))
        if etype == "response.failed":
            err = payload.get("error") if isinstance(payload, dict) else None
            if isinstance(err, dict):
                _put(result, "error", err.get("message") or err.get("type"))


def _apply_usage(result: dict[str, Any], usage: Any) -> None:
    if not isinstance(usage, dict):
        return
    details_in = usage.get("input_tokens_details") if isinstance(usage.get("input_tokens_details"), dict) else {}
    details_out = usage.get("output_tokens_details") if isinstance(usage.get("output_tokens_details"), dict) else {}
    prompt_details = usage.get("prompt_tokens_details") if isinstance(usage.get("prompt_tokens_details"), dict) else {}
    completion_details = usage.get("completion_tokens_details") if isinstance(usage.get("completion_tokens_details"), dict) else {}
    _put(result, "input_tokens", _first_int(usage, "input_tokens", "prompt_tokens"))
    _put(result, "output_tokens", _first_int(usage, "output_tokens", "completion_tokens"))
    cache_read = _first_int(
        usage,
        "cache_read_input_tokens",
        "cache_read_tokens",
        "prompt_cache_hit_tokens",
    )
    if cache_read is None:
        cache_read = _first_int(prompt_details, "cached_tokens") or _first_int(details_in, "cached_tokens")
    cache_write = _first_int(
        usage,
        "cache_creation_input_tokens",
        "cache_write_tokens",
        "cache_creation_tokens",
    )
    if cache_write is None and isinstance(usage.get("cache_creation"), dict):
        cache_write = _first_int(usage["cache_creation"], "ephemeral_5m_input_tokens", "ephemeral_1h_input_tokens")
    reasoning = _first_int(usage, "reasoning_tokens")
    if reasoning is None:
        reasoning = _first_int(completion_details, "reasoning_tokens") or _first_int(details_out, "reasoning_tokens")
    _put(result, "cache_read_tokens", cache_read)
    _put(result, "cache_write_tokens", cache_write)
    _put(result, "reasoning_tokens", reasoning)


def _first_int(data: Any, *keys: str) -> int | None:
    if not isinstance(data, dict):
        return None
    for key in keys:
        value = _as_int(data.get(key))
        if value is not None:
            return value
    return None


def _summarize_obj(obj: Any, provider: str | None, result: dict[str, Any]) -> None:
    if not isinstance(obj, dict):
        return
    obj_type = obj.get("type")
    if obj_type == "message" and "content" in obj and "usage" in obj:
        _merge(result, empty_summary("anthropic"))
        _anthropic_message(obj, result)
        return
    if isinstance(obj.get("choices"), list):
        _merge(result, empty_summary("openai_chat"))
        _openai_chat_summary([obj], result)
        return
    if (obj.get("object") == "response" or ("output" in obj and "usage" in obj)) and isinstance(obj.get("usage"), dict):
        _merge(result, empty_summary("openai_responses"))
        _responses_summary([obj], result)
        return
    # Generic recursive scan for a usage dict / model name.
    _scan_generic(obj, result)


def _anthropic_message(obj: dict[str, Any], result: dict[str, Any]) -> None:
    _put(result, "model", obj.get("model"))
    _put(result, "response_id", obj.get("id"))
    _put(result, "stop_reason", obj.get("stop_reason"))
    _apply_usage(result, obj.get("usage"))


def _scan_generic(obj: Any, result: dict[str, Any], depth: int = 0) -> None:
    if depth > 5:
        return
    if isinstance(obj, dict):
        if isinstance(obj.get("usage"), dict):
            _apply_usage(result, obj["usage"])
        if isinstance(obj.get("model"), str):
            _put(result, "model", obj["model"])
        if isinstance(obj.get("id"), str) and obj.get("object") in ("response", "chat.completion", "message"):
            _put(result, "response_id", obj["id"])
        if isinstance(obj.get("stop_reason"), str):
            _put(result, "stop_reason", obj["stop_reason"])
        for value in obj.values():
            if isinstance(value, (dict, list)):
                _scan_generic(value, result, depth + 1)
    elif isinstance(obj, list):
        for value in obj:
            if isinstance(value, (dict, list)):
                _scan_generic(value, result, depth + 1)


def summarize_events(events: Iterable[dict[str, Any]], provider: str | None = None) -> dict[str, Any]:
    """Summarize a list of JSON events/frames, trying provider parsers then generic."""
    events = [e for e in events if isinstance(e, dict)]
    result = empty_summary(provider)
    if not events:
        return result
    parsers = {
        "anthropic": _anthropic_summary,
        "openai_chat": _openai_chat_summary,
        "openai_responses": _responses_summary,
    }
    order = [provider] if provider in parsers else []
    order += [p for p in ("anthropic", "openai_chat", "openai_responses") if p not in order]
    for name in order:
        candidate = empty_summary(name if provider in (None, "custom") else provider)
        parsers[name](events, candidate)
        _merge(result, candidate)
    generic = empty_summary(provider)
    _scan_generic(events, generic)
    _merge(result, generic)
    if result.get("provider") in (None, "custom"):
        if any(e.get("type") == "message_start" or (e.get("type") == "message" and "content" in e) for e in events):
            result["provider"] = "anthropic"
        elif any(e.get("choices") for e in events):
            result["provider"] = "openai_chat"
        elif any("response.completed" in str(e.get("type", "")) or e.get("object") == "response" for e in events):
            result["provider"] = "openai_responses"
    return result


def summarize_obj(obj: Any, provider: str | None = None) -> dict[str, Any]:
    result = empty_summary(provider)
    _summarize_obj(obj, provider, result)
    return result


def summarize_content(content: bytes | None, content_type: str | None, provider: str | None = None) -> dict[str, Any]:
    """Parse a response body (SSE, JSON, JSONL) into token/model metadata."""
    if not content:
        return empty_summary(provider)
    text = content.decode("utf-8", "replace") if isinstance(content, (bytes, bytearray)) else str(content)
    ctype = (content_type or "").lower()
    stripped = text.lstrip()
    looks_sse = "text/event-stream" in ctype or stripped.startswith("event:") or stripped.startswith("data:")
    if looks_sse:
        events = list(iter_sse_events(text))
        return summarize_events(events, provider)
    objects = parse_json_frames(text)
    if not objects:
        return empty_summary(provider)
    result = empty_summary(provider)
    for obj in objects:
        _summarize_obj(obj, provider, result)
        if result.get("provider") in (None, "custom"):
            _merge(result, summarize_obj(obj, provider))
    # Fill any missed model/usage from generic scan across all objects.
    generic = empty_summary(provider)
    _scan_generic(objects, generic)
    _merge(result, generic)
    if result.get("provider") in (None, "custom"):
        first = objects[0]
        if first.get("type") == "message" and "content" in first:
            result["provider"] = "anthropic"
        elif "choices" in first:
            result["provider"] = "openai_chat"
        elif first.get("object") == "response" or "output" in first:
            result["provider"] = "openai_responses"
    return result


def summarize_ws(frames: Iterable[tuple[bool, bytes | str]]) -> dict[str, Any]:
    """Summarize WebSocket frames: (from_client, content) -> usage + counts.

    Text frames are parsed as JSON/JSONL; binary frames count toward bytes only.
    """
    events: list[dict[str, Any]] = []
    frame_count = 0
    total_bytes = 0
    text_payloads: list[str] = []
    for from_client, raw in frames:
        frame_count += 1
        content = raw if isinstance(raw, (bytes, bytearray)) else str(raw).encode("utf-8", "replace")
        total_bytes += len(content)
        try:
            text = content.decode("utf-8")
        except UnicodeDecodeError:
            continue
        if not text.strip():
            continue
        objs = parse_json_frames(text)
        if objs:
            events.extend(objs)
        if not from_client:
            text_payloads.append(text[:65536])
    summary = summarize_events(events)
    return {
        "summary": summary,
        "frames": frame_count,
        "bytes": total_bytes,
        "text_frames": text_payloads,
    }
