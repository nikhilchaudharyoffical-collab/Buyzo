"""HTTP API used by the BuyDo admin panel. Every route except /health needs the shared token."""
import hmac
import json
import os
import re
import time
import uuid
from datetime import datetime, timezone

from flask import Flask, jsonify, request

import db
import worker

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 220 * 1024 * 1024  # reels are normally far smaller
TOKEN = os.environ.get("IG_BOT_TOKEN", "")
db.init()

NUMERIC_SETTINGS = {
    "daily_comment_limit": (0, 500), "daily_dm_limit": (0, 300), "min_delay": (5, 600), "max_delay": (5, 1200),
    "poll_minutes": (1, 60), "active_from": (0, 23), "active_to": (1, 24), "tz_offset_minutes": (-720, 840),
}


@app.before_request
def guard():
    if request.path == "/health" or request.method == "OPTIONS":
        return None
    sent = request.headers.get("X-Bot-Token", "")
    if not TOKEN or not hmac.compare_digest(sent.encode(), TOKEN.encode()):
        return jsonify(error="Unauthorized"), 401
    return None


def bad(message, status=400):
    return jsonify(error=message), status


@app.get("/health")
def health():
    return jsonify(ok=True)


# ---- status & safety -------------------------------------------------------
@app.get("/status")
def status():
    s = db.get_settings()
    cooldown = max(0, int(float(s["cooldown_until"])) - int(time.time()))
    return jsonify(
        connected=worker.ig.logged_in,
        username=worker.ig.username,
        error=worker.ig.error,
        needs_code=worker.ig.needs_code,
        paused=s["paused"] == "1",
        cooldown_seconds=cooldown,
        in_active_hours=worker.in_active_hours(),
        today={"comments": db.count_today("comment"), "dms": db.count_today("dm"), "posts": db.count_today("post")},
        limits={"comments": int(s["daily_comment_limit"]), "dms": int(s["daily_dm_limit"])},
        settings=s,
    )


@app.post("/login")
def login():
    db.set_setting("cooldown_until", 0)
    return jsonify(connected=worker.ig.login(), error=worker.ig.error)


@app.post("/challenge")
def challenge():
    code = str((request.get_json(silent=True) or {}).get("code", "")).strip()
    if not re.fullmatch(r"\d{4,8}", code):
        return bad("Enter the 6 digit code Instagram sent you")
    worker.ig.submit_code(code)
    return jsonify(ok=True)


@app.post("/pause")
def pause():
    paused = bool((request.get_json(silent=True) or {}).get("paused"))
    db.set_setting("paused", "1" if paused else "0")
    if not paused:
        db.set_setting("cooldown_until", 0)
    db.log("system", "info", "Automation paused" if paused else "Automation resumed")
    return jsonify(paused=paused)


@app.put("/settings")
def update_settings():
    body = request.get_json(silent=True) or {}
    for key, (low, high) in NUMERIC_SETTINGS.items():
        if key in body:
            try:
                value = int(float(body[key]))
            except (TypeError, ValueError):
                return bad(f"{key} must be a number")
            if not low <= value <= high:
                return bad(f"{key} must be between {low} and {high}")
            db.set_setting(key, value)
    s = db.get_settings()
    if int(s["max_delay"]) < int(s["min_delay"]):
        db.set_setting("max_delay", s["min_delay"])
    if "store_link" in body:
        db.set_setting("store_link", str(body["store_link"]).strip()[:300])
    return jsonify(settings=db.get_settings())


@app.get("/activity")
def activity():
    limit = min(int(request.args.get("limit", 60)), 300)
    kind = request.args.get("kind")
    if kind:
        rows = db.q("SELECT * FROM activity WHERE kind = ? ORDER BY id DESC LIMIT ?", (kind, limit))
    else:
        rows = db.q("SELECT * FROM activity ORDER BY id DESC LIMIT ?", (limit,))
    return jsonify(items=rows)


