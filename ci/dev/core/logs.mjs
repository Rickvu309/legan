import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs'

const SECRETS = [
  [/(__Host-legan_session=)[^;\s"']+/g, '$1<redacted>'],
  [/([?&](?:token|code|key)=)[^&\s"']+/gi, '$1<redacted>'],
  [/("[\w-]*(?:code|token|cookie|secret|password|authorization|key)[\w-]*"\s*:\s*)"[^"]*"/gi, '$1"<redacted>"'],
  [/\b(cookie|authorization|set-cookie):\s*\S.*$/gim, '$1: <redacted>'],
  [/(\/\/[^:/\s@]+:)[^@\s/]+@/g, '$1<redacted>@'],
  [/\b\d{6,}:[A-Za-z0-9_-]{20,}/g, '<redacted>'],
  [/\b[A-Za-z0-9_-]{43}\b/g, '<redacted>'],
  [/\b\d{6}\b/g, '<redacted>'],
]

export const redact = text => SECRETS.reduce((out, [pattern, to]) => out.replace(pattern, to), text)

export const sizeOf = file => (existsSync(file) ? statSync(file).size : 0)

export function tail(file, from = 0, count = 15) {
  if (!existsSync(file)) return '  (no log was written)'
  const end = statSync(file).size
  const start = Math.max(from, end - 65_536)
  const bytes = Buffer.alloc(Math.max(0, end - start))
  const fd = openSync(file, 'r')
  try {
    readSync(fd, bytes, 0, bytes.length, start)
  } finally {
    closeSync(fd)
  }
  const lines = bytes.toString('utf8').replace(/\x1b\[[0-9;]*m/g, '').split('\n').map(line => line.trimEnd()).filter(Boolean).slice(-count)
  return lines.length ? lines.map(line => `  ${redact(line).slice(0, 300)}`).join('\n') : '  (the log is empty for this run)'
}
