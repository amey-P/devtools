#!/usr/bin/env python3
"""Summarize local agent telemetry from the addon's gzipped JSONL events.

Usage:
  python3 telemetry/report.py --since 7d
  python3 telemetry/report.py --since 2026-12-01 --by agent,provider,model
  python3 telemetry/report.py --since 1d --json

Events live in ~/.local/state/agentctl/telemetry/events/YYYY-MM-DD.jsonl.gz.
Costs are estimates from telemetry/prices.json (USD per million tokens);
unknown models contribute cost=null and a count of unpriced calls.
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import sys
import time
from datetime import datetime, timezone
from typing import Any

_HERE = os.path.dirname(os.path.abspath(__file__))


def default_events_dir() -> str:
    return os.path.join(os.path.expanduser("~"), ".local", "state", "agentctl", "telemetry", "events")


def load_prices(path: str | None = None) -> dict[str, dict[str, float]]:
    price_path = path or os.environ.get("AGENT_TELEMETRY_PRICES") or os.path.join(_HERE, "prices.json")
    try:
        with open(price_path, "r", encoding="utf-8") as fh:
            raw = json.load(fh)
    except (OSError, ValueError):
        return {}
    models = raw.get("models") if isinstance(raw, dict) else None
    if not isinstance(models, dict):
        return {}
    out: dict[str, dict[str, float]] = {}
    for key, entry in models.items():
        if not isinstance(entry, dict):
            continue
        clean: dict[str, float] = {}
        for field in ("input", "output", "cache_read", "cache_write"):
            value = entry.get(field)
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                clean[field] = float(value)
        out[str(key)] = clean
    return out


def parse_since(value: str, now: float | None = None) -> float:
    now = time.time() if now is None else now
    text = (value or "").strip()
    if not text:
        return 0.0
    unit = text[-1].lower()
    if unit in ("d", "h", "m") and text[:-1].replace(".", "", 1).isdigit():
        amount = float(text[:-1])
        factor = {"d": 86400, "h": 3600, "m": 60}[unit]
        return now - amount * factor
    if unit == "w" and text[:-1].replace(".", "", 1).isdigit():
        return now - float(text[:-1]) * 604800
    try:
        dt = datetime.strptime(text, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except ValueError:
        raise SystemExit(f"invalid --since value: {value!r} (use 7d, 24h, 30m, 2w or YYYY-MM-DD)")


def _price_for(prices: dict[str, dict[str, float]], provider: str | None, model: str | None) -> dict[str, float] | None:
    if not model:
        return None
    if provider:
        entry = prices.get(f"{provider}/{model}")
        if entry is not None:
            return entry
    return prices.get(model)


def cost_of(entry: dict[str, float] | None, row: dict[str, Any]) -> float | None:
    if entry is None:
        return None
    known = False
    total = 0.0
    for field, price_field in (
        ("input_tokens", "input"),
        ("output_tokens", "output"),
        ("cache_read_tokens", "cache_read"),
        ("cache_write_tokens", "cache_write"),
    ):
        tokens = row.get(field)
        price = entry.get(price_field)
        if tokens is None or price is None:
            continue
        known = True
        total += float(tokens) / 1_000_000.0 * price
    return total if known else None


def summarize(rows: list[dict[str, Any]], prices: dict[str, dict[str, float]], group_by: list[str]) -> list[dict[str, Any]]:
    groups: dict[tuple[Any, ...], dict[str, Any]] = {}
    for row in rows:
        key = tuple(row.get(col) for col in group_by)
        bucket = groups.get(key)
        if bucket is None:
            bucket = {col: row.get(col) for col in group_by}
            bucket.update(
                {
                    "calls": 0,
                    "input_tokens": 0,
                    "output_tokens": 0,
                    "cache_read_tokens": 0,
                    "cache_write_tokens": 0,
                    "reasoning_tokens": 0,
                    "cost": 0.0,
                    "unknown_cost_calls": 0,
                    "errors": 0,
                }
            )
            groups[key] = bucket
        bucket["calls"] += 1
        for field in ("input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "reasoning_tokens"):
            value = row.get(field)
            if value is not None:
                bucket[field] += int(value)
        if row.get("error"):
            bucket["errors"] += 1
        cost = cost_of(_price_for(prices, row.get("provider"), row.get("model")), row)
        if cost is None:
            bucket["unknown_cost_calls"] += 1
        else:
            bucket["cost"] += cost
    out = []
    for key in sorted(groups, key=lambda k: tuple("" if v is None else str(v) for v in k)):
        bucket = groups[key]
        bucket["cost"] = round(bucket["cost"], 6)
        out.append(bucket)
    return out


def read_event_files(events_dir: str):
    """Yield event dicts from every gzipped JSONL file in events_dir (sorted)."""
    if not os.path.isdir(events_dir):
        raise SystemExit(f"telemetry events directory not found: {events_dir}")
    try:
        names = sorted(n for n in os.listdir(events_dir) if n.endswith(".jsonl.gz"))
    except OSError as exc:
        raise SystemExit(f"cannot read telemetry events: {exc}")
    for name in names:
        path = os.path.join(events_dir, name)
        try:
            with gzip.open(path, "rt", encoding="utf-8") as fh:
                for line in fh:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        obj = json.loads(line)
                    except ValueError:
                        continue
                    if isinstance(obj, dict):
                        yield obj
        except (OSError, EOFError):
            continue


def load_rows(events_dir: str, since: float) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for event in read_event_files(events_dir):
        ts = event.get("ts")
        if not isinstance(ts, (int, float)) or ts < since:
            continue
        event = dict(event)
        try:
            event["day"] = datetime.fromtimestamp(float(ts), timezone.utc).strftime("%Y-%m-%d")
        except (ValueError, OSError, OverflowError):
            event["day"] = None
        rows.append(event)
    return rows


def format_table(rows: list[dict[str, Any]], group_by: list[str]) -> str:
    headers = list(group_by) + ["calls", "in", "out", "cache_r", "cache_w", "reason", "cost_usd", "unpriced"]
    lines = ["\t".join(headers)]
    for row in rows:
        cost = f"{row['cost']:.4f}" if row["unknown_cost_calls"] == 0 else f"~{row['cost']:.4f}"
        values = [str(row.get(col) if row.get(col) is not None else "-") for col in group_by]
        values += [
            str(row["calls"]),
            str(row["input_tokens"]),
            str(row["output_tokens"]),
            str(row["cache_read_tokens"]),
            str(row["cache_write_tokens"]),
            str(row["reasoning_tokens"]),
            cost,
            str(row["unknown_cost_calls"]),
        ]
        lines.append("\t".join(values))
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Summarize local agent telemetry")
    parser.add_argument("--events", default=default_events_dir(), help="events directory (default ~/.local/state/agentctl/telemetry/events)")
    parser.add_argument("--prices", default=None)
    parser.add_argument("--since", default="7d", help="7d, 24h, 30m, 2w or YYYY-MM-DD (default 7d)")
    parser.add_argument("--by", default="day,agent,provider,model", help="comma-separated group columns")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    group_by = [col.strip() for col in args.by.split(",") if col.strip()]
    allowed = {"day", "agent", "provider", "model", "host"}
    if not group_by or any(col not in allowed for col in group_by):
        raise SystemExit(f"--by columns must be in {', '.join(sorted(allowed))}")
    since = parse_since(args.since)
    rows = load_rows(args.events, since)
    prices = load_prices(args.prices)
    summary = summarize(rows, prices, group_by)
    if args.json:
        print(json.dumps(summary, indent=2, sort_keys=True))
    else:
        print(format_table(summary, group_by))
    return 0


if __name__ == "__main__":
    sys.exit(main())
