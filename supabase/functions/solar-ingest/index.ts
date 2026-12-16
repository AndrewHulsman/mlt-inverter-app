// solar-ingest: receives Victron SmartSolar readings from the Raspberry Pi Bluetooth reader.
// The Pi authenticates with its own device secret (header x-device-token). Only the SHA-256 hash of
// that secret is stored (public.solar_devices). The table has RLS enabled and no anon/authenticated grants.
import postgres from "npm:postgres@3.4.5";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function sha256hex(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
function numOrNull(v: unknown, lo: number, hi: number): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n < lo || n > hi) throw new Error("bad number");
  return n;
}
function strOrNull(v: unknown, max: number): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string" || v.length > max) throw new Error("bad string");
  return v;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 1, prepare: false });
  try {
    const token = (req.headers.get("x-device-token") ?? "").trim();
    const device = (req.headers.get("x-device-id") ?? "victron-pi").trim();
    if (!/^[a-z0-9-]{1,40}$/.test(device) || token.length < 32 || token.length > 128) {
      await new Promise((r) => setTimeout(r, 500));
      return json({ error: "unauthorized" }, 401);
    }
    const rows = await sql`select token_sha256 from public.solar_devices where device = ${device}`;
    const given = await sha256hex(token);
    if (!rows.length || !safeEqual(given, rows[0].token_sha256)) {
      await new Promise((r) => setTimeout(r, 500));
      return json({ error: "unauthorized" }, 401);
    }

    const text = await req.text();
    if (text.length > 4000) return json({ error: "too large" }, 413);
    let b: Record<string, unknown>;
    try { b = JSON.parse(text); } catch { return json({ error: "bad json" }, 400); }
    const status = b.status;
    if (status !== "ok" && status !== "silent" && status !== "error") return json({ error: "bad status" }, 400);

    let sampled: string | null = null;
    if (typeof b.sampled_at === "string") {
      const t = Date.parse(b.sampled_at);
      // accept only plausible timestamps (within a day of server time)
      if (Number.isFinite(t) && Math.abs(t - Date.now()) < 24 * 3600e3) sampled = new Date(t).toISOString();
    }
    let row;
    try {
      row = {
        sampled_at: sampled,
        device,
        status,
        solar_power_w: numOrNull(b.solar_power_w, 0, 20000),
        yield_today_wh: numOrNull(b.yield_today_wh, 0, 500000),
        battery_voltage: numOrNull(b.battery_voltage, 0, 400),
        battery_charging_current: numOrNull(b.battery_charging_current, -500, 500),
        charge_state: strOrNull(b.charge_state, 32),
        charger_error: strOrNull(b.charger_error, 64),
        rssi: numOrNull(b.rssi, -150, 30),
        note: strOrNull(b.note, 200),
      };
    } catch (e) {
      return json({ error: (e as Error).message }, 400);
    }
    const ins = await sql`insert into public.solar_readings ${sql(row)} returning id, recorded_at`;
    // keep roughly 400 days of history
    if (Math.random() < 0.01) await sql`delete from public.solar_readings where recorded_at < now() - interval '400 days'`;
    return json({ ok: true, id: Number(ins[0].id), recorded_at: ins[0].recorded_at });
  } catch (e) {
    console.error("solar-ingest error:", e instanceof Error ? e.message : String(e));
    return json({ error: "server error" }, 500);
  } finally {
    await sql.end({ timeout: 2 });
  }
});
