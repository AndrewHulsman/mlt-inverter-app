// mlt-proxy: read-only JSON proxy for the MLT / APEX inverter portal (wss://mlt.gotdns.org).
// Credentials + app token live in Supabase Vault (secrets mlt_user, mlt_hash, mlt_uin, mlt_app_token)
// and are read over the built-in SUPABASE_DB_URL connection. Only a fixed allowlist of READ commands
// is ever sent; no client input is forwarded to the inverter socket.
import postgres from "npm:postgres@3.4.5";
import { RawWS } from "./rawws.ts";

const HOST = "mlt.gotdns.org";
const USER_PORT = 50001;
const DEVICE_PORT = 50111;

// ---------- config from Vault (cached per isolate) ----------
type Cfg = { user: string; hash: string; uin: string; token: string };
let cfgPromise: Promise<Cfg> | null = null;
let cfgAt = 0;
function getCfg(): Promise<Cfg> {
  if (!cfgPromise || Date.now() - cfgAt > 5 * 60e3) {
    cfgAt = Date.now();
    cfgPromise = (async () => {
      const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 1, prepare: false });
      try {
        const rows = await sql`select name, decrypted_secret from vault.decrypted_secrets
                               where name in ('mlt_user','mlt_hash','mlt_uin','mlt_app_token')`;
        const m = Object.fromEntries(rows.map((r: any) => [r.name, r.decrypted_secret]));
        if (!m.mlt_user || !m.mlt_hash || !m.mlt_app_token) throw new Error("vault secrets missing");
        return { user: m.mlt_user.toLowerCase(), hash: m.mlt_hash, uin: m.mlt_uin || "1269", token: m.mlt_app_token };
      } finally {
        await sql.end({ timeout: 2 });
      }
    })().catch((e) => { cfgPromise = null; throw e; });
  }
  return cfgPromise;
}

// ---------- strict command allowlist ----------
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LIVE_TAGS = [
  "staMode", "staStatus", "batMode", "batStage", "utiStatus", "resSourceType",
  "acInvP", "acLoadP", "acSrcP", "acExtP", "extCTused", "ext_chg_sum_pwr",
  "dcBatP", "dcBatV", "dcBatI", "bms_log_BatSoC", "bms_log_BatVolts", "bms_log_BatAmps", "dp_bms_name",
  "hmi_batt_status", "hmi_srcP_dir", "hmi_loadP_dir", "hmi_ext_chg_dir", "hmi_dash_bits", "hmi_ext_chg_bits",
  "srcVoltsRms", "srcFreq", "loadVoltsRms", "invVoltsRms", "tempHsAvg",
] as const;
const HISTORY_IDS = ["acInvP", "acLoadP", "acSrcP", "dcBatP", "bms_log_BatSoC", "ext_chg_sum_pwr"] as const;
const REPORT = { solarSum: "200001", solarDaily: "200002", loadSum: "200003", loadDaily: "200004" } as const;
const ALLOWED_REPORT = new Set(Object.values(REPORT));

const cmd = {
  login: (u: string, h: string) => `{request login~${u}~${h}}`,
  devices: () => "{request_visible_devices}",
  deviceConnect: (uin: string, u: string, h: string) => `{device secure connect~${uin}~${u}~${h}}`,
  liveRead: () => `{get parameters~${LIVE_TAGS.length}~${LIVE_TAGS.map((t) => "@" + t).join("~")}~}`,
  logInfo: () => "{request log info}",
  chart: (from: string, to: string, ids: readonly string[]) => {
    if (!DATE.test(from) || !DATE.test(to)) throw new Error("bad date");
    for (const id of ids) if (!(HISTORY_IDS as readonly string[]).includes(id) && !ALLOWED_REPORT.has(id as any)) throw new Error("id not allowed");
    return `{chart data logs~${from} 00:00:00~${to} 00:00:00~${ids.length}~${ids.join("~")}~}`;
  },
  rows: (start: number) => `{get transfer table rows~${Math.max(0, start | 0)}~2000~}`,
};
const FORBIDDEN = /write|direct|immediate|xml|set_|save|delete|edit/i;

