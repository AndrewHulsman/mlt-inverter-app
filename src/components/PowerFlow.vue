<template>
  <div class="flow-box"><div class="flow">
    <svg class="lines" viewBox="0 0 100 100" preserveAspectRatio="none">
      <line
        v-for="w in wires"
        :key="'l' + w.key"
        :x1="w.x1" :y1="w.y1" :x2="w.x2" :y2="w.y2"
        :class="['wire', w.flow ? 'in' : 'idle']"
        vector-effect="non-scaling-stroke"
      />
    </svg>

    <div class="tile center" :style="posStyle(POS.inv)">
      <q-icon name="developer_board" color="primary" size="30px" />
      <div class="val mono">{{ fmt(live?.inverter?.kw) }}<span class="unit">kW</span></div>
      <div class="lbl">Inverter</div>
      <div class="sub">{{ live?.inverter?.mode || '—' }}</div>
    </div>

    <div
      v-for="n in nodes"
      :key="n.key"
      class="tile"
      :class="{ muted: n.muted }"
      :style="posStyle(n)"
    >
      <q-icon :name="n.icon" :color="n.muted ? 'grey-6' : 'primary'" size="28px" />
      <div class="val mono">{{ n.value }}<span v-if="n.unit" class="unit">{{ n.unit }}</span></div>
      <div class="lbl">{{ n.label }}</div>
      <div v-if="n.sub" class="sub" :class="{ wrap: n.wrapSub }">{{ n.sub }}</div>
      <div v-if="n.sub2" class="sub sub2">{{ n.sub2 }}</div>
    </div>
  </div></div>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  live: { type: Object, default: null },
  // Victron SmartSolar readings from the store (Raspberry Pi Bluetooth reader via Supabase).
  // Null until loaded. Shape: { kw, todayKwh, stage, state: 'live' | 'night' | 'stale' | 'waiting', message }
  solar: { type: Object, default: null },
})

const fmt = (v, d = 2) => (v === null || v === undefined || v === '' ? '—' : String(parseFloat(Number(v).toFixed(d))))

const POS = {
  city: { x: 18, y: 16 },
  house: { x: 82, y: 16 },
  inv: { x: 50, y: 48 },
  solar: { x: 18, y: 86 },
  battery: { x: 50, y: 86 },
}

function posStyle(p) {
  return { left: p.x + '%', top: p.y + '%' }
}

function batteryIcon(soc, charging) {
  if (charging) return 'battery_charging_full'
  if (soc === null || soc === undefined) return 'battery_std'
  const steps = ['battery_0_bar', 'battery_1_bar', 'battery_2_bar', 'battery_3_bar', 'battery_4_bar', 'battery_5_bar', 'battery_6_bar', 'battery_full']
  return steps[Math.min(7, Math.max(0, Math.round((soc / 100) * 7)))]
}

const nodes = computed(() => {
  const l = props.live
  if (!l) return []
  const src = l.source || {}
  const bat = l.battery || {}
  const ct = l.extCt || {}
  const solar = props.solar
  const hasSolar = solar && solar.state === 'live' && solar.kw !== null && solar.kw !== undefined
  const solarWaiting = solar && solar.state && solar.state !== 'live'
    ? (solar.message || 'Waiting for Victron reader')
    : 'Waiting for Victron reader'
  const cityLabel = src.type === 'Generator' ? 'Generator' : 'City power'

  return [
    {
      key: 'city', ...POS.city,
      icon: src.type === 'Generator' ? 'power' : 'electrical_services',
      label: cityLabel,
      value: fmt(src.kw), unit: 'kW',
      sub: !src.ok
        ? 'Not available'
        : (src.kw ?? 0) < 0
          ? `Exporting · ${fmt(src.voltage, 0)} V`
          : `${fmt(src.voltage, 0)} V · ${fmt(src.hz, 1)} Hz`,
      sub2: ct.used ? `Meter clamp: ${fmt(ct.kw)} kW` : '',
    },
    {
      key: 'house', ...POS.house,
      icon: 'home', label: 'House load',
      value: fmt(l.load?.kw), unit: 'kW',
      sub: l.load?.voltage ? `${fmt(l.load.voltage, 0)} V` : '',
    },
    {
      key: 'solar', ...POS.solar,
      icon: 'solar_power',
      label: 'Solar',
      value: hasSolar ? fmt(solar.kw) : '—',
      unit: 'kW',
      sub: hasSolar
        ? [solar.todayKwh != null ? `${fmt(solar.todayKwh)} kWh today` : '', solar.stage].filter(Boolean).join(' · ')
        : solarWaiting,
      wrapSub: !hasSolar,
      muted: !hasSolar,
    },
    {
      key: 'battery', ...POS.battery,
      icon: batteryIcon(bat.socPct, bat.charging),
      label: bat.charging ? 'Battery · charging' : 'Battery',
      value: bat.socPct !== null && bat.socPct !== undefined ? `${bat.socPct}` : fmt(bat.voltage, 1),
      unit: bat.socPct !== null && bat.socPct !== undefined ? '%' : 'V',
      sub: `${fmt(bat.kw)} kW${bat.charging ? ' in' : ' out'}`,
    },
  ]
})

