const NAME = /^[a-z0-9_]{1,40}$/
const LENGTHS = { 300: 'five_hour', 10080: 'seven_day' }

const isoOf = value => {
  const at = new Date(value ?? NaN)
  return Number.isFinite(at.getTime()) ? at.toISOString() : null
}

export function soundLimit(value) {
  if (!value || typeof value !== 'object') return null
  const { window, resetsAt } = value
  const at = typeof resetsAt === 'string' ? isoOf(resetsAt) : null
  return { ...(typeof window === 'string' && NAME.test(window) && { window }), ...(at && { resetsAt: at }) }
}

const shareOf = percent => (typeof percent === 'number' && Number.isFinite(percent) ? Math.min(100, Math.max(0, Math.round(percent))) : null)
const windowOf = (window, full, seconds, percent) => ({ full, used: shareOf(percent), ...soundLimit({ window, resetsAt: typeof seconds === 'number' ? isoOf(seconds * 1000) : null }) })

function claudeWindow(name, said) {
  const share = said?.utilization ?? (said?.status === 'rejected' ? 1 : null)
  return windowOf(name, false, said?.resetsAt, typeof share === 'number' ? share * 100 : null)
}

export function claudeLimits(info) {
  const reached = info?.status === 'rejected' && info.isUsingOverage !== true
  const all = Object.entries(info?.unifiedWindows ?? {}).map(([name, window]) => claudeWindow(name, window))
  return { reached, windows: [windowOf(info?.rateLimitType, reached, info?.resetsAt)], said: all.length ? all : [claudeWindow(info?.rateLimitType, info)] }
}

export function codexLimits(answer) {
  const { primary, secondary, rateLimitReachedType } = answer?.rateLimits ?? {}
  const windows = [primary, secondary].filter(Boolean).map(({ usedPercent, windowDurationMins: minutes, resetsAt }) =>
    windowOf(LENGTHS[minutes] ?? (minutes > 0 ? `${minutes}_minutes` : null), usedPercent >= 100, resetsAt, usedPercent))
  return { reached: !!rateLimitReachedType || answer?.ordinaryUsageAllowed === false, windows }
}

export const grokLimits = said => ({ reached: /\bstatus (?:402|429)\b|"http_status": ?(?:402|429)\b/.test(said), windows: [] })

export function windowsUsed({ reached, windows, said = windows }) {
  const stops = reached ? windows.filter(({ window, full }) => full && window) : []
  const known = new Set(said.map(({ window }) => window))
  return [...said, ...stops.filter(({ window }) => !known.has(window)).map(stop => ({ ...stop, used: stop.used ?? 100 }))]
    .filter(({ window, used }) => window && window !== 'overage' && used !== null)
    .map(({ window, used, resetsAt = null }) => ({ window, used, resetsAt, ...(stops.some(stop => stop.window === window) && { reached: true }) }))
}

export function limitOf(reading) {
  if (!reading?.reached) return null
  const [last] = reading.windows.filter(window => window.full).sort((a, b) => (b.resetsAt ?? '').localeCompare(a.resetsAt ?? ''))
  return soundLimit(last ?? {})
}

export const limitFields = limit => limit ? { reason: 'plan_limit', limit } : {}

export const QUESTION = 'LEGAN_QUESTION:'
const AROUND = `[\\s*_\`"'“”‘’()\\[\\].]*`
const NOTHING_ASKED = new RegExp(`^${AROUND}${QUESTION}${AROUND}(?:none|no questions?|n/a|không|không có(?: câu hỏi)?)?${AROUND}$`, 'iu')

export function withoutNoQuestion(text) {
  const lines = text.split('\n')
  const kept = lines.filter(line => !NOTHING_ASKED.test(line.normalize('NFC')))
  return kept.length === lines.length ? text : kept.join('\n').trim()
}

export function createEnding(onLimits = () => {}) {
  let end = null
  let trouble = null
  let limits = null
  return {
    take(event) {
      if (event.type === 'limits') {
        limits = event
        onLimits(event)
      }
      else if (event.type === 'trouble') trouble = event
      else if (event.type === 'done' || event.type === 'failed') {
        if (event.type === 'done') event.text = withoutNoQuestion(event.text)
        end ??= event
      }
      else return false
      return true
    },
    get outcome() { return end ?? (trouble && { ...trouble, type: 'failed' }) },
    get limit() { return limitOf(limits) },
  }
}
