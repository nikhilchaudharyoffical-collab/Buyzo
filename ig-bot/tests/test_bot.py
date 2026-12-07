"""Runs the whole bot against a fake Instagram (no network, no account). Run: python tests/test_bot.py"""
import io
import os
import sys
import tempfile
import time
import types
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ.update(DATA_DIR=tempfile.mkdtemp(), IG_BOT_TOKEN="secret", IG_USERNAME="shop", IG_PASSWORD="pw")

# ---- fake instagrapi ----------------------------------------------------------
exc = types.ModuleType("instagrapi.exceptions")
for name in ("ChallengeRequired", "FeedbackRequired", "LoginRequired", "PleaseWaitFewMinutes", "RateLimitError"):
    setattr(exc, name, type(name, (Exception,), {}))
pkg = types.ModuleType("instagrapi")
NOW = datetime.now(timezone.utc)
SENT = {"replies": [], "dms": [], "uploads": []}


class U:
    def __init__(self, pk, username, full_name=""):
        self.pk, self.username, self.full_name = pk, username, full_name


class C:
    def __init__(self, pk, user, text, age_min=1, likes=0):
        self.pk, self.user, self.text, self.like_count = pk, user, text, likes
        self.created_at_utc = NOW - timedelta(minutes=age_min)


class M:
    def __init__(self, pk, code, views=1000, likes=80, comments=12):
        self.pk, self.code, self.caption_text, self.thumbnail_url = pk, code, "Cool watch", "http://x/t.jpg"
        self.taken_at, self.play_count, self.view_count, self.like_count, self.comment_count = NOW, views, views, likes, comments


COMMENTS = {
    "111": [C(1, U(5, "ravi", "Ravi Kumar"), "Price?", 5), C(2, U(6, "mina"), "nice video", 4), C(3, U(7, "old"), "price please", 99999),
            C(4, U(8, "tom"), "LINK pls?", 3, likes=9), C(5, U(99, "shop"), "price is $39", 2)],
    "222": [C(10, U(9, "zed"), "How much? where to buy", 2)],
}


class Client:
    delay_range = None
    challenge_code_handler = None
    user_id = 99

    def set_proxy(self, p): pass
    def totp_generate_code(self, s): return "123456"
    def load_settings(self, p): pass
    def login(self, u, p, verification_code=""): return True
    def get_timeline_feed(self): return {}
    def dump_settings(self, p): open(p, "w").write("{}")
    def user_clips(self, uid, amount=30): return [M("111", "AAA"), M("222", "BBB")]
    def media_info(self, pk): return M(pk, "AAA")
    def media_comments(self, pk, amount=0): return COMMENTS.get(str(pk), [])
    def media_comment(self, pk, text, replied_to_comment_id=None): SENT["replies"].append((pk, text, replied_to_comment_id))
    def direct_send(self, text, user_ids=None): SENT["dms"].append((user_ids, text))
    def clip_upload(self, path, caption): SENT["uploads"].append((str(path), caption)); return M("333", "NEW")


pkg.Client, pkg.exceptions = Client, exc
sys.modules["instagrapi"], sys.modules["instagrapi.exceptions"] = pkg, exc

import app as botapp  # noqa: E402
import db  # noqa: E402
import worker  # noqa: E402

c = botapp.app.test_client()
H = {"X-Bot-Token": "secret"}
ok = lambda cond, msg: print(("PASS " if cond else "FAIL ") + msg) or (cond or sys.exit(1))

ok(c.get("/rules").status_code == 401, "no token -> 401")
ok(c.get("/rules", headers={"X-Bot-Token": "nope"}).status_code == 401, "wrong token -> 401")
ok(c.get("/health").status_code == 200, "health is open")
db.set_setting("min_delay", 5); db.set_setting("max_delay", 5)
worker.human_delay = lambda: None
ok(c.post("/login", headers=H).get_json()["connected"], "login works")
ok(c.get("/status", headers=H).get_json()["connected"], "status connected")

reels = c.get("/reels", headers=H).get_json()["items"]
ok([r["pk"] for r in reels] == ["111", "222"] and reels[0]["views"] == 1000, "reels listed automatically (no URL needed)")

ok(c.post("/rules", headers=H, json={"name": "x", "reel_pk": "abc"}).status_code == 400, "bad reel id rejected")
ok(c.post("/rules", headers=H, json={"name": "x", "reel_pk": "111", "reply_enabled": True, "reply_templates": []}).status_code == 400, "reply without text rejected")
r1 = c.post("/rules", headers=H, json={"name": "Watch price", "reel_pk": "111", "keywords": ["price", "link"], "reply_templates": ["Hi @{username}, check DM!", "Sent you a DM {name}"],
                                        "dm_enabled": True, "dm_template": "Hi {name}! Buy here: {link}", "only_new": True}).get_json()["id"]
