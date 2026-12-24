import { defineStore } from 'pinia'
import { api, AuthError } from '@/services/api.js'

const pad = (n) => String(n).padStart(2, '0')
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

const SOLAR_STALE_MS = 10 * 60 * 1000
// House Load Meter: a separate running total that starts on 24 Dec 2026 and never resets at year end.
// It is always derived from the portal's daily load records from METER_START onward (the same on every device).
// localStorage only caches finished days/months and the last shown total, for speed.
const METER_START = '2026-12-24'
const METER_START_MONTH = '2026-12-01'
const METER_CACHE_KEY = 'mlt_load_meter_since_20261224_v1'
const LIFETIME_REFRESH_MS = 10 * 60 * 1000

// The inverter and the user are in SAST (UTC+2, no daylight saving), same as the proxy's todaySAST().
const sastToday = () => new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10)
const addDaysYmd = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const nextMonthStart = (s) => { const d = new Date(s.slice(0, 7) + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10) }

function readMeterCache() {
  try {
    const p = JSON.parse(localStorage.getItem(METER_CACHE_KEY) || '{}')
    return {
      days: p && typeof p.days === 'object' && p.days ? p.days : {},
      months: p && typeof p.months === 'object' && p.months ? p.months : {},
      display: p && p.display && Number.isFinite(p.display.totalKwh) ? p.display : null,
    }
  } catch {
    return { days: {}, months: {}, display: null }
  }
}
function writeMeterCache(c) {
  try { localStorage.setItem(METER_CACHE_KEY, JSON.stringify(c)) } catch {}
}
const STAGE_NAMES = { bulk: 'Bulk', absorption: 'Absorption', float: 'Float', off: 'Off', external_control: 'External control', fault: 'Fault' }

// Turns the mlt-proxy solar response into what the Solar tile shows.
// Never shows numbers older than 10 minutes.
function solarView(res, fetchedAt) {
  const waiting = (message, state = 'waiting') => ({ kw: null, todayKwh: null, stage: '', state, message })
  if (!res || !res.latest) return waiting('Waiting for Victron reader')
  const sinceFetch = fetchedAt ? Math.max(0, Date.now() - fetchedAt) : 0
  const latestAge = (res.latest.ageSeconds ?? 1e9) * 1000 + sinceFetch
  if (latestAge > SOLAR_STALE_MS) return waiting('Solar data stale', 'stale')
  const r = res.reading
  const readingAge = r ? (r.ageSeconds ?? 1e9) * 1000 + sinceFetch : Infinity
  if (res.latest.status === 'ok' && r && readingAge <= SOLAR_STALE_MS) {
    const cs = r.chargeState || ''
    const stage = STAGE_NAMES[cs] || (cs ? cs.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : '')
    return { kw: r.kw, todayKwh: r.todayKwh, stage, state: 'live', message: '', recordedAt: r.recordedAt }
  }
  if (res.latest.status === 'error') return waiting('Victron reader problem', 'stale')
  return waiting('Charger not broadcasting', 'night')
}

