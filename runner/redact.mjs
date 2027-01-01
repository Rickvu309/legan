import { homedir } from 'node:os'
import { sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { firstPart, lastPart } from './cut.mjs'

const MARK = '[redacted]'
const HUB_KEY = /lg[ghj]_[A-Za-z0-9_-]{43}|lgi_[A-Za-z0-9_-]{43,}/g
const HUB_KEY_LENGTH = 47
const SHAPES = [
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
const inWords = token => token.length <= MOST_WORDS && WORDS.test(token)
const longestFirst = secrets => secrets.filter(Boolean).sort((a, b) => b.length - a.length)
const URL_LOGIN = /\b([a-z][a-z0-9+.-]{0,60}:\/\/)[^\s/@:"'`;()]*:[^\s/@"'`;()]{1,200}@/gi

export const keyPatterns = [...WHOLE, SIGNED, BEARER, WORDS, URL_LOGIN].map(({ source, flags }) => ({ source, flags }))

export function redact(text, secrets = []) {
  let clean = String(text)
  if (clean.length > LONG) return inSlices(clean, secrets)
  for (const secret of longestFirst(secrets)) clean = clean.replaceAll(secret, MARK)
  for (const shape of WHOLE) clean = clean.replace(shape, MARK)
  return clean.replace(SIGNED, `$1${MARK}`).replace(BEARER, (whole, header = '', kind, token) => !header && inWords(token) ? whole : `${header}${kind} ${MARK}`).replace(URL_LOGIN, `$1${MARK}@`)
}

export function redactAll(value, secrets) {
  if (typeof value === 'string') return redact(value, secrets)
  if (Array.isArray(value)) return value.map(item => redactAll(item, secrets))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactAll(item, secrets)]))
  return value
}

const nest = (word, next) => [...word].reduceRight((inner, letter) => `${letter}(?:$|${inner})`, next)
const run = kind => { const all = new RegExp(`${kind}*`, 'y'); return (text, at, last) => { all.lastIndex = at; all.test(text); return { to: all.lastIndex, done: last || all.lastIndex < text.length } } }

function growing([token, ...rest]) {
  if (!token) return '()'
  const next = growing(rest)
  const [, kind, least] = /^(\[.*\])\{(\d+),?\}$/.exec(token) ?? []
  if (kind) return `(?:${kind}{0,${least - 1}}$|${kind}{${least}}${rest.length ? `(?:$|${next})` : next})`
  if (token.startsWith('(?:')) return `(?:${token.slice(3, -1).split('|').map(word => nest(word, next)).join('|')})`
  return token === '\\b' ? `${rest.length ? EDGE : token}${next}` : `${token}(?:$|${next})`
}

const formOf = (found, eats) => eats.findIndex((_, form) => found?.[form + 1] !== undefined)

const keysInside = (begun, eats) => (text, at, last) => {
  let waits = false
  for (let from = Math.max(0, at - HUB_KEY_LENGTH + 1); from < at; from++) {
    begun.lastIndex = from
    const found = begun.exec(text)
    const form = formOf(found, eats)
    if (form < 0) waits ||= !!found && !last
    else if (eats[form]) return { ...eats[form](text, begun.lastIndex, last), eat: eats[form] }
    else at = begun.lastIndex
  }
  return { to: at, done: !waits }
}

function shapeStep(shape, at) {
  const whole = WHOLE[at + 1]
  const forms = shape.source.split(/\|(?=lg)/).map(form => form.match(/\(\?:[^)]*\)|\[[^\]]*\](?:\{\d+,?\})?|\\.|./g))
  const part = new RegExp(forms.map(growing).join('|'), 'g')
  const eats = forms.map(tokens => tokens.at(-1).endsWith(',}') ? run(tokens.at(-1).replace(/\{\d+,\}$/, '')) : null)
  const inside = shape === HUB_KEY ? keysInside(new RegExp(part, 'y'), eats) : null
  return (text, at, last) => {
    const pattern = last ? whole : part
    pattern.lastIndex = at
    const found = pattern.exec(text)
    if (!found) return null
    const form = formOf(found, eats)
    return last || form >= 0 ? { from: found.index, to: pattern.lastIndex, shown: MARK, eat: eats[form] ?? inside } : { hold: found.index }
  }
}

