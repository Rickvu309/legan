const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const dv = s => {
  if (!s) return 0
  const m = MON.indexOf(String(s).slice(0, 3))
  return (m === 11 ? 12 : 13 + m) * 100 + (parseInt(String(s).slice(4)) || 0)
}
export const longDate = s => (s ? s + ', ' + (String(s).startsWith('Dec') ? 2026 : 2027) : '')
export const toIso = s => {
  const m = MON.indexOf(String(s).slice(0, 3)), d = parseInt(String(s).slice(4))
  if (m < 0 || !d) return ''
  return `${m === 11 ? 2026 : 2027}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}
export const shortDate = date => MON[date.getMonth()] + ' ' + date.getDate()
const t0 = Date.now()
export const nowTime = () => {
  const m = 8 * 60 + 55 + Math.floor((Date.now() - t0) / 60000)
  const h = Math.floor(m / 60) % 24
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
export const TODAY_SHORT = 'Jan 15'
const MONTH_DAYS = [31, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30]
export const dayOf = s => {
  const v = dv(s)
  if (!v) return 0
  const k = Math.floor(v / 100) === 12 ? 0 : Math.floor(v / 100) - 12
  return MONTH_DAYS.slice(0, k).reduce((a, b) => a + b, 0) + (v % 100)
}