// ---------- tiny WebSocket request/response client ----------
class Conn {
  ws: RawWS | null = null; buf = ""; queue: string[] = []; waiters: ((s: string) => void)[] = []; ready: Promise<void>;
  constructor(port: number) {
    const dec = new TextDecoder();
    this.ready = RawWS.connect(HOST, port).then((ws) => {
      this.ws = ws;
      ws.onmessage = (data) => {
        this.buf += dec.decode(data);
        if (this.buf.includes("}")) {
          const s = this.buf; this.buf = "";
          const w = this.waiters.shift(); w ? w(s) : this.queue.push(s);
        }
      };
      ws.onclose = () => { for (const w of this.waiters.splice(0)) w("{CLOSED}"); };
    });
    this.ready.catch(() => {});
  }
  async req(msg: string, timeoutMs = 25000): Promise<string> {
    if (FORBIDDEN.test(msg.replace(/^\{(request login|device secure connect)~.*$/, ""))) throw new Error("blocked command");
    await this.ready;
    await this.ws!.send(msg);
    if (this.queue.length) return this.queue.shift()!;
    return await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error("timeout waiting for portal")), timeoutMs);
      this.waiters.push((s) => { clearTimeout(t); res(s); });
    });
  }
  async table(query: string): Promise<string[][]> {
    const head = await this.req(query);
    const m = /^\{(\d+)~(\d+)~/.exec(head);
    if (!m) throw new Error("unexpected table reply");
    const total = +m[1]; const out: string[][] = [];
    while (out.length < total) {
      const r = await this.req(cmd.rows(out.length));
      const got = [...r.matchAll(/<(.*?)>/gs)].map((x) => x[1].split("~"));
      if (!got.length) break;
      out.push(...got);
    }
    return out;
  }
  close() { try { this.ws?.close(); } catch { /* ignore */ } }
}

async function withDevice<T>(fn: (c: Conn) => Promise<T>): Promise<T> {
  const cfg = await getCfg();
  const c = new Conn(DEVICE_PORT);
  try {
    const r = await c.req(cmd.deviceConnect(cfg.uin, cfg.user, cfg.hash));
    if (!r.includes("CONNECTED")) throw new Error("device login failed");
    return await fn(c);
  } finally { c.close(); }
}

// ---------- cache ----------
const cache = new Map<string, { exp: number; val: unknown }>();
async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.val as T;
  const val = await fn();
  cache.set(key, { exp: Date.now() + ttlMs, val });
  if (cache.size > 200) for (const [k, v] of cache) if (v.exp < Date.now()) cache.delete(k);
  return val;
}

// ---------- helpers ----------
const num = (s: string | undefined) => { const n = parseFloat(String(s ?? "").trim()); return Number.isFinite(n) ? n : null; };
const txt = (s: string | undefined) => (s ?? "").trim();
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parseYmd = (s: string) => { if (!DATE.test(s)) throw new Error("bad date"); return new Date(s + "T00:00:00Z"); };
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400e3);
const todaySAST = () => ymd(new Date(Date.now() + 2 * 3600e3)); // inverter + user are in SAST (UTC+2)

