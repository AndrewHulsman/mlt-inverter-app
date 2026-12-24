<template>
  <q-page class="q-pa-sm q-gutter-y-sm" style="max-width: 640px; margin: 0 auto">
    <q-banner v-if="store.liveError" dense rounded class="mlt-banner text-white">
      <template #avatar><q-icon name="warning" color="warning" /></template>
      {{ store.liveError }}
      <template v-if="store.live"> · showing values from {{ updatedText }}</template>
    </q-banner>

    <!-- power flow -->
    <div class="mlt-card q-pa-sm">
      <div v-if="!store.live" class="flex flex-center" style="height: 320px">
        <div class="column items-center text-dim">
          <q-spinner-dots color="primary" size="40px" />
          <div class="q-mt-sm">Connecting to the inverter…</div>
        </div>
      </div>
      <PowerFlow v-else :live="store.live" :solar="store.solar" />
    </div>

    <!-- status chips -->
    <div v-if="store.live" class="mlt-card q-pa-sm">
      <div class="row q-col-gutter-sm">
        <div v-for="s in stats" :key="s.label" class="col-6">
          <div class="stat">
            <q-icon :name="s.icon" color="primary" size="18px" class="q-mr-xs" />
            <span class="text-dim">{{ s.label }}</span>
            <div class="text-white mono">{{ s.value }}</div>
          </div>
        </div>
      </div>
    </div>

    <!-- kWh chart -->
    <div class="mlt-card q-pa-sm">
      <div class="row items-center no-wrap">
        <div class="text-subtitle1 text-weight-bold col">kWh {{ store.energy?.hasSolar ? 'Production' : 'Consumption' }}</div>
        <q-btn-toggle
          v-model="period"
          dense no-caps unelevated toggle-color="primary" toggle-text-color="dark" color="secondary" text-color="grey-5"
          :options="[
            { label: 'Day', value: 'day' },
            { label: 'Week', value: 'week' },
            { label: 'Month', value: 'month' },
            { label: 'Year', value: 'year' },
          ]"
        />
      </div>
      <div class="row items-center justify-between q-my-xs">
        <q-btn flat round dense icon="chevron_left" color="primary" @click="store.step(-1)" />
        <div class="text-center">
          <div class="text-body2">{{ store.periodLabel }}</div>
          <div v-if="store.energy" class="text-caption text-dim">
            Load {{ store.energy.totalLoadKwh }} kWh
            <template v-if="store.energy.hasSolar"> · Solar {{ store.energy.totalSolarKwh }} kWh</template>
          </div>
        </div>
        <q-btn flat round dense icon="chevron_right" color="primary" :disable="store.isCurrent" @click="store.step(1)" />
      </div>
      <div style="position: relative; min-height: 200px">
        <BarChart v-if="store.energy" :labels="store.energy.labels" :series="barSeries" />
        <q-inner-loading :showing="store.energyLoading" color="primary" dark />
        <div v-if="store.energyError && !store.energyLoading" class="text-negative text-caption">{{ store.energyError }}</div>
      </div>
    </div>

    <!-- hourly split of the house consumption into City and Battery (mostly solar); Day view only -->
    <div class="mlt-card q-pa-sm">
      <div class="text-subtitle1 text-weight-bold">kWh Consumption by source</div>
      <template v-if="store.period === 'day'">
        <div class="text-caption text-dim q-my-xs">
          {{ store.periodLabel }}
          <template v-if="split"> · City {{ split.totalCityKwh }} kWh · Battery (mostly solar) {{ split.totalBatteryKwh }} kWh</template>
        </div>
        <div style="position: relative; min-height: 200px">
          <StackedBarChart v-if="split" :labels="split.labels" :series="splitSeries" />
          <div v-else-if="!store.historyLoading" class="text-dim text-caption q-pa-md">No data for this day.</div>
          <q-inner-loading :showing="store.historyLoading" color="primary" dark />
        </div>
      </template>
      <div v-else class="text-dim text-caption q-pa-sm">Available for the Day view. Choose Day above to see each hour split into City and Battery (mostly solar).</div>
    </div>

    <!-- power / SoC for the selected day -->
    <div v-if="store.period === 'day'" class="mlt-card q-pa-sm">
      <div class="text-subtitle1 text-weight-bold">Power &amp; battery</div>
      <div style="position: relative; min-height: 200px">
        <LineChart v-if="store.history && store.history.rows.length" :history="store.history" />
        <div v-else-if="!store.historyLoading" class="text-dim text-caption q-pa-md">No data for this day.</div>
        <q-inner-loading :showing="store.historyLoading" color="primary" dark />
      </div>
    </div>

    <div class="text-center text-caption text-dim q-pb-md">
      Data from the MLT portal · Andrew Hulsman · UIN {{ store.device?.uin || '…' }}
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
import PowerFlow from '@/components/PowerFlow.vue'
import BarChart from '@/components/BarChart.vue'
import LineChart from '@/components/LineChart.vue'
import StackedBarChart from '@/components/StackedBarChart.vue'
import { hourlySourceSplit } from '@/services/sourceSplit.js'

