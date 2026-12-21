const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const usualYear = (m: number) => (m === 11 ? 2026 : 2027)
type DateParts = { y: number; m: number; d: number }
const parts = (s: string | null | undefined): DateParts | null => {
  const text = String(s || '').trim()
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text)
  if (iso) return { y: Number(iso[1]), m: Number(iso[2]) - 1, d: Number(iso[3]) }
  const m = /^([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4})\b)?/.exec(text)
  const mi = m ? MON.indexOf(m[1] ?? '') : -1
  if (!m || mi < 0) return null
  return { y: m[3] ? Number(m[3]) : usualYear(mi), m: mi, d: Number(m[2]) }
}
export const dv = (s: string | null | undefined) => {
  const p = parts(s)
  return p ? ((p.y - 2026) * 12 + p.m + 1) * 100 + p.d : 0
}
export const longDate = (s: string | null | undefined) => {
  const p = parts(s)
  return p ? `${MON[p.m]} ${p.d}, ${p.y}` : ''
}
export const toIso = (s: string | null | undefined) => {
  const p = parts(s)
  return p ? `${p.y}-${String(p.m + 1).padStart(2, '0')}-${String(p.d).padStart(2, '0')}` : ''
}
export const shortDate = (date: string | Date) => {
  const [y, m, d] = (typeof date === 'string' ? date.split('-').map(Number) : [date.getFullYear(), date.getMonth() + 1, date.getDate()]) as [number, number, number]
  return `${MON[m - 1]} ${d}` + (y === usualYear(m - 1) ? '' : `, ${y}`)
}
const t0 = Date.now()
export const nowTime = () => {
  const m = 8 * 60 + 55 + Math.floor((Date.now() - t0) / 60000)
  const h = Math.floor(m / 60) % 24
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
export const TODAY_SHORT = 'Jan 15'
export const dayOf = (s: string | null | undefined) => {
  const p = parts(s)
  return p ? Math.round((Date.UTC(p.y, p.m, p.d) - Date.UTC(2026, 11, 1)) / 864e5) + 1 : 0
}
