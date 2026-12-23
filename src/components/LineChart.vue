<template>
  <div class="chart">
    <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" class="svg">
      <line v-for="h in [0, 6, 12, 18, 24]" :key="'v' + h" :x1="xh(h)" :x2="xh(h)" y1="4" :y2="H - PADB" class="grid" />
      <text v-for="h in [0, 6, 12, 18]" :key="'h' + h" :x="xh(h) + 2" :y="H - 4" class="txt">{{ String(h).padStart(2, '0') }}:00</text>
      <text :x="2" y="10" class="txt">{{ maxKw }} kW</text>
      <text :x="W - 2" y="10" class="txt" text-anchor="end">100%</text>
      <polyline v-for="s in kwSeries" :key="s.name" :points="s.points" fill="none" :stroke="s.color" stroke-width="1.4" vector-effect="non-scaling-stroke" />
      <polyline :points="socPoints" fill="none" stroke="#a78bfa" stroke-width="1.4" stroke-dasharray="4 3" vector-effect="non-scaling-stroke" />
    </svg>
    <div class="legend row q-gutter-md justify-center">
      <span v-for="s in kwSeries" :key="s.name"><i :style="{ background: s.color }" />{{ s.name }}</span>
      <span><i style="background: #a78bfa" />Battery %</span>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({ history: { type: Object, required: true } })
const W = 360, H = 170, PADB = 14
const col = (name) => props.history.fields.indexOf(name)
const t2h = (t) => { const [hh, mm] = t.slice(11, 16).split(':').map(Number); return hh + mm / 60 }
const xh = (h) => (h / 24) * W
const maxKw = computed(() => {
  const m = Math.max(0.5, ...props.history.rows.flatMap((r) => [r[col('acLoadP')], r[col('acSrcP')], r[col('dcBatP')]].map((v) => Math.abs(v || 0))))
  return Math.ceil(m * 2) / 2
})
const yk = (v) => (H - PADB) - (Math.max(0, v || 0) / maxKw.value) * (H - PADB - 14)
const ys = (v) => (H - PADB) - ((v || 0) / 100) * (H - PADB - 14)
const line = (name, scale) => props.history.rows.map((r) => `${xh(t2h(r[0])).toFixed(1)},${scale(r[col(name)]).toFixed(1)}`).join(' ')
const kwSeries = computed(() => [
  { name: 'Load', color: '#38bdf8', points: line('acLoadP', yk) },
  { name: 'Grid', color: '#cbd5e1', points: line('acSrcP', yk) },
  { name: 'Battery kW', color: '#fbbf24', points: line('dcBatP', yk) },
])
const socPoints = computed(() => line('bms_log_BatSoC', ys))
</script>

<style scoped>
.svg { width: 100%; height: 190px; display: block; }
.grid { stroke: var(--mlt-grid); stroke-width: 0.5; }
.txt { fill: #8ea4c9; font-size: 8px; }
.legend { font-size: 12px; color: var(--mlt-dim); }
.legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 5px; vertical-align: -1px; }
</style>
