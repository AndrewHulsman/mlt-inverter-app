#!/bin/bash
# Run once on the Pi with: sudo bash ~/victron-reader/install-recovery.sh
# Installs the Bluetooth recovery helper and lets the reader run only that helper.
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Please run this with sudo: sudo bash ~/victron-reader/install-recovery.sh"
  exit 1
fi

SRC="$(cd "$(dirname "$0")" && pwd)"
READER_DIR=/home/vikrum/victron-reader

install -o root -g root -m 755 "$SRC/victron-bt-recover" /usr/local/sbin/victron-bt-recover

cat > /etc/sudoers.d/victron-bt-recover << 'SUDO'
vikrum ALL=(root) NOPASSWD: /usr/local/sbin/victron-bt-recover reset, /usr/local/sbin/victron-bt-recover reboot
SUDO
chmod 440 /etc/sudoers.d/victron-bt-recover
if ! visudo -cf /etc/sudoers.d/victron-bt-recover; then
  rm -f /etc/sudoers.d/victron-bt-recover
  echo "The permission file was not valid, so it was removed. Nothing else was changed."
  exit 1
fi

if [ "$SRC/victron_reader.py" -ef "$READER_DIR/victron_reader.py" ]; then
  chown vikrum:vikrum "$READER_DIR/victron_reader.py"
  chmod 700 "$READER_DIR/victron_reader.py"
else
  install -o vikrum -g vikrum -m 700 "$SRC/victron_reader.py" "$READER_DIR/victron_reader.py"
fi

# Restart the reader so it loads the new version. run.sh starts it again.
pkill -f "$READER_DIR/victron_reader.py" || true
sleep 1
sudo -u vikrum bash -c "nohup $READER_DIR/run.sh >/dev/null 2>&1 &" || true

echo "Automatic Bluetooth recovery is installed."
echo "If Bluetooth is hung, the reader will reset it, and restart the Pi if needed."
