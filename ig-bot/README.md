# ig-bot: Instagram automation (instagrapi)

Ye alag Python service hai. Admin panel ke **Instagram** tab se ye control hoti hai:
reels ki list (khud load), har reel ke liye alag comment reply aur DM, reel analyzer, reel upload + schedule, safety limits aur activity log.

> **Zaruri baat:** `instagrapi` Instagram ka unofficial tool hai (Instagram ke rules ke against). Account par challenge ya restriction aa sakta hai.
> Isliye: **ghar ke PC/internet se chalao** (datacenter/Render se login par risk zyada), daily limits kam rakho (Safety & log tab), aur pehle ek naye/test account par try karo.

## 1. PC par chalana (sabse safe)

```bash
cd ig-bot
python -m venv .venv
.venv\Scripts\activate          # Mac/Linux: source .venv/bin/activate
pip install -r requirements.txt
copy .env.example .env          # Mac/Linux: cp .env.example .env   (phir .env mein username, password, token bharo)
```

`ffmpeg` install hona chahiye (reels upload ke liye): https://ffmpeg.org/download.html

`.env` ki values env variables ke roop mein set karke chalao:

```bash
# Windows (CMD)
for /f "usebackq tokens=*" %i in (".env") do set %i
python app.py
```

Bot `http://localhost:8000` par chalega. `IG_BOT_TOKEN` mein ek lambi random string rakho (ye password jaisa hai).

## 2. Internet par available karna (free)

Render ko tumhare PC tak pahunchna hai. Cloudflare Tunnel free hai:

```bash
cloudflared tunnel --url http://localhost:8000
```

Ye ek `https://xxxx.trycloudflare.com` link dega. (Pakka link chahiye to Cloudflare mein named tunnel banao.)
PC band hoga to automation bhi band rahegi, to 24 ghante ke liye sasti VPS (ghar ke IP jaisi proxy ke saath) ya hamesha-on PC use karo.

## 3. Render (backend) mein 2 env variables

| Name | Value |
|---|---|
| `IG_BOT_URL` | tunnel/server ka link, jaise `https://xxxx.trycloudflare.com` |
| `IG_BOT_TOKEN` | wahi string jo bot ke `.env` mein hai |

Save karke Render redeploy karo. Admin panel > **Instagram** mein "Connected as @username" dikhna chahiye.

## Login mein dikkat

- Instagram email/SMS code bheje to admin panel mein code daalne ka box khud aa jata hai.
- 2FA hai to `.env` mein `IG_2FA_SEED` (authenticator ka secret key) daalo, bot khud code banayega.
- `ChallengeRequired` aaye to Instagram app mein "Ye main hi tha" dabao, phir panel mein **Reconnect**.

## Bot khud kya karta hai

- Har `poll_minutes` (default 4 min) mein reels ke naye comments check karta hai.
- Rule ke keyword match hone par reply aur/ya DM bhejta hai, random wait ke saath (default 25 se 90 second).
- Roz ki limit (default 60 reply, 40 DM) paar nahi karta. Purane comments par reply nahi karta ("Only answer new comments").
- Instagram "slow down" kahe to 1 ghante ke liye khud ruk jata hai.
- Scheduled reels time aane par upload karta hai.

## Test (bina Instagram ke)

```bash
python tests/test_bot.py
```

Data (`DATA_DIR`) mein `bot.sqlite3`, `session.json` (login session, kisi ko mat dikhana) aur videos rehte hain.
