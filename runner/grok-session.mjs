import { lstatSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { grokNotReached, grokTurnedAway } from './grok-account.mjs'
import { JOINER, readLine } from './grok-prompt.mjs'
import { readReal } from './real-files.mjs'

const HISTORY = 'chat_history.jsonl'
const PLAIN = /^[A-Za-z0-9_-]+$/
export const NOT_CHECKED = 'Legan couldn’t check whether this answer is complete. Read it before you use it.'

const OUT_OF_TIME = /(?:within (\d+)s, )?the headless retry deadline/
const LATE_MS = 1000

const spoken = ({ type, content }) => type === 'assistant' && typeof content === 'string' && content.trim() !== ''

export function answerIn(history) {
  const lines = history.split('\n').filter(Boolean).map(readLine)
  const asked = lines.findLastIndex(({ type, prompt_index: index }) => type === 'user' && Number.isInteger(index))
  return asked < 0 ? null : lines.slice(asked + 1).findLast(spoken)?.content ?? null
}

const wordsOf = ({ reason, message }) => [reason ?? message].find(said => typeof said === 'string') ?? null

export function troubleIn(updates, since) {
  const notes = updates.split('\n').filter(Boolean).map(readLine).filter(({ params, timestamp_us: at }) => params?.update?.sessionUpdate === 'retry_state' && at / 1000 >= since).map(({ params, timestamp_us: at }) => ({ ...params.update, at: at / 1000 }))
  const last = notes.pop()
  if (last?.type !== 'exhausted' && last?.type !== 'failed') return null
  const end = wordsOf(last)
  const tries = notes.slice(Math.max(0, notes.findLastIndex(({ attempt }) => attempt === 1))).map(wordsOf)
  const late = OUT_OF_TIME.exec(end ?? '')
  if (late?.[1] && !(notes.at(-1)?.at >= last.at - late[1] * 1000 - LATE_MS)) return end
  const cause = late ? tries.at(-1) ?? end : end
  return grokNotReached(cause) ? tries.findLast(grokTurnedAway) ?? cause : cause
}

const bare = text => text.replaceAll(JOINER, '').replace(/^[\s\u0085]+|[\s\u0085]+$/g, '')

const linesOf = history => history.split('\n').filter(Boolean).map(line => { try { return readLine(line) } catch { return null } })
const askedAt = line => line?.type === 'user' && Number.isInteger(line.prompt_index) ? line.prompt_index : -1

export const lastAskedIn = history => linesOf(history).reduce((last, line) => Math.max(last, askedAt(line)), -1)

export function requestIn(history, last, said) {
  const lines = linesOf(history)
  const asked = lines.filter(line => askedAt(line) > last)
  if (asked.some(({ content }) => Array.isArray(content) && typeof content[0]?.text === 'string' && bare(content[0].text) === bare(said))) return 'there'
  const after = lines.slice(lines.findLastIndex(line => askedAt(line) >= 0 && askedAt(line) <= last) + 1)
  return asked.length || after.includes(null) ? 'unclear' : 'missing'
}

const orNothing = read => {
  try {
    return read()
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

function placesOf(home, sessionId) {
  if (!home || !PLAIN.test(sessionId ?? '')) throw new Error('The conversation has no place.')
  const sessions = join(home, 'sessions')
  return (orNothing(() => readdirSync(sessions, { withFileTypes: true })) ?? []).filter(entry => entry.isDirectory()).map(({ name }) => join(sessions, name, sessionId))
}

function textOf(home, sessionId, name) {
  for (const place of placesOf(home, sessionId)) {
    const text = orNothing(() => String(readReal(home, relative(home, join(place, name)))))
    if (text !== null) return text
  }
  return null
}

function kept(home, sessionId, name, read) {
  try {
    const text = textOf(home, sessionId, name)
    return text === null ? null : read(text)
  } catch {
    return null
  }
}

export function keptLastAsked(home, sessionId) {
  try {
    return lastAskedIn(textOf(home, sessionId, HISTORY) ?? '')
  } catch {
    return null
  }
}

export function keptRequest(home, sessionId, last, said) {
  try {
    return last === null ? 'unclear' : requestIn(textOf(home, sessionId, HISTORY) ?? '', last, said)
  } catch {
    return 'unclear'
  }
}

const PASSING = /\.(?:lock|tmp)$/

function wholeLines(bytes) {
  const end = bytes.lastIndexOf('\n') + 1
  if (end === bytes.length) return bytes
  try { JSON.parse(bytes.subarray(end)) } catch { return bytes.subarray(0, end) }
  return bytes
}

function copyReal(home, from, to, room) {
  for (const entry of orNothing(() => readdirSync(from, { withFileTypes: true })) ?? []) {
    const [source, target] = [join(from, entry.name), join(to, entry.name)]
    if (entry.isDirectory()) {
      mkdirSync(target, { mode: 0o700 })
      copyReal(home, source, target, room)
    } else if (entry.isFile() && !PASSING.test(entry.name)) {
      const bytes = orNothing(() => readReal(home, relative(home, source), room.left))
      if (!bytes) continue
      room.left -= bytes.length
      writeFileSync(target, entry.name.endsWith('.jsonl') ? wholeLines(bytes) : bytes, { mode: 0o600, flag: 'wx' })
    }
  }
}

export function copyConversation(from, to, sessionId, most = Infinity) {
  const room = { left: most }
  const places = placesOf(from, sessionId).filter(place => orNothing(() => lstatSync(place))?.isDirectory())
  for (const place of places) {
    const copy = join(to, 'sessions', basename(dirname(place)), sessionId)
    mkdirSync(copy, { recursive: true, mode: 0o700 })
    copyReal(from, place, copy, room)
  }
  return places.length > 0
}

export function forgetConversation(home, sessionId) {
  for (const place of placesOf(home, sessionId)) rmSync(place, { recursive: true, force: true })
}

export const keptAnswer = (home, sessionId) => kept(home, sessionId, HISTORY, answerIn)
export const keptTrouble = (home, sessionId, since) => kept(home, sessionId, 'updates.jsonl', text => troubleIn(text, since))
