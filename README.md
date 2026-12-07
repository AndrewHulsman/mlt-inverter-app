# Apex Inverter (mlt-inverter-app)

Installable PWA (Vue 3 + Quasar + Pinia) showing live and historical data from my **APEX PowerStar 10H**
(MLT portal, device UIN 1269, serial 7550).

```
Phone / browser (this PWA)
   │  HTTPS GET  ?action=live|device|history|energy   header: x-app-token
   ▼
Supabase Edge Function  mlt-proxy   (project "AndrewHulsman's Project", ref hmezjfyfhqjqdrzgrfih)
   │  credentials from Supabase Vault, strict read-only command allowlist, in-memory cache
   ▼
wss://mlt.gotdns.org:50001 (login, device list)  +  :50111 (live values, logs)   = MLT portal backend
```

The MLT portal has no REST API; everything goes over two WebSockets (see `docs/MLT-PROTOCOL.md`).

## Screens
* **Power flow**: city power (Eskom/mains kW, V, Hz, plus the external meter-clamp reading), inverter (mode),
  house load, battery (SoC, kW), and a Solar tile linked to the battery (Victron SmartSolar; shows "Waiting for
  Victron reader" until the Raspberry Pi is set up). Animated red arrows show the direction of flow.
  Auto-refresh every 15 s while the app is visible.
* **Status**: mode, battery charge stage, city power V/Hz, heatsink temperature, BMS voltage/current, battery status.
* **kWh chart**: Day (hourly) / Week / Month (daily) / Year (monthly) with `<` `>` navigation.
* **Power & battery** (Day view): load, grid, battery kW and battery % over the day (10-minute log).

## Access protection
The Edge Function only answers requests that carry the right `x-app-token` header. The token is a long random
value stored in Supabase Vault (`mlt_app_token`); the app asks for it once and keeps it in the phone's local storage
(it is **not** in this repo or the built site). One-time setup link: `https://<site>/?token=<token>`
(the app stores it and removes it from the address bar). Tap the key icon to change it.

To rotate the token (SQL editor in Supabase):
```sql
select vault.update_secret((select id from vault.secrets where name = 'mlt_app_token'), '<new long random value>');
```
Edge Function instances cache it for a few minutes; redeploy the function to apply immediately.

## Configuration
Copy `.env.example` to `.env` (git-ignored):
```
VITE_SUPABASE_URL=https://hmezjfyfhqjqdrzgrfih.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```
Both values are public. The MLT login is never in the app: it lives in Supabase Vault as
`mlt_user`, `mlt_hash` (= uppercase MD5 of lowercase-username + password, which is what the portal sends), `mlt_uin`.
If the MLT password changes:
```sql
select vault.update_secret((select id from vault.secrets where name = 'mlt_hash'),
       upper(md5(lower('<mlt username>') || '<new password>')));
```

## Run / build
```bash
npm install
npm install --prefix src-pwa
npm run dev        # quasar dev -m pwa  -> http://localhost:9000
npm run build      # quasar build -m pwa -> dist/pwa
```
For a GitHub Pages project site build with `PUBLIC_PATH=/mlt-inverter-app/` (the workflow does this).

## Deploy
* **App**: `.github/workflows/deploy-pages.yml` builds and publishes `dist/pwa` to GitHub Pages on every push to `main`
  (Settings → Pages → Source: *GitHub Actions*). Note: Pages on a *private* repo needs GitHub Pro/Team.
* **Edge Function** (`supabase/functions/mlt-proxy`):
  ```bash
  npx supabase login
  npx supabase functions deploy mlt-proxy --project-ref hmezjfyfhqjqdrzgrfih --no-verify-jwt
  ```
  `--no-verify-jwt` is intentional: the function checks its own app token.

## Edge Function API (all GET, header `x-app-token`)
| action | params | returns |
|---|---|---|
| `live` | – | tiles: inverter kW/mode, load, source (grid/generator kW, V, Hz, direction), battery (SoC, kW, charging, stage, V, A), solar, ext CT. Cached 15 s |
| `device` | – | name, type, serial, last connection, log range. Cached 10 min |
| `history` | `date=YYYY-MM-DD`, `days=1..7` | 10-min rows `[t, acInvP, acLoadP, acSrcP, dcBatP, bms_log_BatSoC, ext_chg_sum_pwr]` |
| `energy` | `period=day|week|month|year`, `date` | labels + load/solar kWh per bucket and totals (daily values from report 200004/200002, hourly by integrating the power log) |

Only these read commands are ever sent to the inverter portal; write/direct/parameter-write commands are not implemented
and are blocked by a guard in the WebSocket client.

## Notes / limitations
* The Supabase edge runtime's built-in `WebSocket` client never completes the handshake with the MLT server, so the
  function uses a small RFC 6455 client over `Deno.connectTls` (`rawws.ts`).
* The MLT API is undocumented and could change. The portal is slow; a request takes ~3–8 s when not cached.
* The inverter's live values only refresh on the portal server while someone is polling; the first read after a quiet
  period can be a few minutes old (the function re-reads once when it sees stale data).
