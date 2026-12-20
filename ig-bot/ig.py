"""Everything that talks to Instagram (through instagrapi) lives here."""
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
from collections import Counter
from pathlib import Path

from instagrapi import Client
from instagrapi.exceptions import (
    ChallengeRequired,
    FeedbackRequired,
    LoginRequired,
    PleaseWaitFewMinutes,
    RateLimitError,
)

import db

DATA_DIR = os.environ.get("DATA_DIR", "./data")
SESSION_FILE = os.path.join(DATA_DIR, "session.json")
SLOW_DOWN = (PleaseWaitFewMinutes, RateLimitError, FeedbackRequired)

STOPWORDS = set("""the and for you this that with have are was but not your from they what how can all just
get got its it's out too very will would could should about when where which who why more some any
hai hain kya ka ki ke ko se me mein mai main aur bhi nahi nhi ye yeh wo woh to tha thi ho hu hun
""".split())
BUY_WORDS = ["price", "link", "buy", "order", "cost", "how much", "where", "ship", "delivery", "available", "details",
             "kitne", "kitna", "kaha", "kahan", "kaise", "daam", "rate", "chahiye", "chahie", "send", "dm"]


def ts(value):
    return int(value.timestamp()) if value else 0


def ffmpeg_exe():
    exe = os.environ.get("IMAGEIO_FFMPEG_EXE") or shutil.which("ffmpeg")
    if exe:
        return exe
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()  # ships its own ffmpeg binary
    except (ImportError, RuntimeError):
        raise RuntimeError("ffmpeg not found. Run: pip install imageio-ffmpeg") from None


def make_thumbnail(video_path, out_path):
    """Save one frame of the video as a JPEG, so instagrapi doesn't need MoviePy."""
    exe = ffmpeg_exe()
    error = ""
    for second in ("1", "0"):  # "0" is for videos shorter than a second
        result = subprocess.run(
            [exe, "-nostdin", "-y", "-ss", second, "-i", str(video_path),
             "-frames:v", "1", "-q:v", "2", str(out_path)],
            capture_output=True, text=True, errors="replace", timeout=120,
        )
        if result.returncode == 0 and os.path.exists(out_path) and os.path.getsize(out_path) > 0:
            return Path(out_path)
        error = result.stderr[-200:]
    raise RuntimeError(f"Could not create thumbnail with ffmpeg: {error}")


def media_kind(m):
    if getattr(m, "product_type", "") == "clips":
        return "reel"
    return {1: "photo", 8: "carousel", 2: "video"}.get(m.media_type, "post")


def media_thumbnail(m):
    if m.thumbnail_url:
        return str(m.thumbnail_url)
    for res in getattr(m, "resources", None) or []:  # carousels keep their pictures here
        if res.thumbnail_url:
            return str(res.thumbnail_url)
    return None


def media_dict(m):
    views = getattr(m, "play_count", None) or getattr(m, "view_count", None) or 0
    kind = media_kind(m)
    return {
        "pk": str(m.pk),
        "code": m.code,
        "kind": kind,
        "url": f"https://www.instagram.com/{'reel' if kind == 'reel' else 'p'}/{m.code}/",
        "caption": (m.caption_text or "")[:300],
        "thumbnail": media_thumbnail(m),
        "taken_at": ts(m.taken_at),
        "views": views or 0,
        "likes": m.like_count or 0,
        "comments": m.comment_count or 0,
    }


