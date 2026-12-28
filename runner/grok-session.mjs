import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { readLine } from './grok-prompt.mjs'

const PLAIN = /^[A-Za-z0-9_-]+$/
export const NOT_CHECKED = 'Legan couldn’t check whether this answer is complete. Read it before you use it.'

const spoken = ({ type, content }) => type === 'assistant' && typeof content === 'string' && content.trim() !== ''

export function answerIn(history) {
  const lines = history.split('\n').filter(Boolean).map(readLine)
  const asked = lines.findLastIndex(({ type, prompt_index: index }) => type === 'user' && Number.isInteger(index))
  return asked < 0 ? null : lines.slice(asked + 1).findLast(spoken)?.content ?? null
}

export function troubleIn(updates, since) {
  const last = updates.split('\n').filter(Boolean).map(readLine).findLast(({ params, timestamp_us: at }) => params?.update?.sessionUpdate === 'retry_state' && at / 1000 >= since)?.params.update
  if (last?.type !== 'exhausted' && last?.type !== 'failed') return null
  const said = last.reason ?? last.message
  return typeof said === 'string' ? said : null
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
