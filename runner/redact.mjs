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
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
]
const BEARER = /(authorization\W{1,8})?\b(Bearer|Basic)\s+([A-Za-z0-9._~+/=-]{16,})/gi
const WORDS = /^(?:[A-Za-z][a-z]{0,17}|[A-Z]{1,18})(?:[-/.]+(?:[A-Za-z][a-z]{0,17}|[A-Z]{1,18}))*[-/.]*$/
const URL_LOGIN = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:"'`;()]*:[^\s/@"'`;()]{1,200}@/gi

export function redact(text, secrets = []) {
  let clean = String(text)
  for (const secret of secrets) if (secret) clean = clean.replaceAll(secret, MARK)
  for (const shape of SHAPES) clean = clean.replace(shape, MARK)
  return clean.replace(BEARER, (whole, header = '', kind, token) => !header && WORDS.test(token) ? whole : `${header}${kind} ${MARK}`).replace(URL_LOGIN, `$1${MARK}@`)
}

export function redactAll(value, secrets) {
  if (typeof value === 'string') return redact(value, secrets)
  if (Array.isArray(value)) return value.map(item => redactAll(item, secrets))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactAll(item, secrets)]))
  return value
}