# ---- reels -------------------------------------------------------------------
def with_counts(items):
    """Adds how many automatic replies and rules each item has."""
    counts = {r["reel_pk"]: r["n"] for r in db.q("SELECT reel_pk, COUNT(*) AS n FROM activity WHERE status='ok' AND kind IN ('comment','dm') GROUP BY reel_pk")}
    rule_counts = {}
    for rule in db.q("SELECT reel_pk FROM rules WHERE enabled = 1"):
        rule_counts[rule["reel_pk"]] = rule_counts.get(rule["reel_pk"], 0) + 1
    for item in items:
        item["actions"] = counts.get(item["pk"], 0)
        item["rules"] = rule_counts.get(item["pk"], 0)
    return rule_counts


@app.get("/reels")
def reels():
    try:
        items = worker.ig.reels(force=request.args.get("refresh") == "1")
    except Exception as exc:  # noqa: BLE001
        return bad(f"Could not load reels: {exc}", 502)
    rule_counts = with_counts(items)
    return jsonify(items=items, all_reels_rules=rule_counts.get("*", 0))


@app.get("/feed")
def feed():
    """Photos, carousels and normal videos. (/posts is the list of scheduled reels.)"""
    try:
        items = worker.ig.posts(force=request.args.get("refresh") == "1")
    except Exception as exc:  # noqa: BLE001
        return bad(f"Could not load posts: {exc}", 502)
    with_counts(items)
    return jsonify(items=items)


@app.get("/reels/<pk>/analysis")
def analysis(pk):
    if not re.fullmatch(r"\d+(_\d+)?", pk):
        return bad("Invalid reel id")
    try:
        return jsonify(worker.ig.analysis(pk))
    except Exception as exc:  # noqa: BLE001
        return bad(f"Could not analyze this reel: {exc}", 502)


# ---- rules -------------------------------------------------------------------
def clean_rule(body):
    name = str(body.get("name", "")).strip()[:80]
    reel_pk = str(body.get("reel_pk", "")).strip()
    if not name:
        return None, "Give the rule a name"
    if reel_pk != "*" and not re.fullmatch(r"\d+(_\d+)?", reel_pk):
        return None, "Choose a reel (or All reels)"
    keywords = [str(k).strip()[:40] for k in body.get("keywords", []) if str(k).strip()][:30]
    templates = [str(t).strip()[:2000] for t in body.get("reply_templates", []) if str(t).strip()][:10]
    dm = str(body.get("dm_template", "")).strip()[:2000]
    reply_enabled, dm_enabled = bool(body.get("reply_enabled", True)), bool(body.get("dm_enabled", False))
    if reply_enabled and not templates:
        return None, "Add at least one reply, or switch replies off"
    if dm_enabled and not dm:
        return None, "Write the DM message, or switch DMs off"
    if not reply_enabled and not dm_enabled:
        return None, "Turn on a reply, a DM, or both"
    mode = body.get("match_mode", "contains")
    if mode not in ("contains", "exact"):
        return None, "Invalid match mode"
    return {
        "name": name, "reel_pk": reel_pk, "keywords": json.dumps(keywords), "match_mode": mode,
        "reply_enabled": int(reply_enabled), "reply_templates": json.dumps(templates),
        "dm_enabled": int(dm_enabled), "dm_template": dm, "only_new": int(bool(body.get("only_new", True))),
        "enabled": int(bool(body.get("enabled", True))),
    }, None


def rules_with_stats():
    stats = {}
    for row in db.q("SELECT rule_id, kind, COUNT(*) AS n FROM activity WHERE status='ok' AND rule_id IS NOT NULL GROUP BY rule_id, kind"):
        stats.setdefault(row["rule_id"], {})[row["kind"]] = row["n"]
    items = []
    for row in db.q("SELECT * FROM rules ORDER BY id DESC"):
        rule = db.rule_row(row)
        rule["replies_sent"] = stats.get(rule["id"], {}).get("comment", 0)
        rule["dms_sent"] = stats.get(rule["id"], {}).get("dm", 0)
        items.append(rule)
    return items


