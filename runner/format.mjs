import { homedir } from 'node:os'

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
}

export function useColor() {
  if (process.env.LEGAN_COLOR === '1') return true
  if (process.env.LEGAN_COLOR === '0') return false
  if (process.env.NO_COLOR || process.env.TERM === 'dumb') return false
  return Boolean(process.stdout.isTTY)
}

const paint = (code, text) => useColor() ? `${code}${text}${ANSI.reset}` : text

export const bold = text => paint(ANSI.bold, text)
export const dim = text => paint(ANSI.dim, text)
export const green = text => paint(ANSI.green, text)
export const amber = text => paint(ANSI.yellow, text)
export const red = text => paint(ANSI.red, text)
export const brand = text => paint(`${ANSI.bold}${ANSI.green}`, text)

export function shortPath(value) {
  if (!value || process.platform === 'win32') return value
  const home = homedir()
  if (!home) return value
  if (value === home) return '~'
  return value.startsWith(`${home}/`) ? `~${value.slice(home.length)}` : value
}

export const hostOf = origin => String(origin).replace(/^https?:\/\//i, '').replace(/\/+$/, '')

export const pad = (text, width) => text.length >= width ? text : `${text}${' '.repeat(width - text.length)}`

export const rule = (width = 58) => dim('─'.repeat(width))

export function formatConnected({ version, name, server, keyPath, gone }) {
  const details = [
    ...(gone ? ['Previous account removed.'] : []),
    `Key saved in ${shortPath(keyPath)}`,
  ].join(' ')
  return [
    '',
    `  ${brand('◆ Legan')}  ${dim(`v${version}`)}`,
    `  ${rule()}`,
    `  ${green('✓')} ${bold('Connected')} as ${bold(name)} ${dim(`(${hostOf(server)})`)}`,
    `    ${dim(details)}`,
  ]
}

export function formatStatusHeader({ name }) {
  return [
    '',
    `  ${brand('◆ Legan')}  ${green('● Connected')} ${dim(`as ${name}`)}`,
  ]
}

export function formatSection(title) {
  return ['', `  ${dim(title)}`]
}

export function formatAgentEntry({ mark, tone, name, status, detail = '', command = '', note = '' }) {
  const color = tone === 'ok' ? green : tone === 'warn' ? amber : tone === 'err' ? red : dim
  const glyph = color(mark)
  const label = tone === 'muted' ? dim(pad(name, 14)) : bold(pad(name, 14))
  const state = color(pad(status, 15))
  const tail = command
    ? `${dim(detail ? `${detail} ` : '→ ')}${brand(command)}`
    : detail ? dim(detail) : ''
  const line = tail ? `    ${glyph} ${label}  ${state}  ${tail}` : `    ${glyph} ${label}  ${color(status)}`
  return note ? [line, `      ${dim(note)}`] : [line]
}
