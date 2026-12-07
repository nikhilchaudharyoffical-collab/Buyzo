# ig-bot: Instagram automation (instagrapi)

Ye alag Python service hai. Admin panel ke **Instagram** tab se ye control hoti hai:
reels ki list (khud load), har reel ke liye alag comment reply aur DM, reel analyzer, reel upload + schedule, safety limits aur activity log.

> **Zaruri baat:** `instagrapi` Instagram ka unofficial tool hai (Instagram ke rules ke against). Account par challenge ya restriction aa sakta hai.
> Isliye: **ghar ke PC/phone/internet se chalao** (datacenter/Render se login par risk zyada), daily limits kam rakho (Safety & log tab), aur pehle ek naye/test account par try karo.

## Phone par chalana (Termux): poora setup

Phone ka IP ghar/mobile wala hota hai, isliye Instagram ke liye ye server se zyada safe hai.

**Pehle (PC par, ek baar):** zip ki files GitHub par push ho chuki honi chahiye (`ig-bot/` folder repo mein dikhe).

### Step 1: Render par token
Render > backend service > Environment mein ek variable add karo aur Save/redeploy karo:

| Name | Value |
|---|---|
| `IG_BOT_TOKEN` | ek lambi random string (jaise 40 akshar). Ye password jaisa hai, kisi ko mat batana |

`IG_BOT_URL` **nahi** daalna hai. Bot apna address khud backend ko bata deta hai.

### Step 2: Phone mein Termux
1. **F-Droid** se Termux install karo (Play Store wala purana hai, kaam nahi karta): https://f-droid.org/packages/com.termux/
2. Termux kholo aur ye chalao:
```bash
pkg update -y && pkg install -y git
termux-setup-storage
git clone https://github.com/nikhilchaudharyoffical-collab/Buyzo.git
cd Buyzo/ig-bot
bash termux/setup.sh
```
`setup.sh` sab install karta hai (python, ffmpeg, instagrapi, cloudflared). 5 se 25 minute lag sakte hain, ~1 GB jagah chahiye. Beech mein ruko mat.

### Step 3: Apni details bharo
```bash
nano .env
```
- `IG_USERNAME` aur `IG_PASSWORD` (quotes `' '` ke andar hi rakho)
- `IG_BOT_TOKEN`: **wahi string jo Render mein daali**
- `BACKEND_URL`: tumhara Render address, jaise `https://buydo.onrender.com`

Save: `Ctrl+O`, Enter, `Ctrl+X`. (Termux mein Ctrl ke liye keyboard ke upar ki extra key row ka CTRL dabao.)

### Step 4: Chalao (tmux mein, taaki Termux band karne par bhi chale)
```bash
tmux new -s igbot
bash termux/start.sh
```
Ye 3 kaam karta hai: bot chalata hai, free Cloudflare tunnel kholta hai, aur tunnel ka address Render ko bata deta hai. Aisa dikhna chahiye:
```
tunnel https://xxxx.trycloudflare.com -> backend replied 200
```
`200` aaya to link ho gaya. Ab `Ctrl+B` dabake chhodo, phir `D` dabao (tmux se bahar, bot chalta rahega).
Wapas dekhna ho: `tmux attach -t igbot`. Band karna ho: attach karke `Ctrl+C`.

### Step 5: Admin panel
Admin > **Instagram** tab kholo. 20 se 60 second mein **Connected as @username** dikhna chahiye aur reels aa jayengi.
Instagram code maange to panel mein code ka box aa jata hai, wahan daal do.

### Phone hamesha chalte rakhne ke liye (zaruri)
1. Termux ki notification mein **Acquire wakelock** dabao (ya `start.sh` ye khud karta hai).
2. Phone Settings > Apps > Termux > Battery > **Unrestricted / No restrictions** (Battery optimization band).
3. Android 12 ya upar: Developer options mein **Disable child process restrictions** ON karo (warna Android bot ko beech mein maar deta hai).
4. Phone ko charger par aur Wi-Fi par rakho. Data saver band rakho.
5. Restart ke baad apne aap chalu karna ho: F-Droid se **Termux:Boot** install karo, ek baar usse kholo, phir:
```bash
mkdir -p ~/.termux/boot
cp ~/Buyzo/ig-bot/termux/boot.sh ~/.termux/boot/ig-bot.sh
chmod +x ~/.termux/boot/ig-bot.sh
```

### Update karna (naya code aane par)
```bash
cd ~/Buyzo && git pull
```
phir `tmux attach -t igbot`, `Ctrl+C`, aur `bash ig-bot/termux/start.sh` dobara.

### Dikkat aaye to
| Problem | Kya karo |
|---|---|
| Panel mein "not connected" | `tmux attach -t igbot` mein dekho. `backend replied 401` = Render aur `.env` ka `IG_BOT_TOKEN` alag hai. `replied 404` = Render par naya code abhi deploy nahi hua |
| `waiting for the tunnel...` bahut der | internet check karo; `cat data/tunnel.log` |
| Login fail | `cat data/bot.log`; Instagram app mein "ye main tha" dabao, phir panel mein Reconnect |
| `pip install` fail | phone mein jagah/internet check karo, `bash termux/setup.sh` dobara chalao |
| Reel upload fail | `pkg install ffmpeg` ho chuka hai ya nahi dekho; video 9:16 mp4 rakho |

Tunnel free (trycloudflare) hai, uska address restart par badalta hai, par bot khud naya address Render ko bata deta hai.

---

## PC par chalana (alternative)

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

### PC ke liye: internet par available karna (free)

Render ko tumhare PC tak pahunchna hai. Cloudflare Tunnel free hai:

```bash
cloudflared tunnel --url http://localhost:8000
```

Ye ek `https://xxxx.trycloudflare.com` link dega. (Pakka link chahiye to Cloudflare mein named tunnel banao.)
PC band hoga to automation bhi band rahegi, to 24 ghante ke liye sasti VPS (ghar ke IP jaisi proxy ke saath) ya hamesha-on PC use karo.

### PC ke liye: Render mein 2 env variables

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
