"""Small SQLite layer. Everything the bot remembers lives in one file."""
import json
import os
import sqlite3
import threading
import time

DATA_DIR = os.environ.get("DATA_DIR", "./data")
os.makedirs(os.path.join(DATA_DIR, "videos"), exist_ok=True)
DB_PATH = os.path.join(DATA_DIR, "bot.sqlite3")
_lock = threading.RLock()

DEFAULT_SETTINGS = {
    "paused": "0",
    "cooldown_until": "0",      # set automatically when Instagram asks the bot to slow down
    "daily_comment_limit": "60",
    "daily_dm_limit": "40",
    "min_delay": "25",          # seconds between two actions (random between min and max)
    "max_delay": "90",
    "poll_minutes": "4",
    "active_from": "0",         # hour of day (bot timezone offset below) the bot may act
    "active_to": "24",
    "tz_offset_minutes": "330", # IST by default
    "store_link": "",
}


def connect():
    conn = sqlite3.connect(DB_PATH, check_same_thread=False, timeout=30)
    conn.row_factory = sqlite3.Row
    return conn


_conn = connect()


def init():
    with _lock:
        _conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS rules (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              name TEXT NOT NULL,
              reel_pk TEXT NOT NULL,              -- a reel's id, or '*' for every recent reel
              keywords TEXT NOT NULL,             -- JSON list; empty list = reply to every comment
              match_mode TEXT NOT NULL DEFAULT 'contains',   -- contains | exact
              reply_enabled INTEGER NOT NULL DEFAULT 1,
              reply_templates TEXT NOT NULL DEFAULT '[]',    -- JSON list, one is picked at random
              dm_enabled INTEGER NOT NULL DEFAULT 0,
              dm_template TEXT NOT NULL DEFAULT '',
              only_new INTEGER NOT NULL DEFAULT 1,           -- ignore comments written before the rule existed
              enabled INTEGER NOT NULL DEFAULT 1,
              created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS processed (
              comment_pk TEXT NOT NULL, rule_id INTEGER NOT NULL, at INTEGER NOT NULL,
              PRIMARY KEY (comment_pk)
            );
            CREATE TABLE IF NOT EXISTS activity (
              id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL,
              status TEXT NOT NULL, reel_pk TEXT, username TEXT, rule_id INTEGER, detail TEXT
            );
            CREATE INDEX IF NOT EXISTS activity_at ON activity (at);
            CREATE TABLE IF NOT EXISTS posts (
              id INTEGER PRIMARY KEY AUTOINCREMENT, video_path TEXT NOT NULL, original_name TEXT,
              caption TEXT NOT NULL DEFAULT '', scheduled_at INTEGER NOT NULL,
              status TEXT NOT NULL DEFAULT 'scheduled',   -- scheduled | posting | posted | failed | cancelled
              result_url TEXT, error TEXT, created_at INTEGER NOT NULL
            );
            """
        )
        for key, value in DEFAULT_SETTINGS.items():
            _conn.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (key, value))
        _conn.commit()


def q(sql, params=()):
    with _lock:
        return [dict(row) for row in _conn.execute(sql, params).fetchall()]


def one(sql, params=()):
    rows = q(sql, params)
    return rows[0] if rows else None


def run(sql, params=()):
    with _lock:
        cur = _conn.execute(sql, params)
        _conn.commit()
        return cur.lastrowid


def get_settings():
    return {row["key"]: row["value"] for row in q("SELECT key, value FROM settings")}


def set_setting(key, value):
    run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", (key, str(value)))


def setting_int(key):
    try:
        return int(float(get_settings().get(key, DEFAULT_SETTINGS.get(key, "0"))))
    except ValueError:
        return int(DEFAULT_SETTINGS.get(key, "0"))


def log(kind, status, detail="", reel_pk=None, username=None, rule_id=None):
    run(
        "INSERT INTO activity (at, kind, status, reel_pk, username, rule_id, detail) VALUES (?,?,?,?,?,?,?)",
        (int(time.time()), kind, status, reel_pk, username, rule_id, detail[:500]),
    )
    # Keep the log from growing forever.
    run("DELETE FROM activity WHERE id < (SELECT COALESCE(MAX(id), 0) - 5000 FROM activity)")


def rule_row(row):
    row["keywords"] = json.loads(row["keywords"] or "[]")
    row["reply_templates"] = json.loads(row["reply_templates"] or "[]")
    for key in ("reply_enabled", "dm_enabled", "only_new", "enabled"):
        row[key] = bool(row[key])
    return row


def day_start(tz_offset_minutes):
    """Unix time of the most recent local midnight in the bot's timezone."""
    now = int(time.time())
    local = now + tz_offset_minutes * 60
    return local - (local % 86400) - tz_offset_minutes * 60


def count_today(kind):
    start = day_start(setting_int("tz_offset_minutes"))
    row = one("SELECT COUNT(*) AS n FROM activity WHERE kind = ? AND status = 'ok' AND at >= ?", (kind, start))
    return row["n"] if row else 0