@app.get("/rules")
def list_rules():
    return jsonify(items=rules_with_stats())


@app.post("/rules")
def create_rule():
    data, error = clean_rule(request.get_json(silent=True) or {})
    if error:
        return bad(error)
    data["created_at"] = int(time.time())
    columns = ", ".join(data)
    new_id = db.run(f"INSERT INTO rules ({columns}) VALUES ({', '.join('?' for _ in data)})", tuple(data.values()))
    return jsonify(id=new_id), 201


@app.put("/rules/<int:rule_id>")
def update_rule(rule_id):
    if not db.one("SELECT 1 FROM rules WHERE id = ?", (rule_id,)):
        return bad("Rule not found", 404)
    data, error = clean_rule(request.get_json(silent=True) or {})
    if error:
        return bad(error)
    assignments = ", ".join(f"{key} = ?" for key in data)
    db.run(f"UPDATE rules SET {assignments} WHERE id = ?", (*data.values(), rule_id))
    return jsonify(ok=True)


@app.patch("/rules/<int:rule_id>")
def toggle_rule(rule_id):
    enabled = bool((request.get_json(silent=True) or {}).get("enabled"))
    db.run("UPDATE rules SET enabled = ? WHERE id = ?", (int(enabled), rule_id))
    return jsonify(ok=True)


@app.delete("/rules/<int:rule_id>")
def delete_rule(rule_id):
    db.run("DELETE FROM rules WHERE id = ?", (rule_id,))
    return jsonify(ok=True)


# ---- scheduled reels -----------------------------------------------------------
@app.get("/posts")
def list_posts():
    return jsonify(items=db.q("SELECT id, original_name, caption, scheduled_at, status, result_url, error, created_at FROM posts ORDER BY scheduled_at DESC LIMIT 100"))


@app.post("/posts")
def create_post():
    video = request.files.get("video")
    if video is None or not video.filename:
        return bad("Choose a video file")
    extension = os.path.splitext(video.filename)[1].lower()
    if extension not in (".mp4", ".mov", ".m4v"):
        return bad("Reels must be .mp4 or .mov")
    caption = request.form.get("caption", "").strip()[:2200]
    raw = request.form.get("scheduled_at", "now")
    if raw in ("", "now"):
        when = int(time.time())
    else:
        try:
            when = int(datetime.fromisoformat(raw.replace("Z", "+00:00")).astimezone(timezone.utc).timestamp())
        except ValueError:
            return bad("Invalid date and time")
        if when < time.time() - 60:
            return bad("Choose a time in the future, or post now")
    path = os.path.join(db.DATA_DIR, "videos", f"{uuid.uuid4().hex}{extension}")
    video.save(path)
    new_id = db.run(
        "INSERT INTO posts (video_path, original_name, caption, scheduled_at, created_at) VALUES (?,?,?,?,?)",
        (path, video.filename[:120], caption, when, int(time.time())),
    )
    return jsonify(id=new_id), 201


@app.post("/posts/<int:post_id>/retry")
def retry_post(post_id):
    db.run("UPDATE posts SET status = 'scheduled', error = NULL, scheduled_at = ? WHERE id = ? AND status = 'failed'", (int(time.time()), post_id))
    return jsonify(ok=True)


@app.delete("/posts/<int:post_id>")
def delete_post(post_id):
    post = db.one("SELECT * FROM posts WHERE id = ?", (post_id,))
    if not post:
        return bad("Not found", 404)
    if post["status"] == "posting":
        return bad("This reel is being published right now")
    if post["status"] != "posted":
        try:
            os.remove(post["video_path"])
        except OSError:
            pass
    db.run("DELETE FROM posts WHERE id = ?", (post_id,))
    return jsonify(ok=True)


if __name__ == "__main__":
    from waitress import serve

    worker.start()
    threading_login = __import__("threading").Thread(target=worker.ig.login, daemon=True)
    threading_login.start()
    serve(app, host="0.0.0.0", port=int(os.environ.get("PORT", "8000")), threads=8)
