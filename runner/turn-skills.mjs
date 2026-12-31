import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { MOST_BYTES, personalSkills } from './skills.mjs'

const WINDOWS = process.platform === 'win32'
const NAME = /\$([\w:-]+)/g
const SIGN = /\$(?=[\w:-])/g
const APART = '\n\n[Legan wrote a space after each $ in this request that stood before a word. The space is not part of the text.]'
const ONE_NAME = /^[\w:-]{1,200}$/
const LINK = /\[\$[\w:-]+\]\s*\(/g
const LONGEST_PATH = 4096
const LOOK_MS = 5000
const WORDS_MS = 2000
const MOST_READ = 500
const MOST_NAMED = 20
const MOST_IN_ARGS = WINDOWS ? 20_000 : MOST_BYTES
const WHOLE = WINDOWS ? /^(?:[a-z]:[\\/]|\\\\)/i : /^\//
const BROKEN = /[\p{Cc}\p{Cs}\uFFFD]/u
const IS_SKILL = /(?:^|[\\/])skill\.md$/i

export const namesIn = text => [...new Set([...text.matchAll(NAME)].map(([, name]) => name))]

function linksIn(text) {
  const paths = new Set()
  for (const { 0: start, index } of text.matchAll(LINK)) {
    const from = index + start.length
    const to = text.indexOf(')', from)
    if (to < 0) break
    if (to - from <= LONGEST_PATH) paths.add(text.slice(from, to).trim())
  }
  return [...paths].filter(path => path.startsWith('skill://') || IS_SKILL.test(path)).map(path => path.replace(/^skill:\/\//, '').replace(/^~(?=[\\/])/, () => homedir()))
}

const isPlain = path => WHOLE.test(path) && !BROKEN.test(path)
const off = (key, value) => `{${key}=${JSON.stringify(value)},enabled=false}`
const listOf = (paths, names) => `skills.config=[${[...paths.map(path => off('path', path)), ...names.map(name => off('name', name))].join(',')}]`

async function haveOf(files, names) {
  const left = new Set(names)
  const have = new Set()
  const found = name => { if (left.delete(name)) have.add(name) }
  for (const file of files) found(basename(dirname(file)))
  const signal = AbortSignal.timeout(WORDS_MS)
  for (const file of files.slice(0, MOST_READ)) {
    if (!left.size || signal.aborted) break
    const words = await readFile(file, { encoding: 'utf8', signal }).catch(() => '')
    found(/^name:[ \t]*["']?(.*?)["']?[ \t]*$/m.exec(words)?.[1])
  }
  return names.filter(name => have.has(name))
}

const leftOut = names => names.length ? `\n\n[The person named ${names.length === 1 ? 'a skill' : 'skills'} in this request: ${names.join(', ')}. Legan left all skills out of this turn, because it also carries words that the person did not write. Do the request without them, and say in your answer that ${names.length === 1 ? 'the skill was' : 'the skills were'} left out and why.]` : ''

export function skillsLeftOut({ noSkills, ask, mode }) {
  if (Array.isArray(noSkills)) return noSkills.filter(name => typeof name === 'string' && ONE_NAME.test(name)).slice(0, MOST_NAMED)
  return noSkills === false && !ask && mode === 'work' ? null : []
}

export async function skillsOff(work, given, { named = [], everyFile = false, signal, lookMs = LOOK_MS, ...look } = {}) {
  const files = new Set()
  let unread = null
  const miss = error => { unread ??= error.message }
  try {
    await personalSkills(work, { signal, lookMs, ...look, inTurn: { files, skip: miss } })
  } catch (error) {
    signal?.throwIfAborted()
    miss(error)
  }
  const prompt = String(given)
  const names = namesIn(prompt)
  const links = linksIn(prompt)
  const linked = links.filter(isPlain).flatMap(path => IS_SKILL.test(path) ? [path] : [path, join(path, 'SKILL.md')])
  const listed = [...files].filter(isPlain)
  if (listed.length < files.size) miss(new Error('a skill with a name that can’t be written down'))
  const fits = setting => Buffer.byteLength(setting) <= MOST_IN_ARGS
  const whole = listOf([...new Set([...listed, ...linked])], names)
  const covering = [whole, ...(everyFile ? [] : [listOf(linked, names)])].find(fits)
  const setting = covering ?? [listOf(listed, []), listOf([], [])].find(fits)
  const missed = unread ?? (setting === whole ? null : 'too many skills for one list')
  const apart = !covering || (missed && !links.every(isPlain))
  return { settings: [setting], prompt: apart ? prompt.replace(SIGN, '$ ') + APART : prompt, note: leftOut(missed ? named : await haveOf([...files], named)), missed, unread }
}
