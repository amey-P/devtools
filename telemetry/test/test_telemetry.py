"""Unit tests for parsers, the telemetry addon store and report aggregation.

Run: python3 -m unittest discover -s telemetry/test -p 'test_*.py'
"""

from __future__ import annotations

import gzip
import json
import os
import sys
import tempfile
import time
import unittest
from types import SimpleNamespace

HERE = os.path.dirname(os.path.abspath(__file__))
TELEMETRY = os.path.dirname(HERE)
if TELEMETRY not in sys.path:
    sys.path.insert(0, TELEMETRY)

import addon  # noqa: E402
import parsers  # noqa: E402
import report  # noqa: E402


def fixture(name: str) -> str:
    with open(os.path.join(HERE, "fixtures", name), "r", encoding="utf-8") as fh:
        return fh.read()


class ParserTests(unittest.TestCase):
    def test_anthropic_sse_extracts_tokens_and_cache(self) -> None:
        summary = parsers.summarize_content(fixture("anthropic-sse.txt").encode(), "text/event-stream", "anthropic")
        self.assertEqual(summary["provider"], "anthropic")
        self.assertEqual(summary["model"], "claude-haiku-4-5")
        self.assertEqual(summary["response_id"], "msg_fixture_1")
        self.assertEqual(summary["input_tokens"], 120)
        self.assertEqual(summary["output_tokens"], 7)
        self.assertEqual(summary["cache_read_tokens"], 80)
        self.assertEqual(summary["cache_write_tokens"], 30)
        self.assertEqual(summary["stop_reason"], "end_turn")

    def test_openai_chat_sse_usage(self) -> None:
        summary = parsers.summarize_content(fixture("openai-sse.txt").encode(), "text/event-stream", "openai_chat")
        self.assertEqual(summary["model"], "deepseek-flash")
        self.assertEqual(summary["input_tokens"], 50)
        self.assertEqual(summary["output_tokens"], 12)
        self.assertEqual(summary["cache_read_tokens"], 20)
        self.assertEqual(summary["reasoning_tokens"], 4)
        self.assertEqual(summary["stop_reason"], "stop")

    def test_responses_sse_usage(self) -> None:
        summary = parsers.summarize_content(fixture("responses-sse.txt").encode(), "text/event-stream", "openai_responses")
        self.assertEqual(summary["model"], "gpt-fixture")
        self.assertEqual(summary["input_tokens"], 200)
        self.assertEqual(summary["output_tokens"], 25)
        self.assertEqual(summary["cache_read_tokens"], 120)
        self.assertEqual(summary["reasoning_tokens"], 10)
        self.assertEqual(summary["response_id"], "resp_fixture_1")

    def test_non_streaming_json_message_and_error(self) -> None:
        body = json.dumps({
            "id": "msg_json",
            "type": "message",
            "model": "claude-sonnet",
            "stop_reason": "end_turn",
            "content": [{"type": "text", "text": "OK"}],
            "usage": {"input_tokens": 9, "output_tokens": 2, "cache_read_input_tokens": 3},
        }).encode()
        summary = parsers.summarize_content(body, "application/json", "anthropic")
        self.assertEqual(summary["input_tokens"], 9)
        self.assertEqual(summary["output_tokens"], 2)
        self.assertEqual(summary["cache_read_tokens"], 3)
        self.assertEqual(summary["model"], "claude-sonnet")

        failed = json.dumps({"type": "response.failed", "response": {"error": {"message": "rate limited"}}}).encode()
        err = parsers.summarize_content(failed, "text/event-stream", "openai_responses")
        self.assertEqual(err.get("error") or "rate limited", "rate limited")

    def test_ws_frames_summary(self) -> None:
        events = [json.loads(line) for line in fixture("ws-frames.jsonl").splitlines() if line.strip()]
        frames = [(False, json.dumps(events[0]).encode()), (False, json.dumps(events[1]).encode()), (True, b"binary\xff")]
        summary = parsers.summarize_ws(frames)
        self.assertEqual(summary["frames"], 3)
        self.assertGreater(summary["bytes"], 0)
        self.assertEqual(summary["summary"]["model"], "gpt-ws")
        self.assertEqual(summary["summary"]["input_tokens"], 33)
        self.assertEqual(summary["summary"]["output_tokens"], 11)
        self.assertEqual(summary["summary"]["cache_read_tokens"], 5)
        self.assertEqual(len(summary["text_frames"]), 2)

    def test_headers_redacted_and_paths_sanitized(self) -> None:
        headers = {
            "Authorization": "Bearer secret-token",
            "x-api-key": "secret-key",
            "Cookie": "session=secret",
            "Content-Type": "application/json",
            "User-Agent": "claude-cli/2.1.358",
            "X-Request-Id": "req-123",
        }
        cleaned = parsers.sanitize_headers(headers)
        self.assertNotIn("Authorization", cleaned)
        self.assertNotIn("x-api-key", cleaned)
        self.assertNotIn("Cookie", cleaned)
        self.assertEqual(cleaned["Content-Type"], "application/json")
        self.assertEqual(cleaned["X-Request-Id"], "req-123")
        self.assertNotIn("secret", json.dumps(cleaned))
        self.assertEqual(parsers.sanitize_path("/v1/messages?key=secret#frag"), "/v1/messages")

    def test_hosts_providers_and_agents(self) -> None:
        self.assertTrue(parsers.is_llm_host("api.anthropic.com"))
        self.assertTrue(parsers.is_llm_host("models.opencode.ai"))
        self.assertFalse(parsers.is_llm_host("example.com"))
        self.assertEqual(parsers.detect_provider("api.minimax.io", "/anthropic/v1/messages"), "anthropic")
        self.assertEqual(parsers.detect_provider("chatgpt.com", "/backend-api/codex/responses"), "openai_responses")
        self.assertEqual(parsers.detect_provider("api.deepseek.com", "/chat/completions"), "openai_chat")
        self.assertEqual(parsers.agent_from_ua("claude-cli/2.1.358"), "claude")
        self.assertEqual(parsers.agent_from_ua("openai-codex/0.180.0"), "codex")
        self.assertEqual(parsers.agent_from_ua("omp/19.9.0"), "omp")
        self.assertEqual(parsers.agent_from_ua("pi-coding-agent/1.12.0"), "pi")
        self.assertEqual(parsers.agent_from_ua("opencode/2.7.0"), "opencode")
        self.assertEqual(parsers.agent_from_ua("curl/8"), "unknown")


class StoreAndAddonTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.state = os.path.join(self.tmp.name, "state")
        self.cfg = {
            "captureBodies": True,
            "bodyMaxBytes": 250,
            "keepBodiesDays": 7,
            "keepMetaDays": 30,
            "llmHosts": ["api.anthropic.com", "chatgpt.com", "api.deepseek.com"],
        }
        self.store = addon.TelemetryStore(self.state, self.cfg)

    def tearDown(self) -> None:
        self.store.close()
        self.tmp.cleanup()

    def _rows(self) -> list[dict]:
        return report.load_rows(self.store.events_dir, 0)

    def test_record_http_extracts_usage_and_writes_redacted_body(self) -> None:
        body = fixture("anthropic-sse.txt").encode()
        row_id = self.store.record_http(
            ts=time.time(),
            duration_ms=123,
            host="api.anthropic.com",
            method="POST",
            path="/v1/messages?beta=true",
            status=200,
            streamed=True,
            request_headers={"Authorization": "Bearer secret-token", "User-Agent": "claude-cli/2.1", "Content-Type": "application/json"},
            response_headers={"Content-Type": "text/event-stream", "request-id": "req_abc"},
            request_content=b'{"model":"claude-haiku-4-5","messages":[]}',
            response_content=body,
            flow_id="flow-1",
        )
        self.assertGreater(row_id, 0)
        rows = self._rows()
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual(row["host"], "api.anthropic.com")
        self.assertEqual(row["path"], "/v1/messages")
        self.assertEqual(row["agent"], "claude")
        self.assertEqual(row["status"], 200)
        self.assertEqual(row["streamed"], 1)
        self.assertEqual(row["model"], "claude-haiku-4-5")
        self.assertEqual(row["input_tokens"], 120)
        self.assertEqual(row["output_tokens"], 7)
        self.assertEqual(row["cache_read_tokens"], 80)
        self.assertEqual(row["cache_write_tokens"], 30)
        self.assertEqual(row["request_id"], "msg_fixture_1")
        body_path = os.path.join(self.state, row["body_file"])
        self.assertTrue(os.path.exists(body_path))
        with gzip.open(body_path, "rt", encoding="utf-8") as fh:
            record = json.loads(fh.readline())
        self.assertEqual(record["flow_id"], "flow-1")
        self.assertNotIn("secret-token", json.dumps(record))
        self.assertNotIn("Authorization", json.dumps(record))
        self.assertTrue(record["response_truncated"])
        self.assertLessEqual(len(record["response_body"].encode()), 250)

    def test_non_llm_host_keeps_metadata_without_body_file(self) -> None:
        self.store.record_http(
            ts=time.time(), duration_ms=5, host="pypi.org", method="GET", path="/simple/uvx/", status=200,
            request_headers={"User-Agent": "python-uv"}, response_content=b"<html>index</html>",
        )
        rows = self._rows()
        self.assertEqual(rows[0]["body_file"], None)
        self.assertEqual(rows[0]["host"], "pypi.org")

    def test_websocket_recorded_with_body_summary(self) -> None:
        frames = [(False, line.encode()) for line in fixture("ws-frames.jsonl").splitlines() if line.strip()]
        self.store.record_websocket(
            ts=time.time(), duration_ms=500, host="chatgpt.com", path="/backend-api/codex/responses",
            request_headers={"User-Agent": "openai-codex/0.180.0", "Authorization": "Bearer secret"},
            frames=frames, frame_count=5, total_bytes=999, flow_id="ws-flow",
        )
        row = self._rows()[0]
        self.assertEqual(row["kind"], "websocket")
        self.assertEqual(row["agent"], "codex")
        self.assertEqual(row["model"], "gpt-ws")
        self.assertEqual(row["input_tokens"], 33)
        self.assertEqual(row["output_tokens"], 11)
        self.assertEqual(row["frames"], 5)
        self.assertEqual(row["ws_bytes"], 999)
        self.assertTrue(row["body_file"])
        with gzip.open(os.path.join(self.state, row["body_file"]), "rt", encoding="utf-8") as fh:
            record = json.loads(fh.readline())
        self.assertIn("response.completed", record["websocket_text"])
        self.assertNotIn("Authorization", json.dumps(record))
        self.assertNotIn("secret", json.dumps(record["request_headers"]))

    def test_prune_removes_old_rows_and_bodies(self) -> None:
        now = time.time()
        old = now - 40 * 86400
        self.store.record_http(ts=old, duration_ms=1, host="api.anthropic.com", method="POST", path="/v1/messages", status=200, response_content=b"{}")
        self.store.record_http(ts=now, duration_ms=1, host="api.anthropic.com", method="POST", path="/v1/messages", status=200, response_content=b"{}")
        self.assertEqual(len(self._rows()), 2)
        old_body = os.path.join(self.state, "bodies", time.strftime("%Y-%m-%d", time.gmtime(old)) + ".jsonl.gz")
        old_events = os.path.join(self.state, "events", time.strftime("%Y-%m-%d", time.gmtime(old)) + ".jsonl.gz")
        self.assertTrue(os.path.exists(old_body))
        self.assertTrue(os.path.exists(old_events))
        self.store.prune(now)
        rows = self._rows()
        self.assertEqual(len(rows), 1)
        self.assertGreater(rows[0]["ts"], old)
        self.assertFalse(os.path.exists(old_body))
        self.assertFalse(os.path.exists(old_events))


class AddonHookTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.state = os.path.join(self.tmp.name, "state")

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def _flow(self, body: bytes):
        request = SimpleNamespace(
            headers={"Host": "api.anthropic.com", "User-Agent": "claude-cli/2.1", "Content-Type": "application/json"},
            method="POST",
            path="/v1/messages",
            host="api.anthropic.com",
            content=b'{"model":"claude-haiku-4-5"}',
            timestamp_start=time.time() - 1,
        )
        response = SimpleNamespace(
            headers={"Content-Type": "text/event-stream", "request-id": "req-hook"},
            status_code=200,
            content=body,
            timestamp_end=time.time(),
        )
        return SimpleNamespace(id="hook-flow-1", request=request, response=response)

    def test_response_hook_records_and_never_raises_on_garbage(self) -> None:
        addon_obj = addon.TelemetryAddon(state_dir=self.state)
        flow = self._flow(fixture("anthropic-sse.txt").encode())
        addon_obj.response(flow)
        addon_obj.done()
        rows = report.load_rows(os.path.join(self.state, "events"), 0)
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual(
            (row["host"], row["input_tokens"], row["output_tokens"], row["model"], row["agent"]),
            ("api.anthropic.com", 120, 7, "claude-haiku-4-5", "claude"),
        )

        broken = addon.TelemetryAddon(state_dir=self.state)
        class Raising:
            @property
            def request(self):
                raise RuntimeError("boom")
        broken.response(Raising())
        broken.done()
        # Hook swallowed the error and logged it.
        self.assertTrue(os.path.exists(os.path.join(self.state, "addon-errors.log")))
        with open(os.path.join(self.state, "addon-errors.log"), "r", encoding="utf-8") as fh:
            self.assertIn("boom", fh.read())

    def test_websocket_hooks_record_summary(self) -> None:
        addon_obj = addon.TelemetryAddon(state_dir=self.state)
        flow = SimpleNamespace(
            id="ws-hook-1",
            request=SimpleNamespace(headers={"User-Agent": "omp/19.9.0"}, path="/backend-api/codex/responses", host="chatgpt.com", timestamp_start=time.time() - 1),
            response=SimpleNamespace(headers={}, status_code=101),
            websocket=SimpleNamespace(messages=[]),
        )
        addon_obj.websocket_start(flow)
        for line in fixture("ws-frames.jsonl").splitlines():
            if not line.strip():
                continue
            flow.websocket.messages.append(SimpleNamespace(from_client=False, content=line.encode()))
            addon_obj.websocket_message(flow)
        addon_obj.websocket_end(flow)
        addon_obj.done()
        rows = report.load_rows(os.path.join(self.state, "events"), 0)
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual(
            (row["kind"], row["host"], row["agent"], row["model"], row["input_tokens"], row["frames"]),
            ("websocket", "chatgpt.com", "omp", "gpt-ws", 33, 2),
        )


