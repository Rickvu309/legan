const BEFORE = new Set(['$', '£', '€', '¥'])
const ATTACHED = /^(?:[%‰°]|[kKMB]$)/

const literal = (text: string) => text.split(/(["\\])/).filter(Boolean).map(p => (p === '"' || p === '\\' ? `\\${p}` : `"${p}"`)).join('')

export function chartValueFormat(value: number, unit: string): string {
  const decimals = /\.(\d*?)0*$/.exec(Math.abs(value).toFixed(3))?.[1]?.length ?? 0
  const number = decimals ? `#,##0.${'0'.repeat(decimals)}` : '#,##0'
  const u = unit.trim()
  if (!u) return number
  if (BEFORE.has(u)) return literal(u) + number
  return number + literal(ATTACHED.test(u) ? u : `\u00a0${u}`)
}
