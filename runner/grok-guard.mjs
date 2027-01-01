import { closeSync, constants, existsSync, fstatSync, openSync, readFileSync, readlinkSync } from 'node:fs'
import { basename, dirname, extname, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { JOINER } from './grok-prompt.mjs'
import { holds, landing } from './reach.mjs'

const LONGEST_PATH = 4096
const LARGEST_FILE = 8 * 1024 * 1024
const SIGNED = `@${JOINER}`
const TEXT_ONLY = String.raw`\\[\\&]`
const AT = String.raw`@|\\u0040|&(?:#0*64|#[xX]0*40|commat);|%40`
const [AS_JSON, ...AS_WORDS] = [String.raw`\\u2060`, '&(?:#0*8288|#[xX]0*2060|NoBreak);', '%[eE]2%81%[aA]0']
const NAMED = new RegExp(`${TEXT_ONLY}|(${AT})(?:${[JOINER, AS_JSON, ...AS_WORDS].join('|')})+`, 'g')
const without = forms => {
  const sign = new RegExp(`(${TEXT_ONLY})|${[JOINER, ...forms].join('|')}`, 'g')
  return value => value.replace(sign, (_, kept = '') => kept)
}
const [inPlain, inWords, inJson] = [without([]), without(AS_WORDS), without([AS_JSON, ...AS_WORDS])]
const CHARTS = /(?:```|~~~)[ \t]*legan-chart[\s\S]*?(?:```|~~~|$)/g
const READ_AS = { '.json': inJson, '.md': value => inWords(value.replace(CHARTS, inJson)), '.markdown': inWords, '.html': inWords, '.htm': inWords, '.xml': inWords, '.svg': inWords }
const LEGANS = /^legan__[a-z0-9_]+$/
const AT_THE_EDGE = String.raw`[\s\p{Z}\p{Cc}\p{Cf}\p{Pi}\p{Pf}"'\u0060]`
const WRAPPED = new RegExp(`^${AT_THE_EDGE}|${AT_THE_EDGE}$`, 'u')
const BROKEN = /[\p{Cc}\u2028\u2029\\]|%(?:2e|2f|5c)/iu
const NOT_PLAIN = /^(?:[~$@]|[a-z][a-z0-9+.-]*:)/i

const SETTINGS = [
  String.raw`\.git(?:/.*)?`, String.raw`\.mcp\.json`, String.raw`\.claude/settings(?:\.local)?\.json`, String.raw`\.cursor/hooks\.json`, String.raw`\.grok/(?:hooks(?:/.*)?|(?:config|managed_config|requirements|sandbox)\.toml)`,
  String.raw`\.(?:bashrc|bash_profile|bash_login|bash_logout|profile|zshrc|zshenv|zprofile|zlogin|zlogout|kshrc|cshrc|tcshrc|inputrc|xprofile)`, String.raw`\.ssh(?:/.*)?`,
]
const KEPT = new RegExp(`(?:^|/)(?:${SETTINGS.join('|')})$`, 'i')

const SAID = {
  tool: 'This tool is not available here. Use read_file, list_dir, grep, search_replace, write or todo_write.',
  web: 'This work may not search the web. Go on without it.',
  legan: 'Only the tools that Legan gave this work can be used here.',
  fields: 'Legan could not check this call, because its fields are not the ones it knows. Send only the fields of this tool, each of the right kind.',
  plain: 'Write the path plainly, such as notes/plan.md or ./notes/plan.md: no spaces or quotes around it, no "..", "~", backslashes or address.',
  glob: 'Write the glob plainly, such as *.md or notes/**. It filters the files under path and can not lead out of that folder.',
  outside: 'This work can use only the files in its own folder and the files it was given. Go on with those.',
  write: 'This work can change files only in its own folder.',
  settings: 'This file holds settings of Git, a shell or another program, and this work can not change it. Go on without that change.',
  readOnly: 'This work can read files but not change them.',
  around: 'This folder holds places that are closed to this work. Name a folder further in.',
  parts: 'Write the file in shorter parts.',
  pieces: 'Send this in shorter parts.',
  limits: 'Legan could not check this call, so it was not run. Go on without it.',
}

const text = value => typeof value === 'string'
const some = value => text(value) && value !== ''
const flag = value => typeof value === 'boolean'
const count = value => Number.isSafeInteger(value) && value >= 0
const orNull = check => value => value === null || check(value)
const word = value => text(value) && /^[a-z0-9][a-z0-9_+-]*$/i.test(value)
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const texts = value => Array.isArray(value) && value.every(text)

const LEGAN_CALL = { must: { tool_name: some, tool_input: record } }
const TOOLS = new Map(Object.entries({
  read_file: { must: { target_file: some }, may: { offset: orNull(Number.isSafeInteger), limit: orNull(count), pages: orNull(text), format: orNull(text) }, path: 'target_file', whole: true },
  list_dir: { must: {}, may: { target_directory: text }, path: 'target_directory', search: true, whole: true },
  grep: {
    must: { pattern: text }, path: 'path', search: true, whole: true,
    may: { path: orNull(text), glob: orNull(text), type: orNull(word), output_mode: orNull(word), '-n': orNull(flag), '-i': orNull(flag), '-A': orNull(count), '-B': orNull(count), '-C': orNull(count), head_limit: orNull(count), multiline: orNull(flag) },
  },
  search_replace: { must: { file_path: some, old_string: text, new_string: text }, may: { replace_all: orNull(flag) }, path: 'file_path', writes: true },
  write: { must: { file_path: some, content: text }, path: 'file_path', writes: true },
  todo_write: { must: { todos: Array.isArray }, may: { merge: orNull(flag) } },
  web_search: { must: { query: text }, may: { allowed_domains: orNull(texts) }, refused: limits => limits.web === true ? null : SAID.web },
  search_tool: { must: { query: text }, may: { limit: orNull(count) }, refused: limits => limits.tools.some(name => LEGANS.test(name)) ? null : SAID.legan },
  use_tool: { ...LEGAN_CALL, refused: (limits, input) => LEGANS.test(input.tool_name) && limits.tools.includes(input.tool_name) ? null : SAID.legan },
}))

const kindOf = tool => !text(tool) ? null : TOOLS.get(tool) ?? (tool.includes('__') ? { ...LEGAN_CALL, refused: (limits, input) => input.tool_name === tool ? TOOLS.get('use_tool').refused(limits, input) : SAID.legan } : null)

const fits = (input, { must, may = {} }) => record(input) && Object.keys(must).every(name => Object.hasOwn(input, name))
  && Object.entries(input).every(([name, value]) => [must, may].some(fields => Object.hasOwn(fields, name) && fields[name](value)))

const isPlain = path => Buffer.byteLength(path) < LONGEST_PATH && !WRAPPED.test(path) && !BROKEN.test(path) && !NOT_PLAIN.test(path) && !path.split('/').includes('..')
const isPlainGlob = glob => Buffer.byteLength(glob) < LONGEST_PATH && !WRAPPED.test(glob) && !BROKEN.test(glob) && !/^!?[~$@/-]/.test(glob) && !glob.replaceAll(/[[\]]/g, '').split(/[/{},!]/).includes('..')

const besideSignIn = (path, signIn) => holds(dirname(signIn), path) && path.slice(dirname(signIn).length).replace(/^\//, '').toLowerCase().startsWith(basename(signIn).toLowerCase())

export const placeOf = (path, folder) => landing(resolve(folder, path || '.'))

const OF_THE_SYSTEM = /^\/(?:proc|dev\/fd)(?:\/|$)/i

function leadsThroughSystem(path, links = 40) {
  let at = '/'
  const parts = path.split('/').filter(Boolean)
  for (const [i, part] of parts.entries()) {
    at = resolve(at, part)
    if (OF_THE_SYSTEM.test(at)) return true
    let to = null
    try { to = readlinkSync(at) } catch {}
    if (to !== null) return links === 0 || leadsThroughSystem(resolve(dirname(at), to, ...parts.slice(i + 1)), links - 1)
  }
  return false
}

function placeRefused(at, kind, { folder, reads, writes, closed, never, signIn }) {
  if (kind.writes && writes !== true) return SAID.readOnly
  const roots = (kind.writes ? [folder] : [folder, ...reads]).map(root => landing(root))
  const around = roots.filter(root => holds(root, at))
  if (!around.length) return kind.writes ? SAID.write : SAID.outside
  if (kind.writes && KEPT.test(at.slice(landing(folder).length))) return SAID.settings
  const shut = never.map(place => landing(place))
  const signIns = [signIn, landing(signIn)]
  const others = closed.map(place => landing(place))
  if (shut.some(place => holds(place, at)) || signIns.some(file => besideSignIn(at, file))) return SAID.outside
  if (others.some(place => holds(place, at) && !around.some(root => holds(place, root)))) return SAID.outside
  if (kind.search && [...shut, ...signIns, ...others].some(place => place !== at && holds(at, place))) return SAID.around
  return null
}

export function grokRefusal({ tool, input, limits }) {
  const kind = kindOf(tool)
  if (!kind) return SAID.tool
  if (!fits(input, kind)) return SAID.fields
  const refused = kind.refused?.(limits, input)
  if (refused) return refused
  if (!kind.path) return null
  const path = input[kind.path] ?? ''
  if (path && !isPlain(path)) return SAID.plain
  if (input.glob && !isPlainGlob(input.glob)) return SAID.glob
  if (leadsThroughSystem(resolve(limits.folder, path || '.'))) return SAID.outside
  return placeRefused(placeOf(path, limits.folder), kind, limits)
}

const sound = limits => record(limits) && some(limits.folder) && some(limits.signIn) && ['reads', 'tools', 'closed', 'never'].every(name => texts(limits[name])) && ['writes', 'web', 'signed'].every(name => flag(limits[name]))

function eachText(value, change) {
  if (text(value)) return change(value)
  if (Array.isArray(value)) return value.map(one => eachText(one, change))
  return record(value) ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, eachText(one, change)])) : value
}