// ---------- actions ----------
async function live() {
  return await cached("live", 15000, () => withDevice(async (c) => {
    const read = async () => {
      const reply = await c.req(cmd.liveRead());
      const p = reply.replace(/^\{|\}\s*$/g, "").split("~");
      const n = +p[0]; const v: Record<string, string> = {}; let updated = "";
      for (let i = 0; i < n; i++) { v[p[1 + i * 3]] = p[2 + i * 3]; updated = p[3 + i * 3] > updated ? p[3 + i * 3] : updated; }
      return { v, updated };
    };
    let { v, updated } = await read();
    // The portal server only refreshes values from the inverter while someone is asking for them.
    // If the cached values are more than a minute old, ask again after a short wait.
    const nowS = new Date(Date.now() + 2 * 3600e3).toISOString().slice(11, 19);
    const age = (a: string, b: string) => { const t = (x: string) => { const [h, m, s2] = x.split(":").map(Number); return h * 3600 + m * 60 + s2; }; return (t(a) - t(b) + 86400) % 86400; };
    for (let tries = 0; tries < 3 && /^\d\d:\d\d:\d\d$/.test(updated) && age(nowS, updated) > 60; tries++) {
      await new Promise((r) => setTimeout(r, 2500));
      ({ v, updated } = await read());
    }
    const dashBits = parseInt(v.hmi_dash_bits || "0", 16) || 0;
    const extBits = parseInt(v.hmi_ext_chg_bits || "0", 16) || 0;
    const bms = !["", "NA"].includes(txt(v.dp_bms_name));
    const solarKw = num(v.ext_chg_sum_pwr) ?? 0;
    return {
      fetchedAt: new Date().toISOString(),
      deviceTime: updated, // hh:mm:ss SAST of the newest value
      inverter: { kw: num(v.acInvP), mode: txt(v.staMode), status: txt(v.staStatus), voltage: num(v.invVoltsRms), heatsinkC: num(v.tempHsAvg) },
      load: { kw: num(v.acLoadP), voltage: num(v.loadVoltsRms) },
      source: {
        type: txt(v.resSourceType) || "Utility", // Utility | Generator
        kw: num(v.acSrcP), ok: txt(v.utiStatus) === "Yes", voltage: num(v.srcVoltsRms), hz: num(v.srcFreq),
        direction: txt(v.hmi_srcP_dir), // "towards load" = importing, "towards src" = exporting, "null" = idle
      },
      extCt: { used: txt(v.extCTused) === "Yes", kw: num(v.acExtP) },
      battery: {
        socPct: bms ? num(v.bms_log_BatSoC) : null,
        kw: num(v.dcBatP) === null ? null : Math.abs(num(v.dcBatP)!),
        charging: (dashBits & 1) === 1,
        caution: (dashBits & 2) === 2,
        stage: txt(v.batStage), mode: txt(v.batMode), status: txt(v.hmi_batt_status), bms: txt(v.dp_bms_name),
        voltage: bms ? num(v.bms_log_BatVolts) : num(v.dcBatV),
        amps: bms ? num(v.bms_log_BatAmps) : num(v.dcBatI),
      },
      solar: { kw: solarKw, hidden: (extBits & 1) === 1 && solarKw === 0, direction: txt(v.hmi_ext_chg_dir) },
    };
  }));
}

async function device() {
  return await cached("device", 10 * 60e3, async () => {
    const cfg = await getCfg();
    const c = new Conn(USER_PORT);
    try {
      const w = await c.req(cmd.login(cfg.user, cfg.hash));
      if (!w.startsWith("{WELCOME~")) throw new Error("portal login failed");
      const t = await c.table(cmd.devices());
      const hdr = t[t.length - 1];
      const rows = t.slice(0, -1).map((r) => Object.fromEntries(hdr.map((h, i) => [h, r[i]]).filter(([h]) => h)));
      const d = rows.find((r) => r.UIN === cfg.uin) ?? rows[0];
      const logInfo = await withDevice(async (dc) => (await dc.req(cmd.logInfo())).replace(/^\{|\}\s*$/g, "").split("~"));
      return {
        uin: d?.UIN, serial: d?.UIC, name: d?.name, type: d?.type, version: d?.version,
        lastConnection: d?.latest_connection,
        logsFrom: logInfo[0], logsTo: logInfo[1],
      };
    } finally { c.close(); }
  });
}

// power/SoC history: 10-minute samples, 1..7 days
async function history(date: string, days: number) {
  days = Math.min(7, Math.max(1, days | 0));
  const from = parseYmd(date); const to = addDays(from, days - 1);
  const key = `hist:${date}:${days}`;
  const ttl = ymd(to) >= todaySAST() ? 5 * 60e3 : 24 * 3600e3;
  return await cached(key, ttl, () => withDevice(async (c) => {
    const rows = await c.table(cmd.chart(date, ymd(to), HISTORY_IDS));
    return {
      from: date, to: ymd(to), fields: ["t", ...HISTORY_IDS],
      units: { acInvP: "kW", acLoadP: "kW", acSrcP: "kW", dcBatP: "kW", bms_log_BatSoC: "%", ext_chg_sum_pwr: "kW" },
      rows: rows.map((r) => [r[0], ...HISTORY_IDS.map((_, i) => num(r[i + 1]))]),
    };
  }));
}