// Draw each active wire from the source of power to its destination and always
// use the forward dash animation (same as City power → Inverter). Flipping the
// endpoints is how a reversed flow (export, battery discharge) is shown.
function wire(key, from, to, active) {
  return { key, x1: from.x, y1: from.y, x2: to.x, y2: to.y, flow: active ? 1 : 0 }
}

const wires = computed(() => {
  const l = props.live
  if (!l) return []
  const src = l.source || {}
  const bat = l.battery || {}
  const solar = props.solar
  const srcFlow = src.direction === 'towards load' ? 1 : src.direction === 'towards src' ? -1 : (src.kw ?? 0) > 0.05 ? 1 : (src.kw ?? 0) < -0.05 ? -1 : 0
  const batKw = Math.abs(bat.kw ?? 0)
  const solarKw = solar?.kw
  return [
    srcFlow < 0
      ? wire('city-inv', POS.inv, POS.city, true)   // exporting: inverter → city
      : wire('city-inv', POS.city, POS.inv, srcFlow > 0),
    wire('inv-house', POS.inv, POS.house, (l.load?.kw ?? 0) > 0),
    batKw > 0.02
      ? (bat.charging ? wire('inv-bat', POS.inv, POS.battery, true) : wire('inv-bat', POS.battery, POS.inv, true))
      : wire('inv-bat', POS.inv, POS.battery, false),
    wire('solar-bat', POS.solar, POS.battery, (!solar || !solar.state || solar.state === 'live') && solarKw !== null && solarKw !== undefined && solarKw > 0),
  ]
})
</script>

<style scoped>
.flow-box { position: relative; width: 100%; max-width: 520px; margin: 0 auto 8px; }
.flow-box::before { content: ""; display: block; padding-bottom: 148%; }
.flow { position: absolute; inset: 0; }
.lines { position: absolute; inset: 0; width: 100%; height: 100%; }
.wire { stroke: var(--mlt-line); stroke-width: 3; }
.wire.in { stroke-width: 4; stroke: var(--mlt-flow); stroke-dasharray: 8 8; animation: flow 0.9s linear infinite; }
@keyframes flow { from { stroke-dashoffset: 16; } to { stroke-dashoffset: 0; } }
.tile {
  position: absolute; transform: translate(-50%, -50%);
  width: 30%; padding: 8px 5px;
  background: var(--mlt-tile); border: 1px solid var(--mlt-tile-border); border-radius: 14px;
  display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.6);
}
.tile.center { width: 34%; border-color: var(--mlt-flow); }
.tile.muted { opacity: 0.62; }
.val { font-size: clamp(18px, 5.6vw, 28px); font-weight: 600; line-height: 1.15; color: #fff; }
.unit { font-size: 0.55em; margin-left: 3px; color: var(--mlt-dim); font-weight: 400; }
.lbl { font-size: 11px; color: var(--mlt-dim); text-transform: uppercase; letter-spacing: 0.03em; }
.sub { font-size: 11px; color: #8ea4c9; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.sub.wrap { white-space: normal; line-height: 1.25; }
.sub2 { font-size: 10px; margin-top: 1px; }
</style>
