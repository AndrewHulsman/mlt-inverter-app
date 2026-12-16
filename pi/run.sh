#!/bin/bash
# Keeps the Victron reader running (used by cron @reboot and a 2-minute check). No sudo needed.
DIR="$HOME/victron-reader"
mkdir -p "$DIR"
exec 9>"$DIR/reader.lock"
if ! flock -n 9; then
  exit 0   # already running
fi
echo $$ > "$DIR/reader.pid"
cd "$DIR"
while true; do
  "$HOME/victron-venv/bin/python" "$DIR/victron_reader.py" >> "$DIR/reader.out" 2>&1
  echo "$(date '+%F %T') reader exited with $?, restarting in 30 s" >> "$DIR/reader.out"
  sleep 30
done
