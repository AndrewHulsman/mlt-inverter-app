# Victron reader on the Raspberry Pi (VictronReader)

Runs as user `vikrum`. Normal reading needs no sudo. Recovering a hung
Bluetooth controller uses a small root helper, installed once.

- `victron_reader.py`: listens for the SmartSolar charger's Bluetooth Instant Readout
  broadcasts (key in `~/victron-key.txt`), and posts the latest reading about once a
  minute to the Supabase Edge Function `solar-ingest`. Uses its own device secret in
  `~/victron-reader/device-token` (only the SHA-256 hash is stored in Supabase).
- If the charger is not heard for 3 minutes (for example at night), it posts `silent`.
- If the Pi 3 Bluetooth controller hangs, it posts `error`.
  A quiet charger at night is not treated as a hang.
- If the controller is hung, the reader runs
  `sudo -n /usr/local/sbin/victron-bt-recover reset`.
  If a scan still cannot start, it runs
  `sudo -n /usr/local/sbin/victron-bt-recover reboot`.
  Automatic reboots are limited to once every 30 minutes.
- One-time install, on the Pi: `sudo bash ~/victron-reader/install-recovery.sh`
  This installs the helper and allows only those two helper actions without a password.
- `run.sh`: keeps the reader running and restarts it if it exits. A lock stops duplicates.
- cron (user crontab):
  - `@reboot $HOME/victron-reader/run.sh`
  - `*/2 * * * * $HOME/victron-reader/run.sh` (starts it again if it is not running)
- Logs: `~/victron-reader/reader.log` (rotating) and `~/victron-reader/reader.out`.
  Helper log: `/var/log/victron-bt-recover.log`.

Supabase:
- Tables `public.solar_readings` (history, one row per minute) and `public.solar_devices`
  (device secret hashes). RLS enabled, no anon/authenticated access.
- `solar-ingest` Edge Function: POST from the Pi with header `x-device-token`.
- `mlt-proxy?action=solar`: read-only, requires the app token (`x-app-token`), returns the
  latest row and the latest successful reading with their ages.
