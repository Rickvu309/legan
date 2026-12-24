const SHOWN = 3
const LONGEST = 300
const NOISE = /Using SSH key/
const FAULT = /\b(error|errno|fatal|panic|fail(ed|ure|s)?|refused|denied|cannot|can't|could not|unable|not found|no such|invalid|missing|unknown|closed|killed|terminated|disconnected|lost|reset|timed out|timeout|out of memory)\b/i
const QUOTES_ROWS = /^(\S+: )?(detail|context|statement|query|hint|line \d+|where)\s*:/i
const STARTS_ANEW = /^(\S+: )?(error|fatal|panic|warning|notice)\b/i
const SAFE_LONG = /^(acct_[0-9A-Z]{26}|legan-\d{8}T\d{6}Z)$/
const NAME = /^"[a-z][a-z0-9]*(_[a-z0-9]+)+"$/
const HIDDEN = '[hidden]'
const ADDRESS = '[address]'

const looksSecret = text => !SAFE_LONG.test(text) && /\d/.test(text) && (/[A-Za-z]/.test(text) ? text.length >= 20 || (text.length >= 10 && /[a-z]/.test(text) && /[A-Z]/.test(text)) : text.length >= 20)

export function withoutSecrets(text) {
  return text
    .replaceAll(/[\p{Cc}\s]+/gu, ' ')
    .trim()
    .replaceAll(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, ADDRESS)
    .replaceAll(/[^\s"'<>@]+@[^\s"'<>@]+/g, ADDRESS)
    .replaceAll(/\bauthorization\b.*/gi, `authorization ${HIDDEN}`)
    .replaceAll(/\b(bearer|basic)\s+\S+/gi, `$1 ${HIDDEN}`)
    .replaceAll(/([\w-]*(?:password|passwd|pwd|secret|token|key|cookie|credential|session)[\w-]*)\s*[=:]\s*("[^"]*"|'[^']*'|\S+)/gi, `$1=${HIDDEN}`)
    .replaceAll(/\b\d{6,}:[\w-]{20,}/g, HIDDEN)
    .replaceAll(/\b(sk|pk|rk|whsec|gh[a-z]|xox[a-z]|re)[-_][\w-]{6,}/g, HIDDEN)
    .replaceAll(/"[^"]*"?/g, quoted => (NAME.test(quoted) ? quoted : HIDDEN))
    .replaceAll(/“[^”]*”?|`[^`]*`?|(?<!\w)'[^']*'(?!\w)/g, HIDDEN)
    .replaceAll(/(?<![\w.])(?:~|\/(?:home|Users|root))\/\S*/g, '[path]')
    .replaceAll(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, ADDRESS)
    .replaceAll(/(?<![\w:])(?=[0-9a-f:]*[0-9a-f]*:[0-9a-f:]*:)[0-9a-f:]{6,}(?![\w:])/gi, ADDRESS)
    .replaceAll(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|app|dev|io|internal|local|vn)\b(?::\d+)?/gi, ADDRESS)
    .replaceAll(/[\w+/=-]+/g, word => (looksSecret(word) ? HIDDEN : word))
}

function readable(line) {
  if (line.startsWith('{')) {
    try {
      const { level, event } = JSON.parse(line)
      return /^[a-z]+$/.test(level) && /^[a-z0-9_.]+$/.test(event) ? `log ${level} ${event}` : null
    } catch {
      return null
    }
  }
  if (!FAULT.test(line)) return null
  const text = withoutSecrets(line)
  return text.length > LONGEST ? `${text.slice(0, LONGEST)}…` : text
}

export function lastSaid(...outputs) {
  const shown = []
  let hidden = 0
  for (const output of outputs) {
    let quoting = false
    for (const line of output.split(/[\r\n]+/).map(one => one.trim())) {
      if (!line || NOISE.test(line)) continue
      quoting = QUOTES_ROWS.test(line) || (quoting && !STARTS_ANEW.test(line))
      const text = quoting ? null : readable(line)
      if (text) shown.push(text)
      else hidden++
    }
  }
  if (!shown.length) return hidden ? ` and wrote ${hidden} line${hidden === 1 ? '' : 's'} that ${hidden === 1 ? 'is' : 'are'} not shown, because they may hold personal data` : ' and wrote no message'
  return `: ${shown.slice(-SHOWN).join(' | ')}${hidden ? ` (${hidden} other line${hidden === 1 ? '' : 's'} not shown)` : ''}`
}
