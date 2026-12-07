import { defineStore } from 'pinia'
import { api, AuthError } from '@/services/api.js'

const pad = (n) => String(n).padStart(2, '0')
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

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
    // Victron SmartSolar MPPT readings from the Pi Bluetooth reader.
    // Null until that reader is set up. Expected shape: { kw, todayKwh, stage }.
    solar: null,
  }),

  getters: {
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
