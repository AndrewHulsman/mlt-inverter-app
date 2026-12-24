<template>
  <!-- Stacked hourly bars: each bar is the sum of the stacked series for that hour. -->
  <div class="chart">
    <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" class="svg">
      <g v-for="(t, i) in ticks" :key="'t' + i">
        <line :x1="PADL" :x2="W" :y1="y(t)" :y2="y(t)" class="grid" />
        <text :x="PADL - 4" :y="y(t) + 3" class="ytxt" text-anchor="end">{{ t }}</text>
      </g>
      <g v-for="(lab, i) in labels" :key="i">
        <rect
          v-for="seg in segments(i)"
          :key="seg.name"
          :x="x(i)"
          :y="seg.y"
          :width="bw"
          :height="seg.h"
          :fill="seg.color"
        >
          <title>{{ lab }}: {{ fmt(seg.value) }} kWh {{ seg.name }} of {{ fmt(seg.total) }} kWh</title>
        </rect>
        <text v-if="showLabel(i)" :x="x(i) + bw / 2" :y="H - 4" class="xtxt" text-anchor="middle">{{ lab }}</text>
      </g>
    </svg>
    <div class="legend row q-gutter-md justify-center">
      <span v-for="s in series" :key="s.name"><i :style="{ background: s.color }" />{{ s.name }}</span>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  labels: { type: Array, default: () => [] },
  // stacked bottom-up in array order
  series: { type: Array, default: () => [] },
})
const W = 360, H = 180, PADL = 28, PADB = 16
const val = (s, i) => Math.max(0, s.values[i] || 0)
const total = (i) => props.series.reduce((a, s) => a + val(s, i), 0)
const max = computed(() => {
  const m = Math.max(0.1, ...props.labels.map((_, i) => total(i)))
  const mag = Math.pow(10, Math.floor(Math.log10(m)))
  return Math.ceil(m / mag) * mag
})
const ticks = computed(() => [0, max.value / 2, max.value].map((t) => +t.toFixed(2)))
const n = computed(() => Math.max(1, props.labels.length))
const bw = computed(() => ((W - PADL) / n.value) * 0.8)
const x = (i) => PADL + ((W - PADL) / n.value) * i + ((W - PADL) / n.value) * 0.1
const y = (v) => (H - PADB) - (v / max.value) * (H - PADB - 6)
const showLabel = (i) => n.value <= 12 || i % Math.ceil(n.value / 8) === 0
const fmt = (v) => (+v).toFixed(2)
function segments(i) {
  const out = []
  let base = 0
  const t = total(i)
  for (const s of props.series) {
    const v = val(s, i)
    if (v > 0) out.push({ name: s.name, color: s.color, value: v, total: t, y: y(base + v), h: Math.max(0, y(base) - y(base + v)) })
    base += v
  }
  return out
}
</script>

<style scoped>
.chart { width: 100%; }
.svg { width: 100%; height: 200px; display: block; }
.grid { stroke: var(--mlt-grid); stroke-width: 0.5; }
.ytxt, .xtxt { fill: #8ea4c9; font-size: 8px; }
.legend { font-size: 12px; color: var(--mlt-dim); margin-top: 2px; }
.legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 5px; vertical-align: -1px; }
</style>
