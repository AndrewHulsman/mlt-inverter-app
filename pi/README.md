# Victron reader on the Raspberry Pi (VictronReader)

Runs as user `vikrum`, no sudo needed.

- `victron_reader.py`: listens for the SmartSolar charger's Bluetooth Instant Readout
  broadcasts (key in `~/victron-key.txt`), and posts the latest reading about once a
  minute to the Supabase Edge Function `solar-ingest`. Uses its own device secret in
  `~/victron-reader/device-token` (only the SHA-256 hash is stored in Supabase).
- If the charger is not heard for 3 minutes (for example at night), it posts `silent`.
- If the Pi 3 Bluetooth controller hangs (RX counter stops), it posts `error`.
  Fix: `sudo reboot` on the Pi.
- `run.sh`: keeps the reader running and restarts it if it exits. A lock stops duplicates.
- cron (user crontab):
  - `@reboot $HOME/victron-reader/run.sh`
  - `*/2 * * * * $HOME/victron-reader/run.sh` (starts it again if it is not running)
- Logs: `~/victron-reader/reader.log` (rotating) and `~/victron-reader/reader.out`.

Supabase:
- Tables `public.solar_readings` (history, one row per minute) and `public.solar_devices`
  (device secret hashes). RLS enabled, no anon/authenticated access.
- `solar-ingest` Edge Function: POST from the Pi with header `x-device-token`.
- `mlt-proxy?action=solar`: read-only, requires the app token (`x-app-token`), returns the
  latest row and the latest successful reading with their ages.
