<template>
  <div class="flow-box"><div class="flow">
    <svg class="lines" viewBox="0 0 100 100" preserveAspectRatio="none">
      <line
        v-for="n in nodes"
        :key="'l' + n.key"
        :x1="n.x" :y1="n.y" x2="50" y2="50"
        :class="['wire', n.flow > 0 ? 'in' : n.flow < 0 ? 'out' : 'idle']"
        vector-effect="non-scaling-stroke"
      />
    </svg>

    <div class="tile center" style="left: 50%; top: 50%">
      <q-icon name="developer_board" color="primary" size="30px" />
      <div class="val mono">{{ fmt(live?.inverter?.kw) }}<span class="unit">kW</span></div>
      <div class="lbl">Inverter</div>
      <div class="sub">{{ live?.inverter?.mode || '—' }}</div>
    </div>

    <div v-for="n in nodes" :key="n.key" class="tile" :style="{ left: n.x + '%', top: n.y + '%' }">
      <q-icon :name="n.icon" color="primary" size="28px" />
      <div class="val mono">{{ n.value }}<span v-if="n.unit" class="unit">{{ n.unit }}</span></div>
      <div class="lbl">{{ n.label }}</div>
      <div v-if="n.sub" class="sub">{{ n.sub }}</div>
    </div>
  </div>
</div>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({ live: { type: Object, default: null } })
const fmt = (v, d = 2) => (v === null || v === undefined || v === '' ? '—' : String(parseFloat(Number(v).toFixed(d))))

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
  const srcFlow = src.direction === 'towards load' ? 1 : src.direction === 'towards src' ? -1 : (src.kw ?? 0) > 0.05 ? 1 : (src.kw ?? 0) < -0.05 ? -1 : 0
  const bat = l.battery || {}
  const batFlow = bat.charging ? -1 : (bat.kw ?? 0) > 0.02 ? 1 : 0
  const out = [
    {
      key: 'grid', x: 17, y: 13,
      icon: src.type === 'Generator' ? 'power' : 'electrical_services',
      label: src.type === 'Generator' ? 'Generator' : 'Grid',
      value: fmt(src.kw), unit: 'kW',
      sub: !src.ok ? 'Not available' : (src.kw ?? 0) < 0 ? `Exporting · ${fmt(src.voltage, 0)} V` : `${fmt(src.voltage, 0)} V · ${fmt(src.hz, 1)} Hz`,
      flow: srcFlow,
    },
    {
      key: 'battery', x: 17, y: 87,
      icon: batteryIcon(bat.socPct, bat.charging),
      label: bat.charging ? 'Battery · charging' : 'Battery',
      value: bat.socPct !== null && bat.socPct !== undefined ? `${bat.socPct}` : fmt(bat.voltage, 1),
      unit: bat.socPct !== null && bat.socPct !== undefined ? '%' : 'V',
      sub: `${fmt(bat.kw)} kW${bat.charging ? ' in' : ' out'}`,
      flow: batFlow,
    },
    {
      key: 'house', x: 83, y: 87,
      icon: 'home', label: 'House load',
      value: fmt(l.load?.kw), unit: 'kW',
      sub: l.load?.voltage ? `${fmt(l.load.voltage, 0)} V` : '',
      flow: (l.load?.kw ?? 0) > 0 ? -1 : 0,
    },
  ]
  if (!l.solar?.hidden) {
    out.push({ key: 'solar', x: 83, y: 13, icon: 'solar_power', label: 'Solar', value: fmt(l.solar?.kw), unit: 'kW', sub: '', flow: (l.solar?.kw ?? 0) > 0 ? 1 : 0 })
  } else if (l.extCt?.used) {
    out.push({ key: 'ct', x: 83, y: 13, icon: 'speed', label: 'External CT', value: fmt(l.extCt.kw), unit: 'kW', sub: '', flow: 0 })
  }
  return out
})
</script>

<style scoped>
.flow-box { position: relative; width: 100%; max-width: 520px; margin: 0 auto 8px; }
.flow-box::before { content: ""; display: block; padding-bottom: 135%; }
.flow { position: absolute; inset: 0; }
.lines { position: absolute; inset: 0; width: 100%; height: 100%; }
.wire { stroke: var(--mlt-line); stroke-width: 3; }
.wire.in, .wire.out { stroke-width: 4; }
.wire.in, .wire.out { stroke: var(--mlt-red); stroke-dasharray: 8 8; }
.wire.in { animation: flow 0.9s linear infinite; }
.wire.out { animation: flow 0.9s linear infinite reverse; }
@keyframes flow { from { stroke-dashoffset: 16; } to { stroke-dashoffset: 0; } }
.tile {
  position: absolute; transform: translate(-50%, -50%);
  width: 31%; padding: 8px 4px;
  background: var(--mlt-tile); border: 1px solid #2c2c2c; border-radius: 14px;
  display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.6);
}
.tile.center { width: 34%; border-color: #4a1d1c; }
.val { font-size: clamp(18px, 5.6vw, 28px); font-weight: 600; line-height: 1.15; color: #fff; }
.unit { font-size: 0.55em; margin-left: 3px; color: #bdbdbd; font-weight: 400; }
.lbl { font-size: 12px; color: #bdbdbd; text-transform: uppercase; letter-spacing: 0.04em; }
.sub { font-size: 11px; color: #8a8a8a; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
</style>
