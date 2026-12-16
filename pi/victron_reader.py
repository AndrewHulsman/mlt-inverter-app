#!/home/vikrum/victron-venv/bin/python
"""Victron SmartSolar Bluetooth reader for the Raspberry Pi.

Listens continuously for the charger's encrypted Instant Readout broadcasts,
decrypts them with the key in ~/victron-key.txt, and posts the latest reading
to the Supabase Edge Function solar-ingest about once a minute.

If the charger is not heard for SILENT_AFTER seconds (e.g. at night when the
charger sleeps), a 'silent' row is posted instead. If Bluetooth fails, an
'error' row is posted. Nothing secret is written to the log.
"""
import asyncio
import json
import logging
import logging.handlers
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

from victron_ble.devices import DeviceData
from victron_ble.scanner import BaseScanner

HOME = os.path.expanduser("~")
BASE = os.path.join(HOME, "victron-reader")
KEY_FILE = os.path.join(HOME, "victron-key.txt")
TOKEN_FILE = os.path.join(BASE, "device-token")
LOG_FILE = os.path.join(BASE, "reader.log")
ENDPOINT = "https://hmezjfyfhqjqdrzgrfih.supabase.co/functions/v1/solar-ingest"
DEVICE_ID = "victron-pi"
CHARGER = "df:b6:89:48:92:7c"
POST_EVERY = 60        # seconds between posts
SILENT_AFTER = 180     # no broadcast for this long -> report 'silent'
SCAN_RESTART_EVERY = 6 * 3600  # restart the BLE scan periodically

os.makedirs(BASE, exist_ok=True)
log = logging.getLogger("victron-reader")
log.setLevel(logging.INFO)
_h = logging.handlers.RotatingFileHandler(LOG_FILE, maxBytes=1_000_000, backupCount=3)
_h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
log.addHandler(_h)
if sys.stdout.isatty():
    log.addHandler(logging.StreamHandler())


def read_secret(path):
    with open(path) as f:
        return "".join(f.read().split())


def enum_name(v):
    if v is None:
        return None
    return getattr(v, "name", str(v)).lower()


def payload_to_dict(parsed: DeviceData) -> dict:
    import inspect
    from enum import Enum
    out = {}
    for name, method in inspect.getmembers(parsed, predicate=inspect.ismethod):
        if name.startswith("get_"):
            v = method()
            if isinstance(v, Enum):
                v = v.name.lower()
            out[name[4:]] = v
    return out


class Reader(BaseScanner):
    def __init__(self, key):
        super().__init__()
        self.key = key
        self.device = None
        self.latest = None
        self.latest_at = 0.0
        self.latest_rssi = None
        self.count = 0
        self.decrypt_errors = 0

    def callback(self, ble_device, raw_data, advertisement):
        if ble_device.address.lower() != CHARGER:
            return
        try:
            if self.device is None:
                from victron_ble.devices import detect_device_type
                self.device = detect_device_type(raw_data)(self.key)
            parsed = self.device.parse(raw_data)
        except Exception as e:  # wrong key or corrupt packet
            self.decrypt_errors += 1
            if self.decrypt_errors in (1, 10) or self.decrypt_errors % 100 == 0:
                log.warning("could not decode charger broadcast (%s): %s", self.decrypt_errors, type(e).__name__)
            return
        self.latest = payload_to_dict(parsed)
        self.latest_at = time.monotonic()
        self.latest_rssi = advertisement.rssi
        self.count += 1


def hci_rx_events():
    """RX event counter of hci0 from hciconfig, or None if unavailable."""
    try:
        import re
        import subprocess
        out = subprocess.run(["hciconfig", "hci0"], capture_output=True, text=True, timeout=10).stdout
        m = re.search(r"RX bytes:\d+.*?events:(\d+)", out)
        return int(m.group(1)) if m else None
    except Exception:
        return None


def boot_time():
    try:
        with open("/proc/uptime") as f:
            return time.time() - float(f.read().split()[0])
    except Exception:
        return 0.0


def post(body: dict, token: str) -> str:
    data = json.dumps(body).encode()
    req = urllib.request.Request(ENDPOINT, data=data, method="POST", headers={
        "Content-Type": "application/json",
        "x-device-token": token,
        "x-device-id": DEVICE_ID,
    })
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return f"HTTP {r.status}"
    except urllib.error.HTTPError as e:
        return f"HTTP {e.code}"
    except Exception as e:
        return f"network error {type(e).__name__}"