const props = defineProps({ tokenDialog: Boolean })
const emit = defineEmits(['close-token'])
const store = useInverterStore()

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

const period = computed({ get: () => store.period, set: (p) => store.setPeriod(p) })

const updatedText = computed(() => {
  if (!store.lastOk) return '—'
  const t = store.live?.deviceTime
  return t ? `${t} (inverter time)` : store.lastOk.toLocaleTimeString('en-ZA')
})

const stats = computed(() => {
  const l = store.live
  return [
    { icon: 'settings_power', label: 'Mode', value: l.inverter.mode || '—' },
    { icon: 'battery_charging_full', label: 'Charge stage', value: l.battery.stage || '—' },
    { icon: 'electrical_services', label: l.source.type === 'Generator' ? 'Generator' : 'City power', value: l.source.ok ? `${l.source.voltage ?? '—'} V · ${l.source.hz ?? '—'} Hz` : 'Not OK' },
    { icon: 'thermostat', label: 'Heatsink', value: l.inverter.heatsinkC !== null ? `${l.inverter.heatsinkC} °C` : '—' },
    { icon: 'battery_std', label: `Battery (${l.battery.bms || 'BMS'})`, value: `${l.battery.voltage ?? '—'} V · ${l.battery.amps ?? '—'} A` },
    { icon: 'info', label: 'Battery status', value: l.battery.status || '—' },
  ]
})

const barSeries = computed(() => {
  const e = store.energy
  const s = [{ name: 'Load', values: e.loadKwh, color: '#38bdf8' }]
  if (e.hasSolar) s.push({ name: 'Solar', values: e.solarKwh, color: '#fbbf24' })
  return s
})

// history is kept from the previous day while a new day loads; only use it for the selected day
const split = computed(() => {
  const h = store.history
  if (store.period !== 'day' || !h || h.from !== store.anchor) return null
  return hourlySourceSplit(h)
})
const splitSeries = computed(() => split.value ? [
  { name: 'City', values: split.value.cityKwh, color: '#cbd5e1' },
  { name: 'Battery (mostly solar)', values: split.value.batteryKwh, color: '#fbbf24' },
] : [])

let timer = null
function tick() {
  if (document.visibilityState === 'visible') {
    store.loadLive()
    store.loadSolar()
  }
}
function start() {
  if (!getToken()) return
  store.loadLive()
  store.loadSolar()
  store.loadDevice()
  store.loadEnergy()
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
.mlt-banner { background: var(--mlt-tile); }
.stat { background: var(--mlt-tile); border: 1px solid var(--mlt-tile-border); border-radius: 10px; padding: 8px 10px; font-size: 12px; }
.stat .text-white { font-size: 15px; margin-top: 2px; }
</style>
