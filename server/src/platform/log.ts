import { Secret } from './config.ts'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'
export type LogFields = Record<string, unknown>
export type Log = {
  debug(event: string, fields?: LogFields): void
  info(event: string, fields?: LogFields): void
  warn(event: string, fields?: LogFields): void
  error(event: string, fields?: LogFields): void
  // A log that adds these fields to every line, such as { requestId }.
  child(fields: LogFields): Log
}

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }

// Codes, tokens, cookies, file contents and document bodies are never logged. A field with one of these names
// prints as [redacted] at any depth, and a Secret prints as [secret] wherever it sits.
const REDACTED_NAME = /^(code|token|cookie|cookies|password|secret|authorization|body|content|contents|text|slides|data)$|(Code|Token|Cookie|Secret|Password)$/

function clean(value: unknown, depth: number): unknown {
  if (value instanceof Secret) return '[secret]'
  if (value instanceof Error) return { name: value.name, message: value.message, stack: value.stack }
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'bigint') return value.toString()
  if (value === null || typeof value !== 'object') return value
  if (depth > 5) return '[deep]'
  if (Array.isArray(value)) return value.map(item => clean(item, depth + 1))
  const out: LogFields = {}
  for (const [key, item] of Object.entries(value)) out[key] = REDACTED_NAME.test(key) ? '[redacted]' : clean(item, depth + 1)
  return out
}

export type LogOptions = { level?: LogLevel; write?: (line: string) => void; now?: () => Date }

// One JSON line per event: {"time","level","event",...fields}.
export function createLog(options: LogOptions = {}, base: LogFields = {}): Log {
  const { level = 'info', write = line => process.stdout.write(line + '\n'), now = () => new Date() } = options
  const emit = (at: LogLevel) => (event: string, fields: LogFields = {}) => {
    if (ORDER[at] < ORDER[level]) return
    const line = clean({ ...base, ...fields }, 0) as LogFields
    write(JSON.stringify({ time: now().toISOString(), level: at, event, ...line }))
  }
  return {
    debug: emit('debug'),
    info: emit('info'),
    warn: emit('warn'),
    error: emit('error'),
    child: fields => createLog(options, { ...base, ...fields }),
  }
}
