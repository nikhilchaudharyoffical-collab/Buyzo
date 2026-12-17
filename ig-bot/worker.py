"""Background loop: publishes scheduled reels, then answers new comments according to the rules."""
import random
import re
import threading
import time

import db
from ig import SLOW_DOWN, Instagram
from instagrapi.exceptions import ChallengeRequired, LoginRequired

ig = Instagram()
_stop = threading.Event()
_last_poll = 0.0


def now():
    return int(time.time())


def is_paused():
    s = db.get_settings()
    return s.get("paused") == "1" or int(float(s.get("cooldown_until", "0"))) > now()


def in_active_hours():
    start, end = db.setting_int("active_from"), db.setting_int("active_to")
    if start == 0 and end >= 24:
        return True
    hour = ((now() + db.setting_int("tz_offset_minutes") * 60) % 86400) // 3600
    return start <= hour < end if start < end else (hour >= start or hour < end)


def cooldown(minutes, why):
    db.set_setting("cooldown_until", now() + minutes * 60)
    db.log("system", "info", f"Paused for {minutes} minutes: {why}")


def nap(seconds):
    """Sleep in small steps so Pause takes effect quickly."""
    end = time.time() + seconds
    while time.time() < end and not _stop.is_set():
        if db.get_settings().get("paused") == "1":
            return
        time.sleep(1)


def human_delay():
    low, high = db.setting_int("min_delay"), db.setting_int("max_delay")
    nap(random.uniform(low, max(low, high)))


def render(template, comment, link):
    name = (comment.user.full_name or comment.user.username or "").split(" ")[0] or comment.user.username
    return (
        template.replace("{username}", comment.user.username)
        .replace("{name}", name)
        .replace("{link}", link or "")
        .strip()
    )


def matches(rule, text):
    plain = re.sub(r"[^\w\s]", "", (text or "").lower()).strip()
    keywords = [re.sub(r"[^\w\s]", "", k.lower()).strip() for k in rule["keywords"] if k.strip()]
    if not keywords:
        return True
    if rule["match_mode"] == "exact":
        return plain in keywords
    return any(k in plain for k in keywords)


def handle_error(exc, context):
    if isinstance(exc, SLOW_DOWN):
        cooldown(60, f"Instagram asked to slow down ({type(exc).__name__})")
    elif isinstance(exc, ChallengeRequired):
        cooldown(30, "Instagram wants a security check. Log in on the phone, then press Reconnect.")
        ig.logged_in = False
    elif isinstance(exc, LoginRequired):
        ig.logged_in = False
        db.log("system", "failed", "Session expired, logging in again")
    else:
        db.log("system", "failed", f"{context}: {type(exc).__name__}: {exc}")


# ---- scheduled reels -----------------------------------------------------
def recover_stuck_posts():
    """A post still 'posting' at startup was cut off by a crash or restart. Don't retry it
    automatically: Instagram may already have published it."""
    message = "Bot stopped or restarted while posting this reel. Check Instagram first, then press Retry if it is not there."
    for post in db.q("SELECT id FROM posts WHERE status = 'posting'"):
        db.run("UPDATE posts SET status = 'failed', error = ? WHERE id = ?", (message, post["id"]))
        db.log("post", "failed", f"Post {post['id']}: {message}")


def publish_due_posts():
    for post in db.q("SELECT * FROM posts WHERE status = 'scheduled' AND scheduled_at <= ? ORDER BY scheduled_at LIMIT 1", (now(),)):
        db.run("UPDATE posts SET status = 'posting' WHERE id = ?", (post["id"],))
        try:
            url = ig.upload_reel(post["video_path"], post["caption"])
            db.run("UPDATE posts SET status = 'posted', result_url = ?, error = NULL WHERE id = ?", (url, post["id"]))
            db.log("post", "ok", f"Reel published: {url}")
        except Exception as exc:  # noqa: BLE001
            db.run("UPDATE posts SET status = 'failed', error = ? WHERE id = ?", (f"{type(exc).__name__}: {exc}"[:300], post["id"]))
            db.log("post", "failed", f"{type(exc).__name__}: {exc}")
            handle_error(exc, "Publishing reel")


# ---- comments ------------------------------------------------------------
def active_rules():
    return [db.rule_row(r) for r in db.q("SELECT * FROM rules WHERE enabled = 1")]