// kWh production/consumption for the Day / Week / Month / Year chart
async function energy(period: string, date: string) {
  const d = parseYmd(date);
  let from: Date, to: Date;
  if (period === "day") { from = d; to = d; }
  else if (period === "week") { const dow = (d.getUTCDay() + 6) % 7; from = addDays(d, -dow); to = addDays(from, 6); }
  else if (period === "month") { from = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)); }
  else if (period === "year") { from = new Date(Date.UTC(d.getUTCFullYear(), 0, 1)); to = new Date(Date.UTC(d.getUTCFullYear(), 11, 31)); }
  else throw new Error("bad period");
  const today = todaySAST();
  const toQ = ymd(to) > today ? today : ymd(to);
  const key = `energy:${period}:${ymd(from)}`;
  const ttl = ymd(to) >= today ? 10 * 60e3 : 24 * 3600e3;
  return await cached(key, ttl, () => withDevice(async (c) => {
    const series = async (id: string) => (ymd(from) > today ? [] : await c.table(cmd.chart(ymd(from), toQ, [id])));
    let labels: string[] = []; let load: number[] = []; let solar: number[] = [];
    // hourly kWh by integrating the 10-minute power log (matches the portal's daily kWh report within ~1%;
    // the cumulative report counter is often logged late for the current day)
    const hourly = async (day: string) => {
      const rows = await c.table(cmd.chart(day, day, ["acLoadP", "ext_chg_sum_pwr"]));
      const L = new Array(24).fill(0), S = new Array(24).fill(0);
      for (const r of rows) {
        const h = parseInt(r[0].slice(11, 13), 10); if (!Number.isFinite(h)) continue;
        L[h] += Math.max(0, num(r[1]) ?? 0) / 6; S[h] += Math.max(0, num(r[2]) ?? 0) / 6;
      }
      const rd = (a: number[]) => a.map((x) => Math.round(x * 100) / 100);
      return { L: rd(L), S: rd(S) };
    };
    if (period === "day") {
      labels = Array.from({ length: 24 }, (_, i) => pad(i));
      if (ymd(from) <= today) { const hh = await hourly(ymd(from)); load = hh.L; solar = hh.S; }
      else { load = new Array(24).fill(0); solar = new Array(24).fill(0); }
    } else {
      const daily = async (id: string) => {
        const m = new Map<string, number>();
        for (const r of await series(id)) { const v = num(r[1]); if (v !== null) m.set(r[0].slice(0, 10), v); }
        return m;
      };
      const L = await daily(REPORT.loadDaily); const S = await daily(REPORT.solarDaily);
      // the daily report row for today only appears at midnight: add today's running total from the cumulative counter
      if (ymd(from) <= today && today <= ymd(to)) {
        if (!L.has(today) || !S.has(today)) {
          const hh = await hourly(today);
          const tot = (a: number[]) => Math.round(a.reduce((x, y) => x + y, 0) * 10) / 10;
          if (!L.has(today)) L.set(today, tot(hh.L));
          if (!S.has(today)) S.set(today, tot(hh.S));
        }
      }
      if (period === "year") {
        labels = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
        load = new Array(12).fill(0); solar = new Array(12).fill(0);
        for (const [k, v] of L) load[+k.slice(5, 7) - 1] += v;
        for (const [k, v] of S) solar[+k.slice(5, 7) - 1] += v;
        load = load.map((x) => Math.round(x * 10) / 10); solar = solar.map((x) => Math.round(x * 10) / 10);
      } else {
        for (let x = from; x <= to; x = addDays(x, 1)) {
          const k = ymd(x);
          labels.push(period === "week" ? ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"][(x.getUTCDay() + 6) % 7] : String(x.getUTCDate()));
          load.push(L.get(k) ?? 0); solar.push(S.get(k) ?? 0);
        }
      }
    }
    const sum = (a: number[]) => Math.round(a.reduce((s, x) => s + x, 0) * 10) / 10;
    return { period, from: ymd(from), to: ymd(to), labels, loadKwh: load, solarKwh: solar,
             totalLoadKwh: sum(load), totalSolarKwh: sum(solar), hasSolar: solar.some((x) => x > 0) };
  }));
}

// ---------- HTTP ----------
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-app-token",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", ...extra } });

