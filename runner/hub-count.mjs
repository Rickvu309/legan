import { redact } from './redact.mjs'

const KINDS = new Set(['chat', 'document', 'message', 'thread', 'factory_chat', 'build', 'test', 'delivery', 'checks'])
const COUNTED = new Set(['/v1/messages', '/v1/responses', '/v1/responses/compact', '/v1/chat/completions'])
const ENDS = new Set(['message_stop', 'response.completed', 'response.incomplete', 'response.failed'])
const READ = new Set([...ENDS, 'message_delta', 'message_start', 'response.created'])

const USAGE = { input_tokens: 'input', output_tokens: 'output', cache_read_input_tokens: 'cached', cache_creation_input_tokens: 'written', input_tokens_details: { cached_tokens: 'inside', cache_write_tokens: 'stored' } }
const ANSWER = { model: 'model', usage: USAGE }
const EVENT = { type: 'type', ...ANSWER, message: ANSWER, response: ANSWER, delta: { stop_reason: 'stop' } }
const CHAT = { model: 'model', usage: { prompt_tokens: 'input', completion_tokens: 'output', prompt_tokens_details: { cached_tokens: 'inside' } } }
const TEXTS = new Set(['type', 'model', 'stop'])

const MAX_TOKEN = 1024
const MAX_COUNT = 1e9
const ASKED_BYTES = 1024 * 1024
const NAME_LENGTH = 100
const KEYS = /lg[a-z]_[\w-]{20}|sk-[\w-]{16}/
const HOST = /^(?:\[[\da-f:.]+\](?::\d+)?|\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?|[\w.-]+:\d+(?=\/))(?:\/|$)/i
const FOLDER = /^(?:[/~]|[a-z]:\\|\\\\)/i
const OTHER = 'other'

const [NEWLINE, RETURN, QUOTE, COMMA, COLON, BACKSLASH] = Buffer.from('\n\r",:\\')
const [OPEN, CLOSE, OPEN_LIST, CLOSE_LIST] = Buffer.from('{}[]')
const DATA = Buffer.from('data:')

function jsonReader({ shape, onType = () => true, onObject, onList = () => {} }) {
  const token = Buffer.allocUnsafe(MAX_TOKEN)
  const parents = []
  let found, node, target, skipped, inText, escaped, isName, atName, keeps, size

  function reset() {
    parents.length = 0
    found = {}
    node = target = null
    skipped = 0
    inText = escaped = isName = atName = keeps = false
    size = 0
  }

  const keep = byte => {
    if (size < MAX_TOKEN) token[size] = byte
    size++
  }

  function endText() {
    inText = false
    const raw = size > MAX_TOKEN ? null : token.toString('utf8', 0, size)
    const text = raw?.includes('\\') ? JSON.parse(`"${raw}"`) : raw
    size = 0
    keeps = false
    if (isName) {
      target = text !== null && Object.hasOwn(node, text) ? node[text] : null
      return true
    }
    if (text !== null) found[target] = text
    return target !== 'type' || onType(text)
  }

  function endNumber() {
    if (!size) return
    const number = size > MAX_TOKEN ? NaN : Number(token.toString('latin1', 0, size))
    size = 0
    if (Number.isInteger(number) && !TEXTS.has(target)) found[target] = number
  }

  function skipText(bytes, from, to) {
    let after = escaped
    let at = from
    for (; at < to; at++) {
      const byte = bytes[at]
      if (after) after = false
      else if (byte === BACKSLASH) after = true
      else if (byte === QUOTE) break
    }
    escaped = after
    inText = at === to
    return at
  }

  function read(bytes, from, to) {
    for (let at = from; at < to; at++) {
      if (inText && !keeps) {
        at = skipText(bytes, at, to)
        continue
      }
      const byte = bytes[at]
      if (inText) {
        if (byte === QUOTE && !escaped) {
          if (!endText()) { reset(); return false }
          continue
        }
        escaped = byte === BACKSLASH && !escaped
        keep(byte)
      } else if (byte === QUOTE) {
        inText = true
        isName = atName
        keeps = !skipped && node !== null && (atName || TEXTS.has(target))
      } else if (skipped) {
        if (byte === OPEN || byte === OPEN_LIST) skipped++
        else if (byte === CLOSE || byte === CLOSE_LIST) skipped--
      } else if (byte === OPEN && (node === null || (target !== null && typeof target === 'object'))) {
        parents.push(node)
        node = node === null ? shape : target
        atName = true
      } else if (byte === OPEN || byte === OPEN_LIST) {
        if (node === null) onList()
        skipped = 1
      } else if (byte === COLON) {
        atName = false
      } else if (byte === COMMA) {
        endNumber()
        atName = true
      } else if (byte === CLOSE) {
        endNumber()
        if (node === null) throw new SyntaxError()
        node = parents.pop()
        target = null
        atName = false
        if (node === null) {
          const whole = found
          reset()
          onObject(whole)
        }
      } else if (byte > 32 && typeof target === 'string' && !atName) {
        keep(byte)
      }
    }
    return true
  }

  reset()
  return { read, open: () => node !== null || skipped > 0 || inText }
}