def now_iso():
    return datetime.now(timezone.utc).isoformat()


async def main():
    key = read_secret(KEY_FILE)
    token = read_secret(TOKEN_FILE)
    log.info("reader starting")
    backoff = 30
    stuck_since = None  # wall time when the adapter's RX counter last changed
    stuck_rx = None
    while True:
        reader = Reader(key)
        try:
            await reader.start()
            log.info("bluetooth scan started")
            backoff = 30
        except Exception as e:
            msg = f"bluetooth scan failed: {type(e).__name__}: {e}"[:200]
            log.error(msg)
            res = await asyncio.to_thread(post, {"status": "error", "sampled_at": now_iso(), "note": msg}, token)
            log.info("posted error -> %s", res)
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, 600)
            continue

        started = time.monotonic()
        rx0 = hci_rx_events()
        if rx0 is None or stuck_rx is None or rx0 != stuck_rx or stuck_since is None:
            stuck_rx = rx0
            stuck_since = time.time()
        scan_started_wall = time.time()
        try:
            # give the first scan a moment to collect broadcasts
            await asyncio.sleep(20)
            while True:
                age = time.monotonic() - reader.latest_at if reader.latest else None
                rx_now = hci_rx_events()
                if rx_now is None or stuck_rx is None or rx_now != stuck_rx:
                    stuck_rx = rx_now
                    stuck_since = time.time()
                adapter_stuck = rx_now is not None and time.time() - stuck_since > 300
                if reader.latest and age <= SILENT_AFTER:
                    p = reader.latest
                    body = {
                        "status": "ok",
                        "sampled_at": datetime.fromtimestamp(time.time() - age, timezone.utc).isoformat(),
                        "solar_power_w": p.get("solar_power"),
                        "yield_today_wh": p.get("yield_today"),
                        "battery_voltage": p.get("battery_voltage"),
                        "battery_charging_current": p.get("battery_charging_current"),
                        "charge_state": p.get("charge_state"),
                        "charger_error": p.get("charger_error"),
                        "rssi": reader.latest_rssi,
                    }
                elif adapter_stuck:
                    body = {"status": "error", "sampled_at": now_iso(),
                            "note": "Bluetooth adapter stopped receiving; restarting the Pi (sudo reboot) should fix it"}
                else:
                    note = "no broadcast from charger" if not reader.latest else f"last broadcast {int(age)} s ago"
                    if reader.decrypt_errors and not reader.latest:
                        note = "charger heard but broadcasts could not be decoded"
                    body = {"status": "silent", "sampled_at": now_iso(), "note": note}
                    if reader.latest:
                        # keep today's yield for context, but mark as silent
                        body["yield_today_wh"] = reader.latest.get("yield_today")
                res = await asyncio.to_thread(post, body, token)
                if body["status"] == "ok":
                    log.info("posted ok: solar %s W, yield %s Wh, batt %s V %s A, %s, err %s, rssi %s -> %s",
                             body["solar_power_w"], body["yield_today_wh"], body["battery_voltage"],
                             body["battery_charging_current"], body["charge_state"], body["charger_error"],
                             body["rssi"], res)
                else:
                    log.info("posted %s (%s) -> %s", body["status"], body.get("note"), res)

                await asyncio.sleep(POST_EVERY)

                # Watchdog: the Pi 3 Bluetooth controller can hang (kernel logs
                # "hci0: command ... tx timeout"). Then it stops receiving anything,
                # and hciconfig's RX event counter stops increasing.
                if adapter_stuck:
                    note = "Bluetooth adapter stopped receiving; restarting the Pi (sudo reboot) should fix it"
                    log.error("%s; restarting scan", note)
                    # try restarting the scan; harmless if it does not help
                    break
                if time.monotonic() - started > SCAN_RESTART_EVERY:
                    log.info("periodic scan restart")
                    break
        finally:
            try:
                await asyncio.wait_for(reader.stop(), timeout=15)
            except Exception as e:
                log.warning("stopping scan failed: %s", type(e).__name__)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        log.info("reader stopped")