const NAMED = String.raw`(?<=PRIVATE KEY)`
const BREAK = String.raw`(?:\r?\n|\\n)[ +-]?`
const BEGIN = new RegExp(nest('-----BEGIN ', `[A-Z ]*(?:$|${NAMED}(?:-{0,4}$|-----()))`), 'g')
const [, HEADER, LINES, END] = /^(-----BEGIN .*?-----)(\(\?:.*\)\*)(\(\?:.*\)\?)$/.exec(SHAPES[0].source)
const [WHOLE_HEADER, LAST_LINES] = [new RegExp(HEADER, 'g'), new RegExp(LINES + END, 'y')]
const [LINE, WHOLE_END] = [new RegExp(LINES.slice(0, -1).replace('|$)', ')'), 'y'), new RegExp(END.slice(0, -1), 'y')]
const LINE_PART = new RegExp(String.raw`(?:\r?$|\\$|${BREAK}(?:[A-Za-z0-9+/=]{0,76}(?:\r|\\)?$|${['Proc-Type: ', 'DEK-Info: '].map(word => nest(word, String.raw`[\w,.-]{0,80}(?:\r|\\)?$`)).join('|')}|${nest('-----END ', `[A-Z ]*(?:$|${NAMED}-{0,4}$)`)}))`, 'y')

function keyLines(text, at, last) {
  const follows = pattern => { pattern.lastIndex = at; return pattern.test(text) }
  if (last) return { to: follows(LAST_LINES) ? LAST_LINES.lastIndex : at, done: true }
  for (;;) {
    if (follows(LINE_PART)) return { to: at, done: false }
    if (!follows(LINE)) return { to: follows(WHOLE_END) ? WHOLE_END.lastIndex : at, done: true }
    at = LINE.lastIndex
  }
}

function privateKeyStep(text, at, last) {
  const pattern = last ? WHOLE_HEADER : BEGIN
  pattern.lastIndex = at
  const found = pattern.exec(text)
  if (!found) return null
  return last || found[1] !== undefined ? { from: found.index, to: pattern.lastIndex, shown: MARK, eat: keyLines } : { hold: found.index }
}

const RUN = /[\w-]+/g
const FIRST = /[\w-]*?\beyJ/y
const wordRun = run('[\\w-]')

function signedStep(text, at, last) {
  const open = to => !last && to === text.length
  for (RUN.lastIndex = at; ;) {
    const found = RUN.exec(text)
    if (!found) return null
    const end = RUN.lastIndex
    FIRST.lastIndex = found.index
    const from = FIRST.test(text) ? FIRST.lastIndex - 3 : -1
    if (open(end)) {
      const hold = from < 0 ? end - (/\bey?$/.exec(text.slice(-3))?.[0].length ?? 0) : from
      return hold >= found.index ? { hold } : null
    }
    if (from < 0 || end - from < 11 || text[end] !== '.') continue
    const { to } = wordRun(text, end + 1)
    if (open(to)) return { hold: from }
    if (to < end + 9 || text[to] !== '.') continue
    const third = wordRun(text, to + 1).to
    if (third > to + 8) return { from, to: third, shown: MARK, eat: wordRun }
    if (open(third)) return { hold: from }
  }
}

const TOKEN = '[A-Za-z0-9._~+/=-]'
const LOGIN = new RegExp(BEARER.source.replace(/^\(.*?\)\?/, ''), 'gi')
const LOGIN_PART = new RegExp(`\\b(?:${['Bearer', 'Basic'].map(word => nest(word, `\\s+(?:$|${TOKEN}{0,15}$|${TOKEN}{16}())`)).join('|')})`, 'gi')
const HEADED = /authorization\W{1,8}$/i
const tokenRun = run(TOKEN)

function loginStep(text, at, last) {
  if (!last) {
    LOGIN_PART.lastIndex = at
    const begun = LOGIN_PART.exec(text)
    if (!begun) return null
    if (!begun.slice(1).includes('')) return { hold: begun.index }
    at = begun.index
  }
  LOGIN.lastIndex = at
  const found = LOGIN.exec(text)
  if (!found) return null
  const [whole, kind, token] = found
  const { index: from } = found
  const to = LOGIN.lastIndex
  if (!inWords(token) || HEADED.test(text.slice(Math.max(0, from - 21), from))) return { from, to, shown: `${kind} ${MARK}`, eat: tokenRun }
  return !last && to === text.length ? { hold: from } : { from, to, shown: whole }
}