const unsigned = value => eachText(value, one => one.replaceAll(SIGNED, '@'))
const behindAt = value => value.replace(NAMED, (found, at) => at ?? found)

function contentOf(path) {
  let at
  try {
    at = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK)
  } catch (error) {
    if (error.code === 'ENOENT') return ''
    throw error
  }
  try {
    const { size } = fstatSync(at)
    if (!fstatSync(at).isFile() || size > LARGEST_FILE) throw new Error('This file can not be looked into.')
    return readFileSync(at, 'utf8')
  } finally {
    closeSync(at)
  }
}

function nameWithout(path, folder) {
  if (!path?.includes(JOINER)) return path
  const parts = []
  for (const part of path.split('/')) parts.push(existsSync(resolve(folder, [...parts, part].join('/') || '/')) ? part : inPlain(part))
  return parts.join('/')
}

function textsWithout(texts, path, folder) {
  const named = eachText(texts, behindAt)
  const anywhere = READ_AS[extname(path).toLowerCase()] ?? inPlain
  const bare = eachText(named, anywhere)
  if (isDeepStrictEqual(bare, texts)) return texts
  const held = contentOf(placeOf(path, folder))
  if (behindAt(held) !== held) return texts
  return anywhere(held) !== held || (texts.old_string && !bare.old_string) ? named : bare
}

