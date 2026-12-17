const dayFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })

export const nowIso = () => new Date().toISOString()

export const fromServer = entry => typeof entry?.issue === 'string'

export function placeByTime(list, entry) {
  if (!entry.at) return [...list, entry]
  const at = list.findIndex(x => x.at && x.at > entry.at)
  return at < 0 ? [...list, entry] : [...list.slice(0, at), entry, ...list.slice(at)]
}

export function feedTime(entry, now = new Date()) {
  if (entry.time || !entry.at) return entry.time ?? ''
  const when = new Date(entry.at)
  if (Number.isNaN(when.getTime())) return ''
  const sameDay = when.toDateString() === now.toDateString()
  return sameDay ? timeFmt.format(when) : `${dayFmt.format(when)}, ${timeFmt.format(when)}`
}