const AFTER_SCHEME = String.raw`(?<=\b[a-z][a-z0-9+.-]{0,60}:\/\/)[^\s/@:"'\x60;()]*`
const [ADDRESS, ADDRESS_PART] = ['', '$|'].map(part => new RegExp(`${AFTER_SCHEME}(?:${part}:(?:${part && String.raw`[^\s/@"'\x60;()]{0,200}$|`}[^\\s/@"'\\x60;()]{1,200}@()))`, 'gi'))

function addressStep(text, at, last) {
  const pattern = last ? ADDRESS : ADDRESS_PART
  pattern.lastIndex = at
  const found = pattern.exec(text)
  if (!found) return null
  return found[1] !== undefined ? { from: found.index, to: pattern.lastIndex, shown: `${MARK}@` } : { hold: found.index }
}

const secretStep = secret => (text, at, last) => {
  const from = text.indexOf(secret, at)
  if (from >= 0) return { from, to: from + secret.length, shown: MARK }
  for (let size = last ? 0 : Math.min(secret.length - 1, text.length - at); size > 0; size--) if (text.endsWith(secret.slice(0, size))) return { hold: text.length - size }
  return null
}

function halfCome(raw, secret, half, under, hide) {
  const whole = raw.endsWith(secret)
  let sizes = whole ? [] : Array.from({ length: Math.min(raw.length, secret.length) }, (_, at) => at + 1).filter(size => raw.endsWith(secret.slice(0, size))).toReversed()
  let size = whole ? secret.length : 0
  const rest = (text, at, last) => {
    if (at || !sizes.length) return null
    const found = sizes.find(come => text.startsWith(secret.slice(come)))
    if (!last && sizes.slice(0, found && sizes.indexOf(found)).some(come => secret.slice(come).startsWith(text))) return { hold: 0 }
    size = found ?? 0
    if (!last) sizes = []
    return found ? { from: 0, to: secret.length - found, shown: half } : null
  }
  const start = (text, at, last) => {
    const mark = text.indexOf(half, at)
    if (mark < 0) return !last && (sizes.length || (size && under(half))) ? { hold: Math.max(at, text.length - secret.length - half.length) } : null
    const come = secret.slice(0, size)
    const length = Math.max(...[come, hide(come)].map(form => {
      let same = text[mark - 2] === '\0' ? 0 : Math.min(form.length, mark - at)
      while (!form.endsWith(text.slice(mark - same, mark))) same--
      return same
    }))
    return { from: mark - length, to: mark + half.length, shown: whole && !length ? '' : MARK }
  }
  return { rest: { ...fresh(rest), text: whole ? half : '', once: true }, start: { ...fresh(start), once: true } }
}

const LEAST_SHOWN = 4
function withoutLate(tail, late, cut) {
  const lead = cut ? Array.from(MARK, (_, at) => MARK.slice(at)).find(end => tail.startsWith(end)) ?? '' : ''
  return lead + late.reduce((text, secret) => text.replaceAll(secret, MARK).split(MARK).map((part, at, { length }) => {
    const [marked, marks] = [cut || at > 0, at < length - 1]
    if (marked && marks && part.length >= LEAST_SHOWN && secret.includes(part)) return ''
    const sizes = Array.from({ length: Math.max(0, Math.min(secret.length, part.length) - LEAST_SHOWN + 1) }, (_, less) => LEAST_SHOWN + less).toReversed()
    const from = marked ? sizes.find(size => part.startsWith(secret.slice(-size))) ?? 0 : 0
    const to = marks ? sizes.find(size => part.endsWith(secret.slice(0, size))) ?? 0 : 0
    return part.slice(from, Math.max(from, part.length - to))
  }).join(MARK), tail.slice(lead.length))
}

const STEPS = [privateKeyStep, ...SHAPES.slice(1).map(shapeStep), signedStep, loginStep, addressStep]
const SEEN_BEFORE = 65
const SHORT_HOLD = 1024
const LONGEST_TAIL_HOLD = 8192
const SLICE = 1 << 16
const LONG = 16 * SLICE
const LAST_COME = 4096
const fresh = step => ({ step, text: '', at: 0, wait: 0, eat: null })

function feed(state, piece, last) {
  state.text += piece
  if (!last && state.text.length - state.at < state.wait) return ''
  let { text, at } = state
  let out = ''
  const skip = to => { text = text.slice(Math.max(0, to - SEEN_BEFORE)); at = Math.min(to, SEEN_BEFORE) }
  for (;;) {
    const eaten = state.eat?.(text, at, last)
    if (eaten) skip(eaten.to)
    if (eaten) state.eat = eaten.done ? null : eaten.eat ?? state.eat
    const found = eaten?.done === false ? { hold: at } : state.step(text, at, last)
    const stop = found ? found.hold ?? found.from : text.length
    out += text.slice(at, stop)
    if (found && found.hold === undefined) {
      out += found.shown
      state.eat = found.eat ?? null
      skip(found.to)
      continue
    }
    const kept = Math.max(0, stop - SEEN_BEFORE)
    const held = text.length - stop
    Object.assign(state, { text: text.slice(kept), at: stop - kept, wait: held > SHORT_HOLD ? held * 9 / 8 : 0 })
    return out
  }
}

function feedSlices(state, text, last) {
  let out = ''
  for (; text.length > SLICE; text = text.slice(SLICE)) out += feed(state, text.slice(0, SLICE), false)
  return out + feed(state, text, last)
}

const streams = new WeakMap()

export function hiding(owner, secrets = []) {
  const pass = (states, piece, last) => states.reduce((text, state) => feedSlices(state, text, last), piece)
  let stream = streams.get(owner)
  if (!stream) {
    const known = [...new Set(longestFirst(secrets))]
    streams.set(owner, stream = { known, steps: [...known.map(secretStep), ...STEPS].map(fresh), tail: '', cut: false, late: [], raw: '' })
  }
  const { known, steps } = stream
  for (const secret of longestFirst(secrets)) if (!known.includes(secret)) {
    const plain = steps.filter(({ once }) => !once).map(({ step }) => step)
    const hide = text => pass(plain.map(fresh), text, true)
    const shown = hide(secret)
    const longer = ({ length }) => length >= secret.length
    const front = known.filter(longer).length + stream.late.filter(longer).length
    const waits = steps.slice(0, front).reduce((sum, { text, at }) => sum + text.slice(at).length, 0)
    known.push(secret)
    stream.late.push(secret)
    const { rest, start } = halfCome(stream.raw.slice(0, Math.max(0, stream.raw.length - waits)), secret, `[redacted${'\0'.repeat(known.length)}]`, half => steps.slice(0, steps.indexOf(start)).some(({ text, at }) => text.includes(half, Math.max(0, at - half.length + 1))), hide)
    steps.splice(front, 0, rest, fresh(secretStep(secret)))
    steps.push(start, ...[...new Set([secret, shown])].filter(form => form !== MARK).map(form => fresh(secretStep(form))))
  }
  const push = piece => {
    let out = ''
    stream.raw = (stream.raw + String(piece).slice(-LAST_COME)).slice(-LAST_COME)
    for (let text = String(piece), at = 0; at < text.length; at += SLICE) out += pass(steps, text.slice(at, at + SLICE), false)
    return out
  }
  return {
    push,
    end() {
      streams.delete(owner)
      return pass(steps, '', true)
    },
    tail(piece, most) {
      const kept = stream.tail + push(piece)
      stream.cut ||= kept.length > most
      stream.tail = lastPart(kept, most)
      const long = steps.some(({ text, at }) => text.length - at > LONGEST_TAIL_HOLD)
      return lastPart(withoutLate(stream.tail + (long ? MARK : pass(steps.map(state => ({ ...state })), '', true)), stream.late, stream.cut), most)
    },
  }
}

function inSlices(text, secrets) {
  const { push, end } = hiding({}, secrets)
  return push(text) + end()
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
const withoutPlaces = (text, stays = () => false) => PRIVATE.reduce((shown, [shape, mark]) => shown.replace(shape, found => stays(found) ? found : found.replace(shape, mark)), text)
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
  let text = cut ? hiding({}, secrets).push(whole.slice(0, MAX_READ)).replace(/\S+$/, '') : redact(whole, secrets)
  for (const path of RUNNER) text = text.replaceAll(path, '')
  if (home) text = text.replaceAll(`${home}${sep}`, '')
  if (homedir().length > 1) text = text.replaceAll(homedir(), sep === '/' ? '/home' : 'C:\\home')
  if (cut) text = text.replace(OPEN_AT_THE_CUT, '$1[path]')
  text = withoutPlaces(text)
  const line = text.replace(/\s*[\r\n]+\s*/g, ' | ')
  return cut ? `${firstPart(line, MAX_LINE - 1)}…` : firstPart(line, MAX_LINE)
}

const QUOTE = '["\'`]'
const A_KIND = String.raw`(?:Bearer|Basic|(?<=authorization\W{1,30})(?:Token|Api-?Key))[ \t]{1,9}`
const KIND = `(${A_KIND})?`
const A_KEY = String.raw`(?:(?<![a-z])|(?<=api|access|auth|client|private|refresh|session))(key|token|secret|authorization|password|passwd|passphrase)(\d{0,9}\\?${QUOTE}?(?:[ \t]{1,9}provided)?[ \t]{0,9}(?:=>|:|=(?!>))[ \t]{0,9})`
const LISTED_KEY = new RegExp(A_KEY + String.raw`\[(?!redacted\])(?=[ \t]{0,99}[^\s\]])((?:"[^"\r\n]*"|'[^'\r\n]*'|[^\]\r\n])*)\]?`, 'gi')
const QUOTED_KEY = new RegExp(A_KEY + String.raw`(\\?)(${QUOTE})${KIND}(?:(?!\3\4)[^\r\n])+`, 'gi')
const SAID_KEY = new RegExp(A_KEY + String.raw`(\\?${QUOTE})?(?!(?:${A_KIND})?\[redacted\])${KIND}([^\s"'${'`'}\\]+)`, 'gi')
const ANY_BEARER = /\b(Bearer[ \t]{1,9})(?!\[redacted\])([\w.~+/=-]+)/gi
const COMMAND_OR_TIME = /^(?:\/[a-z-]{2,20}[.,;:!?]?|\d{1,2}:\d{2}:\d{2})$/
const ORDINARY = new Set(['key', 'token'])
const inPlainWords = text => /^(?:[A-Z]?[a-z]{1,17}|\d{1,4}|\W{1,3})[.,;:!?]?$/.test(text)
const ordinary = (name, between, before = '') => /^(?:[ \t]+provided)?:/i.test(between) && ORDINARY.has(name.toLowerCase()) && !/[\w-]/.test(before)

function withoutKeys(text) {
  return text
    .replace(LISTED_KEY, (whole, name, between, values, at, now) => ordinary(name, between, now[at - 1]) && values.trim().split(/\s+/).every(word => inPlainWords(word) || /^[A-Z]{2,5}$/.test(word)) ? whole : `${name}${between}${MARK}`)
    .replace(QUOTED_KEY, (_, name, between, slash, quote, kind = '') => `${name}${between}${slash}${quote}${kind}${MARK}`)
    .replace(SAID_KEY, (whole, name, between, quote = '', kind = '', value, at, now) => {
      if (!quote && !kind && ordinary(name, between, now[at - 1]) && inPlainWords(value)) return whole
      return `${name}${between}${quote}${kind}${MARK}${/[,;)}\]]+$/.exec(value)?.[0] ?? ''}`
    })
    .replace(ANY_BEARER, (whole, kind, value) => inPlainWords(value) ? whole : `${kind}${MARK}`)
}

export function shownError(words, { secrets = [], home } = {}) {
  const whole = redact(String(words), secrets)
  const cut = whole.length > MAX_READ
  let text = cut ? whole.slice(0, MAX_READ - 1).replace(/\S+$/, word => word.includes(MARK) ? MARK : '') : whole
  if (home) text = text.replaceAll(`${home}${sep}`, '')
  const shown = withoutKeys(withoutPlaces(text.replace(OPEN_AT_THE_CUT, '$1[path]'), found => COMMAND_OR_TIME.test(found)))
  return cut ? `${firstPart(shown, MAX_READ - 1)}…` : shown
}
