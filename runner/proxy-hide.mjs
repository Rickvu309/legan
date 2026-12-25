import { StringDecoder } from 'node:string_decoder'
import { hiding, redact } from './redact.mjs'

const every = (value, known, live = {}) => {
  if (typeof value === 'string') return redact(value, known)
  if (Array.isArray(value)) return value.map(item => every(item, known, live))
  return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [redact(key, known), value === live.holder && typeof item === 'string' && live.fields.includes(key) ? live.hide(key, item) : every(item, known, live)])) : value
}
const WRITTEN = ['text', 'aggregated_output']

const escaped = text => JSON.stringify(text).slice(1, -1)

function plainEscapes() {
  let held = ''
  return text => {
    const whole = held + text
    held = /(?<!\\)(?:\\\\)*(\\(?:u[0-9a-f]{0,3})?)$/i.exec(whole.slice(-8))?.[1] ?? ''
    return whole.slice(0, whole.length - held.length).replace(/\\(?:u[0-9a-f]{4}|[^])/gi, one => {
      try { return escaped(JSON.parse(`"${one}"`)) } catch { return one }
    })
  }
}

export function lineHider() {
  const open = new Map()
  const both = secrets => [...new Set(secrets.flatMap(secret => [secret, escaped(secret)]))]

  function piece(block, message, field, text, known) {
    const part = block.parts[field] ??= { owner: {}, read: field === 'partial_json' ? plainEscapes() : String }
    part.message = message
    return hiding(part.owner, known).push(part.read(text))
  }

  function close(keys, known) {
    return keys.flatMap(key => {
      const { parts } = open.get(key)
      open.delete(key)
      return Object.entries(parts).flatMap(([field, { owner, message }]) => {
        const text = hiding(owner, known).end()
        const { event } = message
        const delta = { type: event.delta.type, [field]: text }
        return text ? [JSON.stringify(every({ ...message, event: { ...event, delta } }, known, { holder: delta, fields: [field], hide: () => text }))] : []
      })
    })
  }

  const inside = parent => [...open.keys()].filter(key => open.get(key).parent === parent)

  function closedBy({ type, event, message, parent_tool_use_id: parent = null }) {
    if (type === 'result') return [...open.keys()]
    if (type === 'assistant') {
      return (Array.isArray(message?.content) ? message.content : []).flatMap(({ type: kind, id }) => inside(parent).find(key => open.get(key).kind === kind && open.get(key).id === id) ?? [])
    }
    if (type !== 'stream_event') return []
    if (event?.type === 'message_start') return inside(parent)
    const key = JSON.stringify([parent, event?.index])
    return open.has(key) && ['content_block_start', 'content_block_stop'].includes(event.type) ? [key] : []
  }

  function liveIn(message, known) {
    if (message?.type === 'item.updated') return { holder: message.item, fields: WRITTEN, hide: (_, text) => hiding({}, known).push(text) }
    if (message?.type !== 'stream_event') return undefined
    const { event, parent_tool_use_id: parent = null } = message
    const key = JSON.stringify([parent, event?.index])
    if (event?.type === 'content_block_start') open.set(key, { parent, kind: event.content_block?.type, id: event.content_block?.id, parts: {} })
    if (event?.type !== 'content_block_delta' || !event.delta) return undefined
    if (!open.has(key)) open.set(key, { parent, parts: {} })
    return { holder: event.delta, fields: Object.keys(event.delta).filter(field => field !== 'type'), hide: (field, text) => piece(open.get(key), message, field, text, known) }
  }

  return {
    line(line, secrets) {
      const known = both(secrets)
      let message
      try { message = JSON.parse(line) } catch { return redact(line, known) }
      const before = message && typeof message === 'object' ? close([...new Set(closedBy(message))], known) : []
      return [...before, JSON.stringify(every(message, known, liveIn(message, known)))].join('\n')
    },
    rest: secrets => close([...open.keys()], both(secrets)).join('\n'),
  }
}

export async function* hiddenText(chunks, secrets) {
  const owner = {}
  const text = new StringDecoder('utf8')
  for await (const chunk of chunks) yield hiding(owner, secrets()).push(text.write(chunk))
  const last = hiding(owner, secrets())
  yield last.push(text.end()) + last.end()
}
