#!/data/data/com.termux/files/usr/bin/bash
# Starts the bot + a free Cloudflare tunnel and tells the backend where the bot is.
# Run it inside tmux so it keeps going when you close Termux:   tmux new -s igbot   then   bash termux/start.sh
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
export IMAGEIO_FFMPEG_EXE="$(command -v ffmpeg)"
export DATA_DIR="${DATA_DIR:-./data}"
PORT="${PORT:-8000}"
mkdir -p "$DATA_DIR"

if [ -z "$BACKEND_URL" ] || [ -z "$IG_BOT_TOKEN" ]; then
  echo "Set BACKEND_URL and IG_BOT_TOKEN in .env first (nano .env)"; exit 1
fi
command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock   # keeps the CPU awake while the screen is off

# Stop everything we started when this script ends
trap 'kill $(jobs -p) 2>/dev/null' EXIT

# 1) the bot (restarts itself if it ever crashes)
( while true; do python app.py >> "$DATA_DIR/bot.log" 2>&1; echo "bot stopped, restarting in 5s" >> "$DATA_DIR/bot.log"; sleep 5; done ) &

# 2) the tunnel (restarts itself; the address changes each time, which is why step 3 exists)
( while true; do : > "$DATA_DIR/tunnel.log"; cloudflared tunnel --no-autoupdate --url "http://localhost:$PORT" >> "$DATA_DIR/tunnel.log" 2>&1; sleep 5; done ) &

# 3) tell the backend the current tunnel address (every 2 minutes, so a Render restart or a new tunnel is picked up)
LAST=""
while true; do
  URL="$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' "$DATA_DIR/tunnel.log" 2>/dev/null | tail -1)"
  if [ -n "$URL" ]; then
    CODE="$(curl -s -o /dev/null -w '%{http_code}' -X POST "${BACKEND_URL%/}/api/instagram-bot/register" \
      -H "X-Bot-Token: $IG_BOT_TOKEN" -H 'Content-Type: application/json' -d "{\"url\":\"$URL\"}")"
    if [ "$URL" != "$LAST" ] || [ "$CODE" != "200" ]; then echo "$(date '+%H:%M:%S') tunnel $URL -> backend replied $CODE"; fi
    if [ "$CODE" = "200" ]; then LAST="$URL"; WAIT=120; else WAIT=10; fi
  else
    echo "$(date '+%H:%M:%S') waiting for the tunnel..."; WAIT=5
  fi
  sleep "$WAIT"
done
