import { defineStore } from 'pinia'
import { api, AuthError } from '@/services/api.js'

const pad = (n) => String(n).padStart(2, '0')
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

const SOLAR_STALE_MS = 10 * 60 * 1000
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
      try {
        this.device = await api({ action: 'device' })
      } catch (e) {
        if (e instanceof AuthError) this.needsToken = true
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