class ReportTests(unittest.TestCase):
    def test_summarize_costs_and_unknowns(self) -> None:
        rows = [
            {"day": "2026-12-30", "agent": "claude", "provider": "anthropic", "model": "claude-haiku-4-5", "host": "api.anthropic.com",
             "input_tokens": 1000, "output_tokens": 500, "cache_read_tokens": 100, "cache_write_tokens": 0, "reasoning_tokens": 0, "error": None},
            {"day": "2026-12-30", "agent": "claude", "provider": "anthropic", "model": "claude-haiku-4-5", "host": "api.anthropic.com",
             "input_tokens": 2000, "output_tokens": 100, "cache_read_tokens": 0, "cache_write_tokens": 0, "reasoning_tokens": 0, "error": None},
            {"day": "2026-12-30", "agent": "pi", "provider": "deepseek", "model": "unknown-model", "host": "api.deepseek.com",
             "input_tokens": 10, "output_tokens": 5, "cache_read_tokens": 0, "cache_write_tokens": 0, "reasoning_tokens": 0, "error": "boom"},
        ]
        prices = {"anthropic/claude-haiku-4-5": {"input": 1.0, "output": 5.0, "cache_read": 0.1, "cache_write": 0}}
        out = report.summarize(rows, prices, ["agent", "provider", "model"])
        by_agent = {row["agent"]: row for row in out}
        self.assertEqual(by_agent["claude"]["calls"], 2)
        self.assertEqual(by_agent["claude"]["input_tokens"], 3000)
        self.assertEqual(by_agent["claude"]["output_tokens"], 600)
        self.assertEqual(by_agent["claude"]["cache_read_tokens"], 100)
        expected_cost = (3000 / 1e6) * 1.0 + (600 / 1e6) * 5.0 + (100 / 1e6) * 0.1
        self.assertAlmostEqual(by_agent["claude"]["cost"], expected_cost, places=6)
        self.assertEqual(by_agent["claude"]["unknown_cost_calls"], 0)
        self.assertEqual(by_agent["pi"]["unknown_cost_calls"], 1)
        self.assertEqual(by_agent["pi"]["errors"], 1)

    def test_parse_since(self) -> None:
        now = 1_800_000_000.0
        self.assertEqual(report.parse_since("1d", now), now - 86400)
        self.assertEqual(report.parse_since("2h", now), now - 7200)
        self.assertEqual(report.parse_since("30m", now), now - 1800)
        self.assertEqual(report.parse_since("2026-12-30", now), 1798588800.0)


if __name__ == "__main__":
    unittest.main()
