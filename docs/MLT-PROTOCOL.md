# MLT / APEX inverter portal – protocol notes (reverse-engineered, read-only)

Portal: https://www.mltinverters.com/mlt_portal/ (login page version V220603, client lib `DNET_client` V20140122).
The web pages are only a static shell (Apache). **All data comes over two WebSockets** to `wss://mlt.gotdns.org`
(real IP at time of testing 102.219.159.106, valid Sectigo TLS cert for mlt.gotdns.org). There are no REST/JSON endpoints.

| Socket | URL | Purpose |
|---|---|---|
| user | `wss://mlt.gotdns.org:50001/` (`settings.base_port`+1) | login, client + device list |
| device | `wss://mlt.gotdns.org:50111/` (`base_port`+111) | per-device parameters, live values, history |

Source files: `settings/settings.js`, `client/DNET_client.js`, `client/DNET_user_client.js`, `client/DNET_device_client.js`,
`user/index.htm` (login), `device/index_web.js`, `device/connection.js`, `device/custom/powerstar10h/dashboard.js`.

## 1. Authentication
* No cookies, no token, no HTTP session. Credentials are sent **inside the WebSocket messages**, on *each* socket.
* Password "hash" (user/index.htm `hash_password`): `MD5( lowercase(username) + password )`, hex, **UPPERCASE**.
  This is unsalted MD5 and is *the* credential: whoever has the hash can log in (pass-the-hash). Treat it like the password.
