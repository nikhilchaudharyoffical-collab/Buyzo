#!/data/data/com.termux/files/usr/bin/bash
# Optional. Install the "Termux:Boot" app, then copy this file to ~/.termux/boot/ig-bot.sh
# so the bot starts by itself after the phone restarts.
termux-wake-lock
sleep 20
tmux new-session -d -s igbot "bash $HOME/Buyzo/ig-bot/termux/start.sh"
