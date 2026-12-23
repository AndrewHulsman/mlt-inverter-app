<template>
  <div class="chart">
    <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" class="svg">
      <g v-for="(t, i) in ticks" :key="'t' + i">
        <line :x1="PADL" :x2="W" :y1="y(t)" :y2="y(t)" class="grid" />
        <text :x="PADL - 4" :y="y(t) + 3" class="ytxt" text-anchor="end">{{ t }}</text>
      </g>
      <g v-for="(v, i) in series[0].values" :key="i">
        <rect
          v-for="(s, j) in series"
          :key="j"
          :x="x(i) + j * bw / series.length"
          :y="y(s.values[i] || 0)"
          :width="Math.max(1, bw / series.length - 1)"
          :height="Math.max(0, y(0) - y(s.values[i] || 0))"
          :fill="s.color"
          rx="1"
        >
          <title>{{ labels[i] }}: {{ s.values[i] }} kWh ({{ s.name }})</title>
        </rect>
        <text v-if="showLabel(i)" :x="x(i) + bw / 2" :y="H - 4" class="xtxt" text-anchor="middle">{{ labels[i] }}</text>
      </g>
    </svg>
  </div>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  labels: { type: Array, default: () => [] },
  series: { type: Array, default: () => [{ name: '', values: [], color: '#38bdf8' }] },
})
const W = 360, H = 180, PADL = 28, PADB = 16
const max = computed(() => {
  const m = Math.max(0.1, ...props.series.flatMap((s) => s.values.map((v) => v || 0)))
  const mag = Math.pow(10, Math.floor(Math.log10(m)))
  return Math.ceil(m / mag) * mag
})
const ticks = computed(() => [0, max.value / 2, max.value].map((t) => +t.toFixed(2)))
const n = computed(() => Math.max(1, props.labels.length))
const bw = computed(() => ((W - PADL) / n.value) * 0.8)
const x = (i) => PADL + ((W - PADL) / n.value) * i + ((W - PADL) / n.value) * 0.1
const y = (v) => (H - PADB) - (v / max.value) * (H - PADB - 6)
const showLabel = (i) => n.value <= 12 || i % Math.ceil(n.value / 8) === 0
</script>

<style scoped>
.chart { width: 100%; }
.svg { width: 100%; height: 200px; display: block; }
.grid { stroke: var(--mlt-grid); stroke-width: 0.5; }
.ytxt, .xtxt { fill: #8ea4c9; font-size: 8px; }
</style>
