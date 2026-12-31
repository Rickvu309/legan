import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const MIDWAY = 'A message that was written while you work:'
const midway = text => `${MIDWAY}\n\n${text}`

const parsed = line => { try { return JSON.parse(line) } catch { return null } }

const claudeLine = (text, uuid) => ({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null, session_id: '', uuid })

const claudeTalks = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects')

async function claudeKept(sessionId, uuids) {
  try {
    const name = (await readdir(claudeTalks(), { recursive: true })).find(path => path.endsWith(`${sessionId}.jsonl`))
    if (!sessionId || !name) return null
    const kept = new Set()
    for (const line of (await readFile(join(claudeTalks(), name), 'utf8')).split('\n')) {
      if (!uuids.some(uuid => line.includes(uuid))) continue
      const { type, uuid, attachment } = parsed(line) ?? {}
      if (type === 'user') kept.add(uuid)
      if (type === 'attachment') kept.add(attachment?.source_uuid)
    }
    return kept
  } catch {
    return null
  }
}

export const CLAUDE_OPEN = {
  args: ['--input-format', 'stream-json', '--replay-user-messages'],
  message: claudeLine,
  kept: claudeKept,
  back: uuid => ({ type: 'control_request', request_id: `back-${uuid}`, request: { subtype: 'cancel_async_message', message_uuid: uuid } }),
  heard(line) {
    if (!line.includes('"isReplay"') && !line.includes('"control_response"')) return null
    const said = parsed(line)
    if (said?.type === 'user' && said.isReplay === true) return { uuid: said.uuid, state: 'read' }
    const { subtype, request_id: request, response } = said?.type === 'control_response' ? said.response ?? {} : {}
    return subtype === 'success' && response?.cancelled === true && typeof request === 'string' && request.startsWith('back-') ? { uuid: request.slice(5), state: 'back' } : null
  },
}

export function openInput({ stdin, words, onState = () => {}, onWrite = () => {}, onOver = () => {} }) {
  const messages = new Map()
  const ids = new Map()
  const opening = randomUUID()
  let begun = null
  let isResting = false
  let isClosed = false
  let isBroken = false

  const isGone = () => isClosed || stdin.destroyed || stdin.writableEnded
  const write = value => stdin.write(`${JSON.stringify(value)}\n`)
  const unread = () => [...messages.values()].some(({ state }) => state === 'taken')
  const settle = (id, state) => {
    messages.get(id).state = state
    onState(id, state)
  }

  stdin.on('error', () => { isClosed = isBroken = true })

  function put(id) {
    const message = messages.get(id)
    message.uuid = randomUUID()
    ids.set(message.uuid, id)
    onWrite(message.uuid, id)
    write(words.message(midway(message.text), message.uuid))
    message.text = null
  }

  function close() {
    isResting = false
    if (isGone()) return
    isClosed = true
    stdin.end()
  }

  return {
    get begun() { return begun === 'read' },
    first(text) {
      if (begun) throw new Error('This program already has its first message.')
      if (isGone()) return 'late'
      begun = 'taken'
      onWrite(opening)
      write(words.message(text, opening))
      for (const [id, { state }] of messages) if (state === 'taken') put(id)
      return 'taken'
    },
    say({ id, text }) {
      const known = messages.get(id)
      if (known) return known.state
      if (isGone()) return 'late'
      messages.set(id, { text, state: 'taken', uuid: null })
      if (begun) put(id)
      return 'taken'
    },
    unsay(id) {
      const message = messages.get(id)
      if (message?.state !== 'taken') return
      if (!message.uuid) settle(id, 'back')
      else if (!isGone()) write(words.back(message.uuid))
    },
    hear(line) {
      const found = words.heard(line)
      if (!found) return
      if (found.uuid === opening) {
        begun = 'read'
        return
      }
      const id = ids.get(found.uuid)
      if (messages.get(id)?.state !== 'taken') return
      if (found.state === 'read') isResting = false
      settle(id, found.state)
      if (!isResting || unread()) return
      close()
      onOver()
    },
    ended() {
      isResting = !isBroken && unread()
      if (!isResting) close()
      return isResting ? 'more' : 'over'
    },
    close,
  }
}

export async function whatWasRead({ messages, opening, sessionId, kept }) {
  const written = messages.filter(([, { state, uuid }]) => uuid && (state === 'taken' || state === 'read'))
  const talk = written.length ? await kept(sessionId, [opening, ...written.map(([, { uuid }]) => uuid)]) : null
  const stateOf = ({ state, uuid }) => {
    if (!talk?.has(opening)) return state === 'read' ? 'read' : 'unclear'
    if (talk.has(uuid)) return 'read'
    return state === 'read' ? 'unclear' : 'unread'
  }
  return written.map(([id, message]) => [id, { ...message, state: stateOf(message) }])
}

export function byWhatWasRead(messages) {
  const told = { read: [], unread: [], unclear: [] }
  for (const [id, { state, uuid }] of messages) told[state === 'read' ? 'read' : state === 'unclear' || (state === 'taken' && uuid) ? 'unclear' : 'unread'].push(id)
  return told
}
