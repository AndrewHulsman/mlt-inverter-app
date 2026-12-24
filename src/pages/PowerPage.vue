<template>
  <q-page class="power-page">
    <q-banner v-if="store.liveError" dense rounded class="mlt-banner text-white q-mb-sm">
      <template #avatar><q-icon name="warning" color="warning" /></template>
      {{ store.liveError }}
      <template v-if="store.live"> · showing values from {{ updatedText }}</template>
    </q-banner>

    <div class="power-grid">
      <!-- Battery charge -->
      <div class="mlt-card gauge-card">
        <div class="gauge">
          <svg viewBox="0 0 200 124" class="gauge-svg" aria-hidden="true">
            <path :d="ARC" class="track" />
            <path v-if="soc !== null" :d="ARC" class="fill" :stroke="batteryColor" pathLength="100" :stroke-dasharray="`${socClamped} 100`" />
          </svg>
          <div class="gauge-value mono">
            <template v-if="soc !== null">{{ soc.toFixed(1) }}<span class="pct">%</span></template>
            <template v-else-if="batteryVolts !== null">{{ batteryVolts }}<span class="pct"> V</span></template>
            <template v-else>—</template>
          </div>
        </div>
        <div class="card-label">Battery Charge</div>
        <div class="card-sub">{{ batterySub }}</div>
      </div>

      <!-- House power draw -->
      <div class="mlt-card gauge-card">
        <div class="gauge">
          <svg viewBox="0 0 200 124" class="gauge-svg" aria-hidden="true">
            <path :d="band(0, 0.5)" class="band" stroke="#43a047" />
            <path :d="band(0.5, 0.62)" class="band" stroke="#f9a825" />
            <path :d="band(0.62, 0.8)" class="band" stroke="#fb8c00" />
            <path :d="band(0.8, 1)" class="band" stroke="#e53935" />
            <g v-if="houseKw !== null" class="needle" :style="{ transform: `rotate(${needleAngle}deg)` }">
              <polygon points="30,100 50,94.5 50,105.5" />
              <circle cx="50" cy="100" r="4" />
            </g>
          </svg>
          <div class="gauge-value mono house-value">
            <template v-if="houseKw !== null">{{ houseKw.toFixed(2) }}<span class="pct"> kW</span></template>
            <template v-else>—</template>
          </div>
        </div>
        <div class="card-label">House Power Draw</div>
        <div class="card-sub">{{ houseKw !== null ? `of ${HOUSE_MAX_KW} kW scale` : (store.live ? 'No reading' : 'Connecting…') }}</div>
      </div>

      <!-- Solar panel power -->
      <div class="mlt-card gauge-card solar-card" :class="{ muted: solar.state !== 'live' }">
        <div class="solar-body">
          <div class="row items-center no-wrap justify-center solar-row">
            <svg viewBox="0 0 48 48" class="panel-icon" aria-hidden="true">
              <defs>
                <linearGradient id="pv" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stop-color="#fcd34d" />
                  <stop offset="1" stop-color="#f59e0b" />
                </linearGradient>
              </defs>
              <polygon points="6,32 30,26 44,36 18,44" fill="url(#pv)" stroke="#fde68a" stroke-width="1.2" stroke-linejoin="round" />
              <polyline points="14,30 26,41" fill="none" stroke="#0a1630" stroke-width="1" />
              <polyline points="22,28 35,39.5" fill="none" stroke="#0a1630" stroke-width="1" />
              <polyline points="11,36.5 37,30.5" fill="none" stroke="#0a1630" stroke-width="1" />
              <circle cx="38" cy="11" r="6" fill="#fcd34d" />
            </svg>
            <div class="solar-value mono">
              <template v-if="solar.state === 'live' && solar.kw !== null && solar.kw !== undefined">{{ Number(solar.kw).toFixed(2) }}<span class="pct"> kW</span></template>
              <template v-else>—</template>
            </div>
          </div>
        </div>
        <div class="card-label">Solar Panel Power</div>
        <div class="card-sub wrap">{{ solarSub }}</div>
      </div>

      <!-- Link to the full dashboard -->
      <router-link to="/dashboard" class="mlt-card gauge-card link-card">
        <div class="solar-body column items-center justify-center">
          <q-icon name="dashboard" color="primary" size="40px" />
          <div class="link-text">Power flow · City power · History</div>
        </div>
        <div class="card-label row items-center justify-center no-wrap">
          Dashboard <q-icon name="chevron_right" size="22px" />
        </div>
        <div class="card-sub">
          <span :class="online ? 'text-positive' : 'text-warning'">●</span>
          {{ online ? 'Online' : 'Offline' }}<template v-if="store.live?.deviceTime"> · {{ store.live.deviceTime }}</template>
        </div>
      </router-link>

      <!-- House Load Meter: separate running total starting 24 Dec 2026; does not reset in 2027 -->
      <div class="mlt-card gauge-card meter-card">
        <div class="meter-body">
          <div class="row items-center no-wrap justify-center meter-row">
            <q-icon name="electric_meter" color="primary" class="meter-icon" />
            <div class="meter-value mono">
              <template v-if="lifetimeTotal !== null">{{ lifetimeTotal }}<span class="pct"> kWh</span></template>
              <template v-else>—</template>
            </div>
          </div>
        </div>
        <div class="card-label">House Load Meter</div>
        <div class="card-sub wrap">{{ meterSub }}</div>
      </div>
    </div>

    <div class="text-center text-caption text-dim q-mt-md q-pb-sm">
      Data from the MLT portal · Andrew Hulsman
    </div>

    <!-- token dialog -->
    <q-dialog v-model="showToken" persistent>
      <q-card dark class="mlt-dialog" style="min-width: 300px">
        <q-card-section>
          <div class="text-h6">Access token</div>
          <div class="text-caption text-dim">Paste the app access token once. It is stored only on this device.</div>
        </q-card-section>
        <q-card-section>
          <q-input v-model="tokenInput" dark filled type="password" label="Token" autofocus @keyup.enter="saveToken" />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn v-if="hasToken" flat label="Cancel" color="grey-5" @click="closeToken" />
          <q-btn unelevated label="Save" color="primary" text-color="dark" :disable="!tokenInput" @click="saveToken" />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </q-page>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useInverterStore } from '@/stores/inverter.js'
