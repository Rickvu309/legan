const HUB_KEY = /lg[ghj]_[A-Za-z0-9_-]{43}|lgi_[A-Za-z0-9_-]{43,}/g
const SHAPES = [
  /SAMPLE_ONLY/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----(?:(?:\r?\n|\\n)[ +-]?(?:[A-Za-z0-9+/=]{1,76}|(?:Proc-Type|DEK-Info): [\w,.-]{1,80})?(?=\r?\n|\\n|"|$))*(?:(?:\r?\n|\\n)[ +-]?-----END [A-Z ]*PRIVATE KEY-----)?/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  HUB_KEY,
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
const EDGE = String.raw`(?<!\w(?<!\\[nrt]|(?:\x1b|\\u001b|\\x1b)\[[\d;]{0,20}m))`
const HUB_KEYS = `(?:lg[ghj]_[A-Za-z0-9_-]{0,42}?(?=${HUB_KEY.source}))*(?:${HUB_KEY.source})`
const WHOLE = SHAPES.map(shape => new RegExp(shape === HUB_KEY ? HUB_KEYS : shape.source.replace(/^\\b/, EDGE), shape.flags))
const SIGNED = /(?<![\w-])(?=[\w-]+\.[\w-]{8}[\w-]*\.[\w-]{8})([\w-]*?)\beyJ[\w-]{8}[\w-]*\.[\w-]+\.[\w-]+/g
const BEARER = /(authorization\W{1,8})?\b(Bearer|Basic)\s+([A-Za-z0-9._~+/=-]{16,})/gi
const WORDS = /^(?:[A-Za-z][a-z]{0,17}|[A-Z]{2,18})(?:[-/.]+(?:[A-Za-z][a-z]{0,17}|[A-Z]{2,18}))*[-/.]*$/
const MOST_WORDS = 1 << 20
const URL_LOGIN = /\b([a-z][a-z0-9+.-]{0,60}:\/\/)[^\s/@:"'`;()]*:[^\s/@"'`;()]{1,200}@/gi

export const keyPatterns = [...WHOLE, SIGNED, BEARER, WORDS, URL_LOGIN].map(({ source, flags }) => ({ source, flags }))

export function holdsKey(text: string): boolean {
  if ([...WHOLE, SIGNED, URL_LOGIN].some(shape => text.search(shape) !== -1)) return true
  for (const [, header, , token] of text.matchAll(BEARER)) {
    if (header || (token && (token.length > MOST_WORDS || !WORDS.test(token)))) return true
  }
  return false
}
