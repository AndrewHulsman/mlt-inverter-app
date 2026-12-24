// Hourly split of the house load into the part fed by city power and the rest, fed by the battery.
// Uses the selected day's 10-minute history (action=history). Each sample counts as 1/6 hour, the same
// as the hourly kWh Consumption chart. City part = city power (acSrcP), never more than the house load
// (acLoadP); negative city readings are treated as 0. Battery (mostly solar) = house load - city part.
export function hourlySourceSplit(history) {
  if (!history || !Array.isArray(history.rows) || !Array.isArray(history.fields)) return null
  const iLoad = history.fields.indexOf('acLoadP')
  const iSrc = history.fields.indexOf('acSrcP')
  if (iLoad < 0 || iSrc < 0) return null
  const city = new Array(24).fill(0)
  const battery = new Array(24).fill(0)
  let samples = 0
  for (const r of history.rows) {
    const h = parseInt(String(r[0]).slice(11, 13), 10)
    if (!Number.isFinite(h) || h < 0 || h > 23) continue
    const load = Math.max(0, Number(r[iLoad]) || 0)
    const src = Math.max(0, Number(r[iSrc]) || 0)
    const c = Math.min(load, src)
    city[h] += c / 6
    battery[h] += (load - c) / 6
    samples++
  }
  if (!samples) return null
  const round = (a) => a.map((v) => Math.round(v * 100) / 100)
  const sum = (a) => Math.round(a.reduce((x, y) => x + y, 0) * 100) / 100
  return {
    labels: Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')),
    cityKwh: round(city),
    batteryKwh: round(battery),
    totalCityKwh: sum(city),
    totalBatteryKwh: sum(battery),
  }
}