import { captureTokenFromUrl, getToken, setToken } from '@/services/api.js'

const props = defineProps({ tokenDialog: Boolean })
const emit = defineEmits(['close-token'])
const store = useInverterStore()

// Full-scale of the house gauge: the APEX PowerStar 10H is a 10 kW inverter.
const HOUSE_MAX_KW = 10

// Semicircle from left (20,100) to right (180,100), radius 80.
const ARC = 'M 20 100 A 80 80 0 0 1 180 100'
function band(a, b) {
  const pt = (f) => {
    const t = Math.PI * (1 - f)
    return `${(100 + 80 * Math.cos(t)).toFixed(2)} ${(100 - 80 * Math.sin(t)).toFixed(2)}`
  }
  return `M ${pt(a)} A 80 80 0 0 1 ${pt(b)}`
}

const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v))

const soc = computed(() => num(store.live?.battery?.socPct))
const socClamped = computed(() => Math.min(100, Math.max(0, soc.value ?? 0)))
const batteryVolts = computed(() => num(store.live?.battery?.voltage))
const batteryColor = computed(() => {
  const s = soc.value
  if (s === null) return '#43a047'
  if (s < 20) return '#e53935'
  if (s < 40) return '#fb8c00'
  return '#43a047'
})
const batterySub = computed(() => {
  const b = store.live?.battery
  if (!store.live) return 'Connecting…'
  if (!b) return ''
  if (soc.value === null) return 'No battery % from the BMS'
  const parts = []
  if (b.charging) parts.push('Charging')
  if (b.stage) parts.push(b.stage)
  if (!parts.length && b.status) parts.push(b.status)
  return parts.join(' · ')
})

const houseKw = computed(() => num(store.live?.load?.kw))
const needleAngle = computed(() => 180 * Math.min(1, Math.max(0, (houseKw.value ?? 0) / HOUSE_MAX_KW)))

const solar = computed(() => store.solar)
const solarSub = computed(() => {
  const s = solar.value
  if (s.state === 'live') return [s.todayKwh != null ? `${Number(s.todayKwh).toFixed(2)} kWh today` : '', s.stage].filter(Boolean).join(' · ')
  return s.message || 'Waiting for Victron reader'
})

const formatKwh = (v) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const lifetimeTotal = computed(() => (store.lifetimeLoad ? formatKwh(store.lifetimeLoad.totalKwh) : null))
const meterSub = computed(() => {
  if (store.lifetimeLoad) return 'Running total from 24 Dec 2026 · does not reset'
  if (store.lifetimeLoadError) return store.lifetimeLoadError
  return store.lifetimeLoadLoading ? 'Loading…' : 'Connecting…'
})