def reels_for(rules):
    """Reels to watch: the ones named by rules, plus the latest 10 when a rule covers every reel."""
    ids = {r["reel_pk"] for r in rules if r["reel_pk"] != "*"}
    if any(r["reel_pk"] == "*" for r in rules):
        ids |= {r["pk"] for r in ig.reels(amount=10)[:10]}
    return list(ids)


def reply_already_sent(comment_pk):
    return db.one("SELECT 1 FROM replied WHERE comment_pk = ?", (str(comment_pk),)) is not None


def process_comments():
    # Replies that already went out, so a retry after a failed DM doesn't reply twice.
    db.run("CREATE TABLE IF NOT EXISTS replied (comment_pk TEXT PRIMARY KEY, at INTEGER NOT NULL)")
    rules = active_rules()
    if not rules:
        return
    settings = db.get_settings()
    link = settings.get("store_link", "")
    reel_ids = reels_for(rules)
    for reel_pk in reel_ids:
        if is_paused() or _stop.is_set():
            return
        specific = [r for r in rules if r["reel_pk"] == reel_pk]
        generic = [r for r in rules if r["reel_pk"] == "*"]
        candidates = specific + generic
        if not candidates:
            continue
        try:
            comments = ig.comments(reel_pk, amount=60)
        except Exception as exc:  # noqa: BLE001
            handle_error(exc, f"Reading comments of {reel_pk}")
            return
        for comment in sorted(comments, key=lambda c: c.created_at_utc or 0):
            if is_paused() or _stop.is_set():
                return
            if str(comment.user.pk) == str(ig.user_id):
                continue
            if db.one("SELECT 1 FROM processed WHERE comment_pk = ?", (str(comment.pk),)):
                continue
            rule = next((r for r in candidates if matches(r, comment.text)), None)
            if rule is None:
                continue
            created = int(comment.created_at_utc.timestamp()) if comment.created_at_utc else 0
            if rule["only_new"] and created and created < rule["created_at"]:
                continue
            do_reply = rule["reply_enabled"] and rule["reply_templates"] and not reply_already_sent(comment.pk)
            do_dm = rule["dm_enabled"] and rule["dm_template"].strip()
            if not do_reply and not do_dm:
                continue
            if do_reply and db.count_today("comment") >= db.setting_int("daily_comment_limit"):
                continue
            if do_dm and db.count_today("dm") >= db.setting_int("daily_dm_limit"):
                continue
            username = comment.user.username
            step = "comment" if do_reply else "dm"
            try:
                if do_reply:
                    text = render(random.choice(rule["reply_templates"]), comment, link)
                    ig.reply(reel_pk, comment.pk, text)
                    db.run("INSERT OR IGNORE INTO replied (comment_pk, at) VALUES (?,?)", (str(comment.pk), now()))
                    db.log("comment", "ok", text, reel_pk, username, rule["id"])
                    human_delay()
                if do_dm:
                    step = "dm"
                    text = render(rule["dm_template"], comment, link)
                    ig.dm(comment.user.pk, text)
                    db.log("dm", "ok", text, reel_pk, username, rule["id"])
                    human_delay()
                db.run("INSERT OR IGNORE INTO processed (comment_pk, rule_id, at) VALUES (?,?,?)", (str(comment.pk), rule["id"], now()))
            except Exception as exc:  # noqa: BLE001
                db.log(step, "failed", f"{type(exc).__name__}: {exc}", reel_pk, username, rule["id"])
                handle_error(exc, "Replying")
                if not isinstance(exc, SLOW_DOWN + (ChallengeRequired, LoginRequired)):
                    db.run("INSERT OR IGNORE INTO processed (comment_pk, rule_id, at) VALUES (?,?,?)", (str(comment.pk), rule["id"], now()))
                else:
                    return


def tick():
    """One pass of the loop. Split out so it can be tested without waiting."""
    global _last_poll
    if is_paused() or not in_active_hours():
        return
    publish_due_posts()
    if time.time() - _last_poll >= db.setting_int("poll_minutes") * 60:
        _last_poll = time.time()
        process_comments()


def loop():
    while not _stop.is_set():
        try:
            tick()
        except Exception as exc:  # noqa: BLE001
            handle_error(exc, "Worker")
        _stop.wait(15)


def start():
    recover_stuck_posts()
    threading.Thread(target=loop, name="ig-worker", daemon=True).start()
