import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { grokNotReached, grokTurnedAway } from './grok-account.mjs'
import { readLine } from './grok-prompt.mjs'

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

function kept(home, sessionId, name, read) {
  if (!home || !PLAIN.test(sessionId ?? '')) return null
  const sessions = join(home, 'sessions')
  try {
    for (const folder of readdirSync(sessions, { withFileTypes: true }).filter(entry => entry.isDirectory())) {
      let text
      try { text = readFileSync(join(sessions, folder.name, sessionId, name), 'utf8') } catch { continue }
      return read(text)
    }
  } catch {}
  return null
}

export const keptAnswer = (home, sessionId) => kept(home, sessionId, 'chat_history.jsonl', answerIn)
export const keptTrouble = (home, sessionId, since) => kept(home, sessionId, 'updates.jsonl', text => troubleIn(text, since))
