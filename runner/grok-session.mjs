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

export function keptAnswer(home, sessionId) {
  if (!home || !PLAIN.test(sessionId ?? '')) return null
  const sessions = join(home, 'sessions')
  try {
    for (const folder of readdirSync(sessions, { withFileTypes: true }).filter(entry => entry.isDirectory())) {
      let history
      try { history = readFileSync(join(sessions, folder.name, sessionId, 'chat_history.jsonl'), 'utf8') } catch { continue }
      return answerIn(history)
    }
  } catch {}
  return null
}