export const useInverterStore = defineStore('inverter', {
  state: () => ({
    live: null,
    device: null,
    liveError: '',
    liveLoading: false,
    lastOk: null,
    needsToken: false,
    period: 'day', // day | week | month | year
    anchor: ymd(new Date()),
    energy: null,
    energyLoading: false,
    energyError: '',
    history: null,
    historyLoading: false,
    // Victron SmartSolar MPPT readings from the Pi Bluetooth reader (via mlt-proxy action=solar).
    // solarRaw is the last response; solarFetchedAt is when it arrived (ms). See getter solar.
    solarRaw: null,
    solarFetchedAt: null,
    solarClock: 0, // bumped on every poll so the getter re-checks staleness
    // House Load Meter: portal daily load kWh from 24 Dec 2026 (incl. today so far) onward;
    // keeps accumulating across year ends. See loadLifetimeLoad.
    lifetimeLoad: null,
    lifetimeLoadLoading: false,
    lifetimeLoadError: '',
  }),

  getters: {
    solar(state) {
      void state.solarClock
      return solarView(state.solarRaw, state.solarFetchedAt)
    },
    periodLabel(state) {
      const d = new Date(state.anchor + 'T00:00:00')
      if (state.period === 'day') return d.toLocaleDateString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
      if (state.period === 'week' && state.energy) return `${state.energy.from} to ${state.energy.to}`
      if (state.period === 'month') return d.toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' })
      if (state.period === 'year') return String(d.getFullYear())
      return state.anchor
    },
    isCurrent(state) {
      const now = new Date(), a = new Date(state.anchor + 'T00:00:00')
      if (state.period === 'day') return ymd(now) === state.anchor
      if (state.period === 'month') return now.getFullYear() === a.getFullYear() && now.getMonth() === a.getMonth()
      if (state.period === 'year') return now.getFullYear() === a.getFullYear()
      return state.energy ? ymd(now) <= state.energy.to : true
    },
  },

  actions: {
    handleError(e, field) {
      if (e instanceof AuthError) this.needsToken = true
      this[field] = e.name === 'AbortError' ? 'The inverter portal took too long to answer' : e.message
    },

    async loadLive() {
      if (this.liveLoading) return
      this.liveLoading = true
      try {
        this.live = await api({ action: 'live' })
        this.liveError = ''
        this.lastOk = new Date()
        this.needsToken = false
      } catch (e) {
        this.handleError(e, 'liveError')
      } finally {
        this.liveLoading = false
      }
    },

    async loadSolar() {
      if (this._solarLoading) return
      this._solarLoading = true
      try {
        const res = await api({ action: 'solar' }, { timeoutMs: 20000 })
        this.solarRaw = res
        this.solarFetchedAt = Date.now()
      } catch (e) {
        if (e instanceof AuthError) this.needsToken = true
        // otherwise keep the last response; the getter marks it stale once it is old
        if (!this.solarRaw) this.solarRaw = { latest: null }
      } finally {
        this._solarLoading = false
        this.solarClock++
      }
    },

    async loadDevice() {
      if (this._devicePromise) return this._devicePromise
      this._devicePromise = (async () => {
        try {
          this.device = await api({ action: 'device' })
        } catch (e) {
          if (e instanceof AuthError) this.needsToken = true
        } finally {
          this._devicePromise = null
        }
      })()
      return this._devicePromise
    },

    async loadLifetimeLoad({ force = false } = {}) {
      if (this.lifetimeLoadLoading) return
      if (!force && this.lifetimeLoad && !this.lifetimeLoad.fromCache && Date.now() - this.lifetimeLoad.updatedAt < LIFETIME_REFRESH_MS) return
      this.lifetimeLoadLoading = true
      this.lifetimeLoadError = ''
      const cache = readMeterCache()
      // Display cache only: show the last total straight away while the portal figures are fetched.
      if (!this.lifetimeLoad && cache.display) {
        this.lifetimeLoad = { totalKwh: cache.display.totalKwh, sinceDate: METER_START, updatedAt: 0, fromCache: true }
      }
      try {
        const today = sastToday()
        // A day is only cached once it is at least two days old, so a late-logged daily row is re-read first.
        const settledThrough = addDaysYmd(today, -2)
        const jobs = []
        if (today >= METER_START) {
          // Start month (Dec 2026): one day request per day from 24 Dec, so nothing before the start is fetched.
          const lastStartDay = today < '2026-12-31' ? today : '2026-12-31'
          for (let d = METER_START; d <= lastStartDay; d = addDaysYmd(d, 1)) jobs.push({ kind: 'day', key: d })
          // Later months: whole-month daily records (all after the start date).
          for (let mth = nextMonthStart(METER_START_MONTH); mth <= today; mth = nextMonthStart(mth)) {
            const end = addDaysYmd(nextMonthStart(mth), -1)
            jobs.push({ kind: 'month', key: mth, settled: end <= settledThrough })
          }
        }
        const values = await Promise.all(jobs.map(async (j) => {
          if (j.kind === 'day') {
            const settled = j.key <= settledThrough
            if (settled && Number.isFinite(cache.days[j.key])) return cache.days[j.key]
            const res = await api({ action: 'energy', period: 'day', date: j.key })
            const kwh = Number(res?.totalLoadKwh)
            if (!Number.isFinite(kwh)) throw new Error('Missing load total for ' + j.key)
            if (settled) cache.days[j.key] = kwh
            return kwh
          }
          if (j.settled && Number.isFinite(cache.months[j.key])) return cache.months[j.key]
          const res = await api({ action: 'energy', period: 'month', date: j.key })
          const kwh = Number(res?.totalLoadKwh)
          if (!Number.isFinite(kwh)) throw new Error('Missing load total for ' + j.key.slice(0, 7))
          if (j.settled) cache.months[j.key] = kwh
          return kwh
        }))
        const total = Math.round(values.reduce((sum, v) => sum + v, 0) * 10) / 10
        cache.display = { totalKwh: total, savedAt: Date.now() }
        writeMeterCache(cache)
        this.lifetimeLoad = { totalKwh: total, sinceDate: METER_START, updatedAt: Date.now(), fromCache: false }
      } catch (e) {
        this.handleError(e, 'lifetimeLoadError')
      } finally {
        this.lifetimeLoadLoading = false
      }
    },

    async loadEnergy() {
      this.energyLoading = true
      this.energyError = ''
      const key = this.period + this.anchor
      this._energyKey = key
      try {
        const res = await api({ action: 'energy', period: this.period, date: this.anchor })
        if (this._energyKey === key) this.energy = res
      } catch (e) {
        if (this._energyKey === key) this.handleError(e, 'energyError')
      } finally {
        if (this._energyKey === key) this.energyLoading = false
      }
      if (this.period === 'day') this.loadHistory()
    },

    async loadHistory() {
      this.historyLoading = true
      const date = this.anchor
      try {
        const res = await api({ action: 'history', date, days: 1 })
        if (this.anchor === date) this.history = res
      } catch {
        if (this.anchor === date) this.history = null
      } finally {
        this.historyLoading = false
      }
    },

    setPeriod(p) {
      this.period = p
      this.anchor = ymd(new Date())
      this.energy = null
      this.loadEnergy()
    },

    step(dir) {
      const d = new Date(this.anchor + 'T00:00:00')
      if (this.period === 'day') d.setDate(d.getDate() + dir)
      else if (this.period === 'week') d.setDate(d.getDate() + 7 * dir)
      else if (this.period === 'month') { d.setDate(1); d.setMonth(d.getMonth() + dir) }
      else d.setFullYear(d.getFullYear() + dir)
      if (ymd(d) > ymd(new Date())) return
      this.anchor = ymd(d)
      this.loadEnergy()
    },
  },
})