const online = computed(() => !!store.lastOk && !store.liveError && Date.now() - store.lastOk.getTime() < 120000)
const updatedText = computed(() => {
  if (!store.lastOk) return '—'
  const t = store.live?.deviceTime
  return t ? `${t} (inverter time)` : store.lastOk.toLocaleTimeString('en-ZA')
})

// token dialog (same behaviour as the dashboard)
const tokenInput = ref('')
const hasToken = ref(!!getToken())
const showToken = computed({
  get: () => props.tokenDialog || store.needsToken || !hasToken.value,
  set: (v) => { if (!v) closeToken() },
})
function closeToken() { emit('close-token') }
function saveToken() {
  setToken(tokenInput.value)
  hasToken.value = true
  tokenInput.value = ''
  store.needsToken = false
  closeToken()
  start()
}

let timer = null
function tick() {
  if (document.visibilityState === 'visible') {
    store.loadLive()
    store.loadSolar()
    store.loadLifetimeLoad()
  }
}
function start() {
  if (!getToken()) return
  store.loadLive()
  store.loadSolar()
  store.loadDevice()
  store.loadLifetimeLoad()
  clearInterval(timer)
  timer = setInterval(tick, 15000)
}
function onVisible() {
  if (document.visibilityState === 'visible') tick()
}

watch(() => store.needsToken, (v) => { if (v) hasToken.value = !!getToken() })

onMounted(() => {
  captureTokenFromUrl()
  hasToken.value = !!getToken()
  document.addEventListener('visibilitychange', onVisible)
  start()
})
onBeforeUnmount(() => {
  clearInterval(timer)
  document.removeEventListener('visibilitychange', onVisible)
})
</script>

<style scoped>
.power-page { padding: 12px; max-width: 720px; margin: 0 auto; }
.mlt-banner { background: var(--mlt-tile); }
.power-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.gauge-card {
  display: flex; flex-direction: column; align-items: center;
  padding: 18px 8px 16px; min-height: 230px;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.25);
}
.gauge { position: relative; width: 100%; max-width: 230px; }
.gauge-svg { display: block; width: 100%; height: auto; overflow: visible; }
.track { fill: none; stroke: #1d3560; stroke-width: 20; }
.fill { fill: none; stroke-width: 20; transition: stroke-dasharray 0.6s ease; }
.band { fill: none; stroke-width: 20; }
.needle { transform-origin: 100px 100px; transition: transform 0.6s ease; }
.needle polygon, .needle circle { fill: #e8eefb; stroke: #0a1630; stroke-width: 1; }
.gauge-value {
  position: absolute; left: 0; right: 0; bottom: 0;
  text-align: center; font-size: clamp(26px, 8.4vw, 40px); font-weight: 300; color: #eef3fd; line-height: 1;
}
.house-value { font-size: clamp(22px, 6.8vw, 34px); }
.pct { font-size: 0.72em; margin-left: 2px; }
.card-label { margin-top: auto; padding-top: 14px; font-size: clamp(16px, 4.8vw, 22px); font-weight: 300; color: #e3eaf8; text-align: center; }
.card-sub { margin-top: 4px; min-height: 16px; font-size: 12px; color: var(--mlt-dim); text-align: center; max-width: 100%; }
.card-sub.wrap { white-space: normal; line-height: 1.3; }
.solar-body { flex: 1; display: flex; align-items: center; justify-content: center; width: 100%; min-height: 110px; }
.solar-row { gap: 10px; }
.panel-icon { width: clamp(34px, 11vw, 48px); height: auto; flex-shrink: 0; }
.solar-value { font-size: clamp(28px, 9vw, 44px); font-weight: 300; color: #eef3fd; white-space: nowrap; }
.solar-card.muted .panel-icon { opacity: 0.5; }
.link-card { text-decoration: none; color: inherit; }
.link-card:active { background: var(--mlt-tile); }
.link-text { margin-top: 8px; font-size: 12px; color: var(--mlt-dim); text-align: center; padding: 0 6px; }
.meter-card { grid-column: 1 / -1; min-height: auto; padding: 18px 16px 16px; }
.meter-body { display: flex; align-items: center; justify-content: center; width: 100%; padding: 6px 0 2px; }
.meter-row { gap: 10px; }
.meter-icon { font-size: clamp(32px, 9vw, 42px); flex-shrink: 0; }
.meter-value { font-size: clamp(28px, 8.5vw, 44px); font-weight: 300; color: #eef3fd; white-space: nowrap; }
.card-sub-muted { opacity: 0.78; font-size: 11px; }
@media (max-width: 340px) {
  .power-grid { gap: 8px; }
  .gauge-card { padding: 14px 4px 12px; }
}
</style>