function asWritten(whole, clean, tool, limits) {
  const kind = kindOf(tool)
  let runs = clean
  if (kind.must === LEGAN_CALL.must) runs = { ...whole, tool_input: eachText(whole.tool_input, one => inJson(behindAt(one))) }
  else if (kind.path && clean[kind.path] !== undefined) {
    const path = nameWithout(clean[kind.path], limits.folder)
    runs = { ...clean, [kind.path]: path }
    const reason = grokRefusal({ tool, input: runs, limits })
    if (reason) return { reason }
    const { [kind.path]: _, ...texts } = whole
    if (kind.writes) runs = { ...runs, ...textsWithout(texts, path, limits.folder) }
  }
  const reason = grokRefusal({ tool, input: runs, limits })
  if (reason) return { reason }
  return isDeepStrictEqual(runs, whole) ? {} : { changed: runs }
}

function judged(call, file) {
  const event = JSON.parse(call)
  const { cwd, toolName: tool, toolInput: input, toolInputTruncated: cut } = event
  if (event.hookEventName !== 'pre_tool_use' || !some(cwd) || !text(tool) || event.tool_name !== tool || !isDeepStrictEqual(event.tool_input, input) || !flag(cut)) return { reason: SAID.limits }
  const limits = JSON.parse(readFileSync(file, 'utf8'))
  if (!sound(limits) || landing(limits.folder) !== landing(resolve(cwd))) return { reason: SAID.limits }
  const kind = kindOf(tool)
  if (cut && kind?.whole) return { reason: SAID.fields }
  const clean = limits.signed ? unsigned(input) : input
  const reason = grokRefusal({ tool, input: clean, limits })
  if (reason) return { reason }
  if (event.resolvedPath !== undefined && kind.path && !(text(event.resolvedPath) && landing(resolve(event.resolvedPath)) === placeOf(input[kind.path], limits.folder))) return { reason: SAID.limits }
  if (!limits.signed) return {}
  return cut ? { reason: kind.writes ? SAID.parts : SAID.pieces } : asWritten(input, clean, tool, limits)
}

export function answerTo(call, file) {
  let answer = { reason: SAID.limits }
  try { answer = judged(call, file) } catch {}
  const { reason, changed } = answer
  if (reason !== undefined) return { decision: 'deny', reason }
  return changed ? { decision: 'allow', hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: changed } } : { decision: 'allow' }
}

if (import.meta.main) {
  let call = ''
  try { call = readFileSync(0, 'utf8') } catch {}
  process.stdout.write(JSON.stringify(answerTo(call, process.argv[2])))
}
