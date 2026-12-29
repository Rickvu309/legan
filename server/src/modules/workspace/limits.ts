export const LIMITS: {
  storedBytes: (text: string, stopAt?: number) => number
  recordBytes: number
  recordLevels: number
  titleChars: number
  mutationsPerBatch: number
  requestBytes: number
  partBytes: number
  answeredInFull: number
  answerBytes: number
  changesPerRead: number
  changesSince: number
  bytesSince: number
  heartbeatMs: number
} = {
  storedBytes,
  recordBytes: 1_000_000,
  recordLevels: 100,
  titleChars: 500,
  mutationsPerBatch: 500,
  requestBytes: 8_000_000,
  partBytes: 25_000_000,
  answeredInFull: 100,
  answerBytes: 100_000_000,
  changesPerRead: 1000,
  changesSince: 5000,
  bytesSince: 4_000_000,
  heartbeatMs: 15_000,
}

function digit(text: string, at: number): boolean {
  const code = text.charCodeAt(at)
  return code >= 48 && code <= 57
}

function storedBytes(text: string, stopAt = Infinity): number {
  let bytes = Buffer.byteLength(text)
  if (bytes > stopAt) return bytes
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') {
      while (text[++i] !== '"') if (text[i] === '\\') i++
      continue
    }
    if (text[i] !== 'e' || (text[i + 1] !== '+' && text[i + 1] !== '-')) continue
    let start = i - 1
    while (digit(text, start - 1)) start--
    const fraction = text[start - 1] === '.' ? i - start : 0
    let end = i + 2
    while (digit(text, end)) end++
    const exponent = Number(text.slice(i + 1, end))
    const written = exponent > 0 ? 1 + exponent : 2 - exponent + fraction
    const compact = 1 + (fraction ? 1 + fraction : 0) + (end - i)
    bytes += written - compact
    if (bytes > stopAt) return bytes
    i = end - 1
  }
  return bytes
}

export function recordTooLarge(data: Record<string, unknown>, current: Record<string, unknown> | null = null): boolean {
  const text = JSON.stringify(data)
  if (storedBytes(text, LIMITS.recordBytes) <= LIMITS.recordBytes) return false
  if (!current) return true
  const previous = storedBytes(JSON.stringify(current))
  return previous <= LIMITS.recordBytes || storedBytes(text, previous) > previous
}