r2 = c.post("/rules", headers=H, json={"name": "Everything else", "reel_pk": "*", "keywords": ["how much"], "match_mode": "contains", "reply_templates": ["Check DM {username}"],
                                        "reply_enabled": True}).get_json()["id"]
c.put("/settings", headers=H, json={"store_link": "https://buydo.store"})
db.run("UPDATE rules SET created_at = ? WHERE id IN (?,?)", (int(time.time()) - 3600, r1, r2))  # rules are an hour old

worker._last_poll = 0
worker.tick()
replies = {t[2]: t[1] for t in SENT["replies"]}
ok(set(replies) == {1, 4, 10}, f"replied to price/link/how-much comments only (got {sorted(replies)})")
ok(all("{" not in t for t in replies.values()), "templates rendered")
ok(len(SENT["dms"]) == 2 and any("https://buydo.store" in d[1] and "Ravi" in d[1] for d in SENT["dms"]), "DMs sent with name + link")
ok(3 not in replies, "old comment (before rule) ignored")
ok(5 not in replies, "own comment ignored")
worker._last_poll = 0
worker.tick()
ok(len(SENT["replies"]) == 3, "no duplicate replies on next poll")

# limits
db.set_setting("daily_comment_limit", 3)
COMMENTS["222"].append(C(11, U(12, "new"), "how much??", 1))
worker._last_poll = 0
worker.tick()
ok(len(SENT["replies"]) == 3, "daily comment limit respected")
db.set_setting("daily_comment_limit", 60)

# pause
c.post("/pause", headers=H, json={"paused": True})
worker._last_poll = 0
worker.tick()
ok(len(SENT["replies"]) == 3, "paused -> nothing sent")
c.post("/pause", headers=H, json={"paused": False})
worker._last_poll = 0
worker.tick()
ok(len(SENT["replies"]) == 4, "resume -> pending comment answered")

# slow-down error => cooldown
COMMENTS["222"].append(C(12, U(13, "boom"), "how much", 1))
def boom(*a, **k): raise exc.PleaseWaitFewMinutes("slow")
worker.ig.reply = boom
worker._last_poll = 0
worker.tick()
ok(worker.is_paused(), "Instagram slow-down -> automatic cooldown")
st = c.get("/status", headers=H).get_json()
ok(st["cooldown_seconds"] > 3000, "cooldown shown in status")

# analysis
a = c.get("/reels/111/analysis", headers=H).get_json()
ok(a["engagement_rate"] == 9.2 and a["buying_intent"] >= 3 and a["top_comments"][0]["username"] == "tom", f"analysis ok ({a['engagement_rate']}%, intent {a['buying_intent']})")

# scheduler
ok(c.post("/posts", headers=H, data={"video": (io.BytesIO(b"x"), "a.txt")}, content_type="multipart/form-data").status_code == 400, "non-video rejected")
past = c.post("/posts", headers=H, data={"video": (io.BytesIO(b"v"), "a.mp4"), "scheduled_at": "2000-01-01T00:00:00Z"}, content_type="multipart/form-data")
ok(past.status_code == 400, "past schedule rejected")
when = (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()
p1 = c.post("/posts", headers=H, data={"video": (io.BytesIO(b"v"), "a.mp4"), "caption": "Hello #watch", "scheduled_at": when}, content_type="multipart/form-data").get_json()["id"]
p2 = c.post("/posts", headers=H, data={"video": (io.BytesIO(b"v"), "b.mp4"), "caption": "Now!", "scheduled_at": "now"}, content_type="multipart/form-data").get_json()["id"]
db.set_setting("cooldown_until", 0); worker._last_poll = time.time()
worker.tick()
posts = {p["id"]: p for p in c.get("/posts", headers=H).get_json()["items"]}
ok(posts[p2]["status"] == "posted" and posts[p2]["result_url"].endswith("/reel/NEW/"), "post-now published")
ok(posts[p1]["status"] == "scheduled" and len(SENT["uploads"]) == 1, "future reel waits for its time")
ok(c.delete(f"/posts/{p1}", headers=H).status_code == 200, "scheduled reel can be cancelled")

# rules list stats
rules = c.get("/rules", headers=H).get_json()["items"]
ok(rules[-1]["replies_sent"] == 2 and rules[-1]["dms_sent"] == 2, f"rule stats counted ({rules[-1]['replies_sent']} replies)")
print("\nALL BOT TESTS PASSED")