class Instagram:
    def __init__(self):
        self.cl = None
        self.lock = threading.RLock()
        self.username = os.environ.get("IG_USERNAME", "")
        self.user_id = None
        self.error = ""
        self.logged_in = False
        self.needs_code = False
        self._code = None
        self._code_event = threading.Event()
        self._reels = ([], 0)
        self._posts = ([], 0)

    # ---- login -------------------------------------------------------
    def _challenge_handler(self, username, choice):
        """Instagram sent a code by email/SMS. The admin panel posts it to /challenge."""
        self.needs_code = True
        self._code_event.clear()
        db.log("system", "info", "Instagram asked for a verification code. Enter it in the admin panel.")
        self._code_event.wait(timeout=300)
        self.needs_code = False
        return self._code or False

    def submit_code(self, code):
        self._code = str(code).strip()
        self._code_event.set()

    def login(self):
        with self.lock:
            username = os.environ.get("IG_USERNAME", "")
            password = os.environ.get("IG_PASSWORD", "")
            self.username = username
            if not username or not password:
                self.logged_in = False
                self.error = "Set IG_USERNAME and IG_PASSWORD in the bot's environment."
                return False
            cl = Client()
            cl.delay_range = [2, 6]
            cl.challenge_code_handler = self._challenge_handler
            proxy = os.environ.get("IG_PROXY", "")
            if proxy:
                cl.set_proxy(proxy)
            code = ""
            seed = os.environ.get("IG_2FA_SEED", "")
            if seed:
                try:
                    code = cl.totp_generate_code(seed)
                except Exception:  # noqa: BLE001
                    code = ""
            try:
                if os.path.exists(SESSION_FILE):
                    cl.load_settings(SESSION_FILE)
                cl.login(username, password, verification_code=code)
                try:
                    cl.get_timeline_feed()  # confirms the saved session still works
                except LoginRequired:
                    old = cl.get_settings()
                    cl.set_settings({})
                    cl.set_uuids(old.get("uuids", {}))
                    cl.login(username, password, verification_code=code)
                cl.dump_settings(SESSION_FILE)
                self.cl = cl
                self.user_id = cl.user_id
                self.logged_in = True
                self.error = ""
                db.log("system", "ok", f"Logged in as @{username}")
                return True
            except Exception as exc:  # noqa: BLE001
                self.logged_in = False
                self.error = f"{type(exc).__name__}: {exc}"[:300]
                db.log("system", "failed", f"Login failed: {self.error}")
                return False

    def client(self):
        if not self.logged_in or self.cl is None:
            if not self.login():
                raise RuntimeError(self.error or "Not logged in")
        return self.cl

    # ---- reading -----------------------------------------------------
    def reels(self, force=False, amount=30):
        items, at = self._reels
        if items and not force and time.time() - at < 180:
            return items
        cl = self.client()
        medias = cl.user_clips(self.user_id, amount=amount)
        items = [media_dict(m) for m in medias]
        self._reels = (items, time.time())
        return items

    def posts(self, force=False, amount=40):
        """Photos, carousels and normal videos. Reels are excluded, they have their own list."""
        items, at = self._posts
        if items and not force and time.time() - at < 180:
            return items
        cl = self.client()
        medias = cl.user_medias(self.user_id, amount=amount)
        items = [media_dict(m) for m in medias if media_kind(m) != "reel"]
        self._posts = (items, time.time())
        return items

    def comments(self, media_pk, amount=60):
        cl = self.client()
        return cl.media_comments(str(media_pk), amount=amount)

    def analysis(self, media_pk):
        cl = self.client()
        media = media_dict(cl.media_info(str(media_pk)))
        comments = cl.media_comments(str(media_pk), amount=150)
        tz = db.setting_int("tz_offset_minutes") * 60
        words = Counter()
        hours = Counter()
        authors = Counter()
        questions = 0
        intent = 0
        for c in comments:
            text = (c.text or "").lower()
            authors[c.user.username] += 1
            if "?" in text:
                questions += 1
            if any(word in text for word in BUY_WORDS):
                intent += 1
            for word in re.findall(r"[a-zA-Zऀ-ॿ]{3,}", text):
                if word not in STOPWORDS:
                    words[word] += 1
            if c.created_at_utc:
                hours[int(((ts(c.created_at_utc) + tz) % 86400) // 3600)] += 1
        views, likes, count = media["views"], media["likes"], media["comments"]
        rate = round((likes + count) / views * 100, 2) if views else None
        top = sorted(comments, key=lambda c: c.like_count or 0, reverse=True)[:6]
        hints = []
        if rate is None and media["kind"] in ("photo", "carousel"):
            hints.append("Instagram does not give view counts for photo posts. Judge this one by likes and comments.")
        elif rate is None:
            hints.append("Views are not available for this reel yet.")
        elif rate >= 5:
            hints.append("Engagement is excellent. Boost this reel or reuse its style.")
        elif rate >= 2:
            hints.append("Engagement is healthy.")
        else:
            hints.append("Engagement is low. Try a stronger first 2 seconds and a clear call to action.")
        if comments and intent / max(1, len(comments)) >= 0.3:
            hints.append("Many commenters ask about price or where to buy. Turn on an auto-reply and DM with your store link.")
        if views and count / views < 0.002:
            hints.append("Few comments. Ask a question or use a 'comment WATCH for the link' call to action.")
        sent = db.one(
            "SELECT SUM(kind='comment') AS replies, SUM(kind='dm') AS dms FROM activity WHERE reel_pk = ? AND status = 'ok'",
            (str(media_pk),),
        ) or {}
        return {
            "reel": media,
            "engagement_rate": rate,
            "comment_rate": round(count / views * 100, 3) if views else None,
            "like_rate": round(likes / views * 100, 2) if views else None,
            "sampled_comments": len(comments),
            "questions": questions,
            "buying_intent": intent,
            "unique_commenters": len(authors),
            "repeat_commenters": sum(1 for n in authors.values() if n > 1),
            "top_words": [{"word": w, "count": n} for w, n in words.most_common(12)],
            "comments_by_hour": [hours.get(h, 0) for h in range(24)],
            "top_comments": [
                {"username": c.user.username, "text": (c.text or "")[:240], "likes": c.like_count or 0} for c in top
            ],
            "automation": {"replies_sent": sent.get("replies") or 0, "dms_sent": sent.get("dms") or 0},
            "hints": hints,
        }

    # ---- acting ------------------------------------------------------
    def reply(self, media_pk, comment_pk, text):
        return self.client().media_comment(str(media_pk), text, replied_to_comment_id=int(comment_pk))

    def dm(self, user_pk, text):
        return self.client().direct_send(text, user_ids=[int(user_pk)])

    def upload_reel(self, path, caption):
        size_mb = os.path.getsize(path) / (1024 * 1024)
        db.log("post", "info", f"Step 1/2: creating thumbnail ({size_mb:.1f} MB video)")
        with tempfile.TemporaryDirectory() as tmp:
            thumbnail = make_thumbnail(path, os.path.join(tmp, "thumbnail.jpg"))
            db.log("post", "info", "Step 2/2: uploading to Instagram, this can take a few minutes")
            media = self.client().clip_upload(Path(path), caption, thumbnail=thumbnail)
        self._reels = ([], 0)
        return f"https://www.instagram.com/reel/{media.code}/"
