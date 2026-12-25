export const DOCS_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "style-src-attr 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

export const DOCS_HEADERS = {
  'content-security-policy': DOCS_CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
}

export const IMMUTABLE = 'public, max-age=31536000, immutable'
export const REVALIDATE = 'public, max-age=0, must-revalidate'
export const SHORT = 'public, max-age=3600'

const FREE_CACHE = [
  ['/assets/*', IMMUTABLE],
  ['/fonts/*', IMMUTABLE],
  ['/pagefind/*', REVALIDATE],
  ['/pagefind/*.pf_meta', IMMUTABLE],
  ['/pagefind/filter/*', IMMUTABLE],
  ['/pagefind/fragment/*', IMMUTABLE],
  ['/pagefind/index/*', IMMUTABLE],
  ['/shots/*', SHORT],
]

export const FREE_FILES = FREE_CACHE.map(([pattern]) => pattern)

export const HEADER_RULES = [['/*', DOCS_HEADERS], ...FREE_CACHE.map(([pattern, cache]) => [pattern, { 'cache-control': cache }])]