function safeEqual(a: string, b: string) {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let r = 0; for (let i = 0; i < ea.length; i++) r |= ea[i] ^ eb[i];
  return r === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "GET") return json({ error: "method not allowed" }, 405);
  try {
    const cfg = await getCfg();
    const token = req.headers.get("x-app-token") ?? "";
    if (!safeEqual(token, cfg.token)) {
      await new Promise((r) => setTimeout(r, 500));
      return json({ error: "unauthorized" }, 401);
    }
    const u = new URL(req.url);
    const action = u.searchParams.get("action") ?? "live";
    if (action === "solar") {
      // Latest Victron SmartSolar reading posted by the Raspberry Pi reader (see solar-ingest).
      const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 1, prepare: false });
      try {
        const rows = await sql`select recorded_at, sampled_at, status, solar_power_w, yield_today_wh, battery_voltage,
                                      battery_charging_current, charge_state, charger_error, rssi, note,
                                      extract(epoch from (now() - recorded_at)) as age_s
                               from public.solar_readings order by recorded_at desc limit 1`;
        const okRows = await sql`select recorded_at, sampled_at, solar_power_w, yield_today_wh, battery_voltage,
                                        battery_charging_current, charge_state, charger_error,
                                        extract(epoch from (now() - recorded_at)) as age_s
                                 from public.solar_readings where status = 'ok' order by recorded_at desc limit 1`;
        if (!rows.length) return json({ latest: null, reading: null }, 200, { "Cache-Control": "no-store" });
        const l = rows[0];
        const o = okRows[0];
        const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);
        return json({
          serverTime: new Date().toISOString(),
          latest: { recordedAt: iso(l.recorded_at), status: l.status, ageSeconds: Math.round(Number(l.age_s)), note: l.note },
          reading: o ? {
            recordedAt: iso(o.recorded_at),
            sampledAt: iso(o.sampled_at),
            ageSeconds: Math.round(Number(o.age_s)),
            solarPowerW: o.solar_power_w,
            kw: o.solar_power_w === null ? null : Math.round(o.solar_power_w) / 1000,
            yieldTodayWh: o.yield_today_wh,
            todayKwh: o.yield_today_wh === null ? null : Math.round(o.yield_today_wh / 10) / 100,
            batteryVoltage: o.battery_voltage,
            batteryChargingCurrent: o.battery_charging_current,
            chargeState: o.charge_state,
            chargerError: o.charger_error,
          } : null,
        }, 200, { "Cache-Control": "no-store" });
      } finally {
        await sql.end({ timeout: 2 });
      }
    }
    const date = u.searchParams.get("date") ?? todaySAST();
    let body: unknown;
    if (action === "ping") {
      const t0 = Date.now(); const c = new Conn(USER_PORT);
      const res: Record<string, unknown> = {};
      try { await c.ready; res.ws = { open: true, ms: Date.now() - t0 }; } catch (e) { res.ws = { open: false, ms: Date.now() - t0, error: String(e) }; } finally { c.close(); }
      const tcp = async (hostname: string, port: number) => {
        const t1 = Date.now();
        try { const conn = await Promise.race([Deno.connect({ hostname, port }), new Promise<never>((_, r) => setTimeout(() => r(new Error("timeout")), 8000))]); conn.close(); return { ok: true, ms: Date.now() - t1 }; }
        catch (e) { return { ok: false, ms: Date.now() - t1, error: String(e) }; }
      };
      res.tcp50001 = await tcp(HOST, 50001);
      res.tcp50111 = await tcp(HOST, 50111);
      res.tcpPortal443 = await tcp("www.mltinverters.com", 443);
      try { res.dns = await Deno.resolveDns(HOST, "A"); } catch (e) { res.dns = String(e); }
      body = res;
    }
    else if (action === "live") body = await live();
    else if (action === "device") body = await device();
    else if (action === "history") body = await history(date, parseInt(u.searchParams.get("days") ?? "1", 10));
    else if (action === "energy") body = await energy(u.searchParams.get("period") ?? "day", date);
    else return json({ error: "unknown action" }, 400);
    return json(body, 200, { "Cache-Control": "private, max-age=10" });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("mlt-proxy error:", msg);
    return json({ error: msg.includes("bad") || msg.includes("not allowed") ? msg : "portal unavailable: " + msg }, msg.includes("bad") ? 400 : 502);
  }
});
