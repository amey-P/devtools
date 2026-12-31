#!/usr/bin/env python3
"""Build a SQLite copy of the JSONL telemetry events for ad-hoc SQL queries.

The mitmproxy addon stores events as gzipped JSONL (the Homebrew cask's embedded
Python lacks the sqlite3 module).  This script runs under the system python3,
which has sqlite3, and rebuilds ~/.local/state/agentctl/telemetry/telemetry.sqlite
as a snapshot.  Run it before SQL analysis, or use report.py / DuckDB directly.

Usage:
  python3 telemetry/sqlite_import.py [--events DIR] [--db PATH]
  sqlite3 ~/.local/state/agentctl/telemetry/telemetry.sqlite \
    "select agent, provider, model, sum(input_tokens), sum(output_tokens) from exchanges group by 1,2,3"
"""

from __future__ import annotations

import argparse
import os
import sqlite3
import sys

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

from report import default_events_dir, read_event_files  # noqa: E402

COLUMNS = [
    "ts", "duration_ms", "kind", "agent", "user_agent", "provider", "host", "method", "path",
    "status", "streamed", "model", "request_id", "input_tokens", "output_tokens",
    "cache_read_tokens", "cache_write_tokens", "reasoning_tokens", "stop_reason", "error",
    "request_bytes", "response_bytes", "frames", "ws_bytes", "body_file",
]


def default_db_path() -> str:
    return os.path.join(os.path.expanduser("~"), ".local", "state", "agentctl", "telemetry", "telemetry.sqlite")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Import telemetry JSONL events into a SQLite snapshot")
    parser.add_argument("--events", default=default_events_dir())
    parser.add_argument("--db", default=default_db_path())
    args = parser.parse_args(argv)
    rows = list(read_event_files(args.events))
    os.makedirs(os.path.dirname(args.db), exist_ok=True)
    tmp = args.db + ".tmp"
    if os.path.exists(tmp):
        os.remove(tmp)
    conn = sqlite3.connect(tmp)
    try:
        conn.executescript(
            """
            CREATE TABLE exchanges (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ts REAL NOT NULL,
                duration_ms INTEGER,
                kind TEXT NOT NULL DEFAULT 'http',
                agent TEXT,
                user_agent TEXT,
                provider TEXT,
                host TEXT,
                method TEXT,
                path TEXT,
                status INTEGER,
                streamed INTEGER DEFAULT 0,
                model TEXT,
                request_id TEXT,
                input_tokens INTEGER,
                output_tokens INTEGER,
                cache_read_tokens INTEGER,
                cache_write_tokens INTEGER,
                reasoning_tokens INTEGER,
                stop_reason TEXT,
                error TEXT,
                request_bytes INTEGER,
                response_bytes INTEGER,
                frames INTEGER,
                ws_bytes INTEGER,
                body_file TEXT
            );
            CREATE INDEX idx_exchanges_ts ON exchanges(ts);
            CREATE INDEX idx_exchanges_host ON exchanges(host);
            CREATE INDEX idx_exchanges_model ON exchanges(model);
            """
        )
        placeholders = ",".join("?" for _ in COLUMNS)
        for row in rows:
            values = [row.get(col) for col in COLUMNS]
            if values[0] is None:
                continue
            conn.execute(f"INSERT INTO exchanges ({','.join(COLUMNS)}) VALUES ({placeholders})", values)
        conn.commit()
    finally:
        conn.close()
    os.replace(tmp, args.db)
    try:
        os.chmod(args.db, 0o600)
    except OSError:
        pass
    print(f"imported {len(rows)} events into {args.db}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