function answerReader(form) {
  const chat = form === 'chat'
  const seen = {}
  let total = false
  let ended = false
  let whole = null
  let matched = 0
  let ignored = false
  const json = jsonReader({
    shape: chat ? CHAT : EVENT,
    onList: () => { ended ||= chat },
    onType: type => whole || READ.has(type),
    onObject({ type, stop, ...found }) {
      if (!whole && !chat && !READ.has(type)) return
      Object.assign(seen, found)
      total ||= found.output !== undefined && type !== 'message_start' && type !== 'response.created'
      ended ||= whole || ENDS.has(type) || stop !== undefined
    },
  })

  function lines(bytes, from) {
    for (let at = from; at < bytes.length;) {
      const found = bytes.indexOf(NEWLINE, at)
      const end = found < 0 ? bytes.length : found
      while (at < end && matched >= 0 && matched < DATA.length) {
        const byte = bytes[at++]
        if (byte === DATA[matched]) matched++
        else if (byte !== RETURN || matched) matched = -1
      }
      if (matched === DATA.length && !ignored) ignored = !json.read(bytes, at, end)
      if (found < 0) return
      if (matched === 0) {
        if (json.open()) throw new SyntaxError()
        ignored = false
      }
      matched = 0
      at = end + 1
    }
  }

  return {
    seen,
    complete: () => total && ended,
    take(bytes) {
      let from = 0
      if (whole === null) {
        while (from < bytes.length && bytes[from] <= 32) from++
        if (from === bytes.length) return
        whole = bytes[from] === OPEN
      }
      if (whole) json.read(bytes, from, bytes.length)
      else lines(bytes, from)
    },
  }
}

function modelAsked(body) {
  let model = null
  const json = jsonReader({ shape: { model: 'type' }, onType: text => { model = text; return false }, onObject() {} })
  const until = Math.min(body.length, ASKED_BYTES)
  try {
    for (let at = 0; at < until; at += 4096) {
      if (!json.read(body, at, Math.min(at + 4096, until))) break
    }
  } catch {
    return null
  }
  return model
}

function nameOf(text, key) {
  if (!text || (key && text.includes(key)) || KEYS.test(text) || redact(text) !== text) return null
  const path = text.replace(HOST, '')
  const name = FOLDER.test(path) ? path.split(/[\\/]/).at(-1) : path
  return name && name.length <= NAME_LENGTH && !name.includes('://') && !/[\s\p{C}]/u.test(name) ? name : null
}

function numbers({ input, output, cached = 0, written = 0, inside = 0, stored = 0 }, form) {
  const count = form !== 'anthropic' ? { fresh: input - inside - stored, cached: inside, written: stored, output } : { fresh: input, cached, written, output }
  return Object.values(count).every(number => Number.isInteger(number) && number >= 0 && number <= MAX_COUNT) ? count : null
}

export function createCount({ form, path }, { key, headers }) {
  if (!COUNTED.has(path)) return null
  const reader = answerReader(form)
  let asked = null
  let began = false
  let broken = false
  const safely = (act, bytes) => {
    if (broken) return null
    try {
      return act(bytes)
    } catch {
      broken = true
      return null
    }
  }
  return {
    begin(answer, body) {
      began = true
      asked = modelAsked(body)
      broken ||= (answer.headers['content-encoding'] ?? 'identity').trim().toLowerCase() !== 'identity'
      answer.on('data', piece => safely(reader.take, piece))
    },
    read() {
      if (!began) return null
      const count = !broken && reader.complete() ? numbers(reader.seen, form) : null
      const kind = headers['x-legan-work']
      return {
        model: nameOf(reader.seen.model, key) ?? nameOf(asked, key) ?? OTHER,
        kind: KINDS.has(kind) ? kind : null,
        ...(count ?? { fresh: 0, cached: 0, written: 0, output: 0 }),
        counted: count !== null,
      }
    },
  }
}
