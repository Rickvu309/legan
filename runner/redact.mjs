import { homedir } from 'node:os'
import { sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const MARK = '[redacted]'
const SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:(?:\r?\n|\\n)[ +-]?(?:[A-Za-z0-9+/=]{1,76}|(?:Proc-Type|DEK-Info): [\w,.-]{1,80})?(?=\r?\n|\\n|"|$))*(?:(?:\r?\n|\\n)[ +-]?-----END [A-Z ]*PRIVATE KEY-----)?/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bglpat-[A-Za-z0-9_-]{16,}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\bya29\.[A-Za-z0-9_-]{20,}/g,
  /\bxox[abeprs]-[A-Za-z0-9-]{10,}/g,
  /\blin_(?:api|oauth)_[A-Za-z0-9]{20,}/g,
]
const SIGNED = /(?<![\w-])(?=[\w-]+\.[\w-]{8}[\w-]*\.[\w-]{8})([\w-]*?)\beyJ[\w-]{8}[\w-]*\.[\w-]+\.[\w-]+/g
const BEARER = /(authorization\W{1,8})?\b(Bearer|Basic)\s+([A-Za-z0-9._~+/=-]{16,})/gi
const WORDS = /^(?:[A-Za-z][a-z]{0,17}|[A-Z]{2,18})(?:[-/.]+(?:[A-Za-z][a-z]{0,17}|[A-Z]{2,18}))*[-/.]*$/
const URL_LOGIN = /\b([a-z][a-z0-9+.-]{0,60}:\/\/)[^\s/@:"'`;()]*:[^\s/@"'`;()]{1,200}@/gi

export function redact(text, secrets = []) {
  let clean = String(text)
  for (const secret of secrets) if (secret) clean = clean.replaceAll(secret, MARK)
  for (const shape of SHAPES) clean = clean.replace(shape, MARK)
  return clean.replace(SIGNED, `$1${MARK}`).replace(BEARER, (whole, header = '', kind, token) => !header && WORDS.test(token) ? whole : `${header}${kind} ${MARK}`).replace(URL_LOGIN, `$1${MARK}@`)
}

export function redactAll(value, secrets) {
  if (typeof value === 'string') return redact(value, secrets)
  if (Array.isArray(value)) return value.map(item => redactAll(item, secrets))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactAll(item, secrets)]))
  return value
}

const RUNNER = [`${pathToFileURL(import.meta.dirname).href}/`, `${import.meta.dirname}${sep}`]
const PRIVATE = [
  [/(['"`])(?:file:\/\/)?(?:\/|[a-z]:\\)[^'"`\n]*\1/gi, '$1[path]$1'],
  [/\((?:file:\/\/)?(?:\/|[a-z]:\\)[^()\n]*\)/gi, '([path])'],
  [/(?<![\w:/\\.[\]])(?:file:\/\/)?(?:\/|[a-z]:\\)[^\s'"`()]+/gi, '[path]'],
  [/\b(?!file:|node:)[a-z][a-z0-9+.-]*:\/\/[^\s'"`()]+/gi, '[address]'],
  [/[^\s'"`()<>@]+@[^\s'"`()<>@]+\.[^\s'"`()<>@]+/g, '[address]'],
  [/\b(ENOTFOUND|EAI_AGAIN) \S+/g, '$1 [address]'],
  [/(?<![\w.])\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?![\w.])/g, '[address]'],
  [/(?<![\w:.])\[?(?:[0-9a-f]{0,4}:){2,}[0-9a-f.]*\]?(?::\d+)?/gi, '[address]'],
]
const OPEN_AT_THE_CUT = /(['"`(])(?:file:\/\/)?(?:\/|[a-z]:\\)[^'"`()\n]*$/i
const MAX_READ = 4000
const MAX_LINE = 2000

function textOf(error) {
  try {
    return String(error?.stack || error?.message || error)
  } catch {
    return 'an error without a message'
  }
}

export function errorLine(error, { secrets = [], home } = {}) {
  const whole = textOf(error)
  const cut = whole.length > MAX_READ
  let text = redact(cut ? whole.slice(0, MAX_READ).replace(/\S+$/, '') : whole, secrets)
  for (const path of RUNNER) text = text.replaceAll(path, '')
  if (home) text = text.replaceAll(`${home}${sep}`, '')
  if (homedir().length > 1) text = text.replaceAll(homedir(), sep === '/' ? '/home' : 'C:\\home')
  if (cut) text = text.replace(OPEN_AT_THE_CUT, '$1[path]')
  for (const [shape, mark] of PRIVATE) text = text.replace(shape, mark)
  const line = text.replace(/\s*[\r\n]+\s*/g, ' | ')
  return cut ? `${line.slice(0, MAX_LINE - 1)}…` : line.slice(0, MAX_LINE)
}
