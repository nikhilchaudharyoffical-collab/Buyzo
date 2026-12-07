#!/data/data/com.termux/files/usr/bin/bash
# One-time setup for Termux. Run from the ig-bot folder:  bash termux/setup.sh
set -e
cd "$(dirname "$0")/.."

echo "==> Installing packages"
pkg update -y
pkg upgrade -y
pkg install -y python python-pillow python-numpy ffmpeg tmux curl wget git

echo "==> Installing Python libraries (this can take a few minutes)"
python -m pip install -U pip setuptools wheel
EXTRA="--extra-index-url https://termux-user-repository.github.io/pypi/"
if ! pip install $EXTRA -r requirements.txt; then
  echo "==> Prebuilt packages not found, building with Rust (slow, 10 to 25 minutes, needs ~1 GB free space)"
  pkg install -y rust binutils clang make libffi openssl
  export ANDROID_API_LEVEL="$(getprop ro.build.version.sdk)"
  pip install $EXTRA -r requirements.txt
fi

echo "==> Installing cloudflared (free tunnel)"
if ! command -v cloudflared >/dev/null 2>&1; then
  wget -q https://github.com/igrek51/cloudflared-termux/releases/download/2025.2.0/cloudflared -O "$PREFIX/bin/cloudflared" \
    && chmod +x "$PREFIX/bin/cloudflared" \
    || { echo "Download failed. Try: pkg install cloudflared"; exit 1; }
fi

[ -f .env ] || cp .env.example .env
mkdir -p data
echo
echo "Done. Next: edit .env  (nano .env)  then run:  bash termux/start.sh"
