export const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

export const APP_HEADERS = {
  'content-security-policy': APP_CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
}

export const appHeadersFraming = other => ({ ...APP_HEADERS, 'content-security-policy': `${APP_CSP}; frame-src 'self' ${other}` })

export const keptHeaders = (others, isNamed = false) => ({
  'content-security-policy': `default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors ${others}`,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex',
  'cache-control': isNamed ? 'private, max-age=3600' : 'no-store',
})

export const LOGIN_HEADERS = {
  ...APP_HEADERS,
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex',
}

export const IMMUTABLE = 'public, max-age=31536000, immutable'
export const AN_HOUR = 'public, max-age=3600'

export const FREE_FILES = ['/assets/app/*.js', '/assets/app/*.css', '/assets/app/*.woff2']

export const APP_HEADER_RULES = [
  ['/assets/app/*', APP_HEADERS],
  ['/assets/app/kept', { 'x-frame-options': null, 'cross-origin-opener-policy': null }],
  ...FREE_FILES.map(pattern => [pattern, { 'cache-control': IMMUTABLE }]),
  ...['/assets/app/boot.js', '/assets/app/recover.js'].map(path => [path, { 'cache-control': AN_HOUR }]),
]

export const EVERY_FILE = ['/*', Object.fromEntries(['x-content-type-options', 'referrer-policy', 'permissions-policy'].map(name => [name, APP_HEADERS[name]]))]

export const KEPT_HEADER_NAMES = [...new Set(['content-type', ...Object.keys(keptHeaders('')), ...[EVERY_FILE, ...APP_HEADER_RULES].flatMap(([, rule]) => Object.keys(rule))])].sort()
