export const withRow = (rows, index, row) => rows.map((r, i) => i === index ? row : r)
export const withoutRow = (rows, index) => rows.filter((_, i) => i !== index)
export const withRowAt = (rows, index, row) => [...rows.slice(0, index), row, ...rows.slice(index)]

export function movedRow(rows, from, to) {
  const next = [...rows]
  const [row] = next.splice(from, 1)
  next.splice(to, 0, row)
  return next
}

const count = (text, mark) => text.split(mark).length - 1

function decimalMark(digits, locale) {
  const dots = count(digits, '.')
  const commas = count(digits, ',')
  if (dots && commas) return digits.lastIndexOf('.') > digits.lastIndexOf(',') ? '.' : ','
  if (!dots && !commas) return null
  const mark = dots ? '.' : ','
  if (dots + commas > 1) return null
  const [whole, part] = digits.split(mark)
  if (/^[1-9]\d{0,2}$/.test(whole.replace('-', '')) && part.length === 3) return mark === (locale.startsWith('en') ? '.' : ',') ? mark : null
  return mark
}

export function numberFrom(text, locale = 'vi-VN') {
  const digits = String(text).replace(/[\s\u00a0\u202f]/g, '')
  if (!/^-?[\d.,]*\d[\d.,]*$/.test(digits)) return null
  const decimal = decimalMark(digits, locale)
  const [whole, part = ''] = decimal ? digits.split(decimal) : [digits]
  if (part.includes('.') || part.includes(',')) return null
  const groups = whole.replace('-', '').split(/[.,]/)
  if (groups.length > 1 && (!/^\d{1,3}$/.test(groups[0]) || groups.slice(1).some(g => !/^\d{3}$/.test(g)))) return null
  const value = Number((whole.startsWith('-') ? '-' : '') + groups.join('') + (part ? '.' + part : ''))
  return Number.isFinite(value) ? value : null
}

export const numberText = (value, locale = 'vi-VN') => value.toLocaleString(locale, { useGrouping: false, maximumFractionDigits: 20 })