* The browser keeps `{username, hash}` in `localStorage["<user>|client_data"]` and `sessionStorage[<bind key>]`
  (the `?bind=<key_code>` URL param is just the key for that sessionStorage entry — it's not a server token).
  Device pages re-authenticate on their own socket with the same username+hash.
* Login: send `{request login~<user>~<HASH>}`
  * success: `{WELCOME~<portal url>~<client_manager_access>~<parameter_access>~<key_code>~}` (ours: `1`, `0`, random 6 digit)
  * failure: anything else (the page just shows "Login Failed").
* Device socket: `{device secure connect~<UIN>~<user>~<HASH>}` → `{CONNECT~<UIN>~CONNECTED~999999~0~}`.
* Origin header is **not checked** (tested: no Origin, https://example.com, http://localhost:9000 all accepted).

## 2. Framing
Text messages. Every message is `{ field ~ field ~ ... }` with `~` as separator. One reply packet per request, in order.
Table replies: first the header packet `{<rows>~<cols>~}`, then for each page send
`{get transfer table rows~<startRow>~2000~}` → `{<n>~<c1~c2~..~><c1~...>...}` (each row in `<...>`, each cell followed by `~`; trailing empty cell).
If `rows`=0 no row request is needed. 2000 rows/page max. For a **parameter or device table, the header row is the LAST row**.

## 3. Requests used by the read-only UI (all verified)
| Socket | Request | Reply |
|---|---|---|
| user | `{request_visible_devices}` (+ rows) | table, header last. Cols: UIN, UIC, name, status, description, settings, instance, type, project, RMC_access, location, logged_parameters, startup_state, groups, device_port, device_IP, latest_connection, version, modem_number, email_list, sms_list, credits, web_port, first_connection, created |
| user | `{request_visible_clients}` | client table (not needed) |
| user | `{send_last_client_table_update}` / `{send_last_devices_table_update}` | change stamps for caching (not needed) |
| device | `{request secure parameter info}` (+ rows, 825 rows × 12 cols, ~90 KB) | parameter dictionary: `ID, tag, description, units, group, type, Display_Type, Display_Option_Tags, Display_Option_Values, write_access_level, read_access_level, logging_base_priority`. For almost all params ID == tag; the 4 "report" params have numeric IDs (200001–200004). `Display_Option_Tags/Values` = enum labels (`|`-separated) for coded values |
| device | `{request log info}` | `{firstDataDate~lastDataDate~firstEventDate~lastEventDate~}` → `2023-02-02~2026-12-07~...` |
| device | `{get parameters~<N>~<id1>~<id2>…~}` (live) | `{N~tag~value~hh:mm:ss~tag~value~hh:mm:ss…}` — 3 fields per param (tag, value, server-side timestamp of the last device read) |
| device | `{chart data logs~<YYYY-MM-DD 00:00:00>~<YYYY-MM-DD 00:00:00>~<N>~<id1>~…~}` (+ rows) | table, one row per log sample: `[timestamp, v1…vN]`, no header row |
| device | `{device connection status}` | connection status of device (not used here) |
| device | `{request latest event logs~<limit>~}`, `{request event logs~<from>~<to>~}` | event table (not exercised) |
| device | `{request xml settings}` | big XML of device settings (not exercised) |

**DO NOT SEND (write/control, exist in the same client):** `{write parameters~…}`, `{immediate parameter write~…}`, `{direct~…}`.
Nothing in the box test script or this doc's examples uses them. They'd change inverter settings.

### Live values: `@` prefix
`@tag` → server returns the formatted value (scaled, enum label, e.g. `staMode` = `Grid Tied`, `acLoadP` = `0.5`). Plain `tag` → raw integer
(e.g. `staMode`=`5`, `acLoadP`=`5`, i.e. ×10; dcBatP raw 42 → 0.42 kW). Use `@` – the scaling lives server-side. Units come from the parameter dictionary.
The portal polls about once a second, sending one `get parameters` for the tags the current screen needs. The server answers from its own cache
(`hh:mm:ss` stamps move every ~10–30 s), so polling faster than ~10 s gives no fresher data. A request round trip takes ~1 s.
First request for a tag may return empty/`pending...` – just request again.

### History
* Data params (`group=data`, `logging_base_priority=1`, 112 of them): ID == tag, e.g. `dcBatP`, `acLoadP`, `acSrcP`, `acInvP`, `acExtP`, `dcBatV`, `dcBatI`, `bms_log_BatSoC`, `srcVoltsRms`, `srcFreq`, `tempHsAvg`…
  Log interval ≈ 10 min (144 rows per day, 1007 rows/week). Range is inclusive of both days; start = end gives that single day.
  Log history exists from 2023-02-02 to today.
* "Report" params (the kWh Production chart): `200001 solar_kWh_summation`, `200002 solar_kWh_daily`, `200003 load_kWh_summation` (cumulative kWh, 10-min rows),
  `200004 load_kWh_daily` (one row/day timestamped `23:59:59`). The page uses `…_summation` for the Day view (it differences first/last and buckets by hour)
  and `…_daily` for Week/Month/Year (sums rows). Query a daily param **on its own**: mixing 200003+200004 in one call gives blank columns.
  A year of `200004` = 365 rows in ~2 s.
* **This device has no solar charger**: `ext_chg_sum_pwr` = 0 and `solar_kWh_*` (200001/2) return 0 rows (the solar tile is hidden by `hmi_ext_chg_bits`). The kWh chart that never loaded in the browser is the portal being slow, the data is fine (see load_kWh_daily).
* `sum*_kWh` parameters (`sumLoadImpTd_kWh`, `sumSrcImpTd_kWh` …) returned 0 on this unit and `prio 0` (not logged) – don't rely on them; use report ids 200003/200004.

## 4. Tile → field mapping (PowerStar 10H dashboard, `custom/powerstar10h/dashboard.js`)
| Tile | tag | units | sample |
|---|---|---|---|
| Mode ("Grid Tied") | `staMode` (enum: System Off, Standby, Startup, Full Auto, Stand Alone, **Grid Tied**, …) | | `Grid Tied` |
| Status text | `staStatus` (event enum; blank = no event) | | ` ` |
| Battery mode | `batMode` | | `Full Auto` |
| Battery charge stage ("BMS Controlled") | `batStage` | | `BMS Controlled` |
| Grid OK | `utiStatus` (Yes/No) | | `Yes` |
| Grid vs Generator icon | `resSourceType` (Utility/Generator) | | `Utility` |
| Grid/generator kW | `acSrcP` | kW (+ = from source into system; arrow `hmi_srcP_dir`) | 0.2 |
| House load kW | `acLoadP` | kW | 0.5–0.6 |
| Inverter AC output kW | `acInvP` | kW | 0.4 |
| External CT kW | `acExtP` (shown only if `extCTused`=Yes) | kW | 0.1 |
| Solar kW | `ext_chg_sum_pwr` (hidden if 0 & `hmi_ext_chg_bits` bit0) | kW | 0 |
| Battery kW | `dcBatP` (dashboard drops the sign; direction from `hmi_dash_bits` bit0 = charging) | kW | 0.42–0.84 |
| Battery % (BMS) | `bms_log_BatSoC` (used when `dp_bms_name` ≠ NA/blank; here `WECO`) | % | 69–70 |
| Battery V / A | `bms_log_BatVolts`/`bms_log_BatAmps` (BMS) or `dcBatV`/`dcBatI` (inverter side) | V / A | 53.9 / 41.7 ; 54.1 / 8.3–11.1 |
| Battery icon state | `hmi_batt_status` (Full/Ok/Low/Crit. Low/Dead/High Voltage) | | `Ok` |
| Power-flow arrows | `hmi_srcP_dir`, `hmi_loadP_dir`, `hmi_ext_chg_dir` (towards src / towards load / null) | | |
| Icon bits | `hmi_dash_bits` (bit0 charging, bit1 caution, bit3 lithium), `hmi_ext_chg_bits` | hex | 8 / 1 |
| Grid volts/freq | `srcVoltsRms`, `srcFreq`; load `loadVoltsRms` | V / Hz | 232.9 / 49.8 |
| Heatsink temp | `tempHsAvg` | °C | 38.1 |

Note: `bms_log_BatAmps` (~42 A) ≠ `dcBatI` (~8–11 A) on this unit (BMS reports pack current incl. other sources/rack total); the dashboard uses the BMS values when a BMS exists.

## 5. CORS / browser access
* The HTTP side (Apache) sends **no** `Access-Control-Allow-*` headers → no browser `fetch` to the portal pages from another origin (irrelevant, no data is there).
* The data sockets are WebSockets: not subject to CORS, and the server accepts any `Origin`. A browser app on any origin **can** open
  `wss://mlt.gotdns.org:50001/` and `:50111/` directly (valid public cert; HTTPS pages can use wss). Port 50001/50111 must be reachable from the user's
  network (some corporate firewalls block unusual ports).
* Caveat in the Grok box sandbox: DNS for mlt.gotdns.org is intercepted (resolves to an internal 198.18.x proxy that returns 500). the box test script supports `MLT_IP=102.219.159.106` to connect by IP with SNI/cert check against the hostname. Normal machines don't need it.

## 6. Observed timings
Login ~1 s; each request ~1–2 s; whole sync (login + device list + 90 KB parameter table + live + 1 day history + 7 daily kWh) ≈ 10–45 s depending on portal load.
