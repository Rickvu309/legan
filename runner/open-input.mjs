import { randomUUID } from 'node:crypto'

export const MIDWAY = 'A message that was written while you work:'
const midway = text => `${MIDWAY}\n\n${text}`

const parsed = line => { try { return JSON.parse(line) } catch { return null } }

const claudeLine = (text, uuid) => ({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null, session_id: '', uuid })

export const CLAUDE_OPEN = {
  args: ['--input-format', 'stream-json', '--replay-user-messages'],
  message: claudeLine,
  back: uuid => ({ type: 'control_request', request_id: `back-${uuid}`, request: { subtype: 'cancel_async_message', message_uuid: uuid } }),
  heard(line) {
    if (!line.includes('"isReplay"') && !line.includes('"control_response"')) return null
    const said = parsed(line)
    if (said?.type === 'user' && said.isReplay === true) return { uuid: said.uuid, state: 'read' }
    const { subtype, request_id: request, response } = said?.type === 'control_response' ? said.response ?? {} : {}
    return subtype === 'success' && response?.cancelled === true && typeof request === 'string' && request.startsWith('back-') ? { uuid: request.slice(5), state: 'back' } : null
  },
}

export function openInput({ stdin, words, onState = () => {}, onOver = () => {} }) {
  const messages = new Map()
  const ids = new Map()
  const opening = randomUUID()
  let begun = null
  let isResting = false
  let isClosed = false
  let isOver = false

  const isGone = () => isClosed || stdin.destroyed || stdin.writableEnded
  const write = value => stdin.write(`${JSON.stringify(value)}\n`)
  const unread = () => [...messages.values()].some(({ state }) => state === 'taken')
  const settle = (id, state) => {
    messages.get(id).state = state
    onState(id, state)
  }

  stdin.on('error', () => { isClosed = true })

  function put(id) {
    const message = messages.get(id)
    message.uuid = randomUUID()
    ids.set(message.uuid, id)
    write(words.message(midway(message.text), message.uuid))
    message.text = null
  }

  function close() {
    isResting = false
    isOver = true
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
      if (isOver || messages.get(id)?.state !== 'taken') return
      if (found.state === 'read') isResting = false
      settle(id, found.state)
      if (!isResting || unread()) return
      close()
      onOver()
    },
    ended() {
      isResting = !isGone() && unread()
      if (!isResting) close()
      return isResting ? 'more' : 'over'
    },
    close,
  }
}
