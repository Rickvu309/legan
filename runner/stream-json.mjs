import { basename, isAbsolute, relative, sep } from 'node:path'
import { firstPart } from './cut.mjs'
import { claudeLimits } from './limits.mjs'
import { hiding, redact } from './redact.mjs'
import { claudeTokens } from './tokens.mjs'
import { toolsOffIn } from './tools.mjs'

const WRITING = { Write: 'Writing', Edit: 'Editing', MultiEdit: 'Editing', NotebookEdit: 'Editing' }
const WRITTEN = { Write: 'content', Edit: 'new_string', NotebookEdit: 'new_source' }
const TARGETS = new Set(['file_path', 'notebook_path'])
const DELTA = { text: 'textDelta', write: 'writeDelta' }
const SUGGESTS = /^mcp__legan__suggest_/
const FLUSH_MS = 250
const FLUSH_CHARS = 4096
const hiddenPieces = new WeakSet()

export const isHiddenPiece = event => hiddenPieces.has(event)

export function createStreamParser({ cwd, now = Date.now, streams = [], secrets = [] }) {
  const { clean, file, folder, short } = taskPaths(cwd, secrets)
  const liveWrites = streams.includes(DELTA.write)
  const open = new Map()
  const replies = new Map()
  const shown = new Map()
  let texts = 0
  const flush = livePieces({ streams, now, secrets, clean, folder })
  const settle = id => {
    for (const [key, block] of open) if (block.id === id) return open.delete(key), flush(block, true)
    return []
  }
  const rest = (parent = '') => [...open].filter(([key]) => key.startsWith(parent)).flatMap(([key, block]) => (open.delete(key), flush(block, true)))
  const early = (event, parent) => {
    const key = `${parent}:${event?.index}`
    if (event?.type === 'message_start') return rest(`${parent}:`)
    if (event?.type === 'content_block_start') {
      const block = event.content_block ?? {}
      if (block.type === 'text') {
        if (!streams.includes(DELTA.text)) return open.delete(key), []
        const id = `text-${++texts}`
        open.set(key, { kind: 'text', id, buf: '', out: '', last: -Infinity })
        replies.set(parent, [...replies.get(parent) ?? [], id])
      } else if (block.type === 'tool_use' && Object.hasOwn(WRITING, block.name ?? '')) {
        open.set(key, { kind: 'write', id: block.id, name: block.name, scan: jsonFields(), target: '', buf: '', out: '', last: -Infinity })
      } else if (block.type === 'tool_use' && SUGGESTS.test(block.name ?? '')) {
        shown.set(block.id, null)
        return [{ type: 'step', id: block.id, tool: block.name, label: 'Writing a suggestion', detail: '' }]
      }
      return []
    }
    const block = open.get(key)
    if (!block) return []
    if (event.type === 'content_block_stop') return open.delete(key), flush(block, true)
    if (event.type !== 'content_block_delta') return []
    if (block.kind === 'text' && event.delta?.type === 'text_delta') block.buf += event.delta.text ?? ''
    if (block.kind !== 'write' || event.delta?.type !== 'input_json_delta') return flush(block)
    const out = []
    for (const [field, text, closed] of block.scan(event.delta.partial_json ?? '')) {
      if (TARGETS.has(field) && !block.announced) {
        block.target += text
        if (!closed) continue
        block.announced = true
        shown.set(block.id, null)
        out.push({ type: 'step', id: block.id, tool: block.name, label: `${WRITING[block.name]} ${file(block.target)}`, detail: '' })
        if (!liveWrites) {
          open.delete(key)
          return out
        }
      } else if (liveWrites && field === WRITTEN[block.name]) block.buf += text
    }
    return [...out, ...flush(block)]
  }
  const describe = stepLabels({ file, short })

  return Object.assign(parse, { rest })

  function parse(line) {
    let message
    try {
      message = JSON.parse(line)
    } catch {
      return []
    }
    if (message.type === 'stream_event') return early(message.event, message.parent_tool_use_id ?? '')
    if (message.type === 'rate_limit_event') return [{ type: 'limits', ...claudeLimits(message.rate_limit_info) }]
    if (message.type === 'system') {
      return message.subtype === 'init' ? [{ type: 'started', sessionId: message.session_id, model: message.model, ...(toolsOffIn(message.mcp_servers) && { toolsOff: toolsOffIn(message.mcp_servers) }) }] : []
    }
    if (message.type === 'assistant' && message.message?.model !== '<synthetic>') {
      const parent = message.parent_tool_use_id ?? ''
      return blocks(message).flatMap(block => {
        if (block.type === 'tool_use' && block.name === 'TodoWrite') return [{ type: 'plan', items: planItems(block.input?.todos) }]
        if (block.type === 'tool_use') {
          const [label, detail] = describe(block.name, block.input)
          const rest = settle(block.id)
          if (!shown.has(block.id)) return [...rest, { type: 'step', id: block.id, tool: block.name, label, detail }]
          const suggestion = block.name === 'mcp__legan__suggest_text' || block.name === 'mcp__legan__suggest_record'
          shown.set(block.id, { suggestion, final: { label, detail } })
          return rest
        }
        if (block.type !== 'text') return []
        const [id, ...later] = replies.get(parent) ?? []
        if (id) replies.set(parent, later)
        const rest = id ? settle(id) : []
        if (!block.text.trim()) return rest
        return [...rest, { type: 'text', ...(id && streams.includes(DELTA.text) && { id }), text: clean(block.text) }]
      })
    }
    if (message.type === 'user') {
      return blocks(message).filter(block => block.type === 'tool_result').map(block => {
        const step = shown.get(block.tool_use_id)
        shown.delete(block.tool_use_id)
        return { type: 'stepDone', id: block.tool_use_id, ok: !block.is_error, ...((!block.is_error || step?.suggestion) && step?.final) }
      })
    }
    if (message.type === 'result') {
      const stranded = [...rest(), ...[...shown.keys()].map(id => ({ type: 'stepDone', id, ok: false }))]
      shown.clear()
      if (message.subtype === 'success' && !message.is_error) {
        return [...stranded, { type: 'done', text: clean(message.result ?? ''), costUsd: message.total_cost_usd, durationMs: message.duration_ms, ...claudeTokens(message) }]
      }
      const error = (typeof message.result === 'string' && message.result) || message.errors?.join('\n') || `Claude Code ended with ${message.subtype}.`
      return [...stranded, { type: 'failed', error: clean(error), ...(message.total_cost_usd > 0 && { costUsd: message.total_cost_usd }), ...claudeTokens(message) }]
    }
    return []
  }
}

export function livePieces({ streams, now, secrets, clean, folder }) {
  return (block, force = false) => {
    if (!streams.includes(DELTA[block.kind]) || (block.kind === 'write' && !block.announced)) return []
    if (!force && now() - block.last < FLUSH_MS && block.buf.length < FLUSH_CHARS) return []
    const keep = force ? 0 : held(block.buf, block.kind === 'text' ? folder : '')
    const text = block.buf.slice(0, block.buf.length - keep)
    const hider = hiding(block, secrets)
    block.buf = block.buf.slice(text.length)
    block.out += hider.push(block.kind === 'text' ? clean(text) : text) + (force ? hider.end() : '')
    const { out } = block
    if (!out || (block.kind === 'text' && !block.sent && !out.trim())) return []
    Object.assign(block, { out: '', last: now(), sent: true })
    const piece = { type: DELTA[block.kind], id: block.id, text: out }
    hiddenPieces.add(piece)
    return [piece]
  }
}

export function stepLabels({ file, short }) {
  return (name, input = {}) => {
    switch (name) {
      case 'Write': return [`Wrote ${file(input.file_path)}`, lineCount(input.content)]
      case 'Edit': case 'MultiEdit': return [`Edited ${file(input.file_path)}`, '']
      case 'NotebookEdit': return [`Edited ${file(input.notebook_path)}`, '']
      case 'Read': return [`Read ${file(input.file_path)}`, '']
      case 'Glob': return ['Looked for files', [input.pattern, input.path && file(input.path) !== 'the task folder' && `in ${file(input.path)}`].filter(Boolean).join(' ')]
      case 'Grep': return [`Searched files for “${short(input.pattern)}”`, input.glob || '']
      case 'WebSearch': return [`Searched the web for “${short(input.query)}”`, '']
      case 'WebFetch': return [`Opened ${host(input.url)}`, input.url || '']
      case 'mcp__legan__airdesign_execute': return ['Worked on the slides', '']
      case 'mcp__legan__airdesign_undo_run': return ['Took back changes to the slides', '']
      case 'mcp__legan__airdesign_read_skill': case 'mcp__legan__airdesign_get_app_state': case 'mcp__legan__airdesign_stop_run': return ['Checked the slides', '']
      case 'mcp__legan__read_record': return [`Read ${short(input.key)}`, '']
      case 'mcp__legan__find_records': return input.words ? [`Looked for “${short(input.words)}” in the project`, ''] : ['Looked at what the project has', '']
      case 'mcp__legan__suggest_text': return [`Suggested changes to ${short(input.key)}`, '']
      case 'mcp__legan__suggest_record': return [`Suggested “${short(input.title)}”`, '']
      case 'mcp__legan__take_back': return ['Took back a suggestion', '']
      default: return [`Used ${name.startsWith('mcp__') ? name.split('__').at(-1) : name}`, '']
    }
  }
}

const GONE_HERE = /^(?:Error: )?Session does not exist locally\b/m
const OTHER_PROVIDER = /^(?:Error: )?thread\/resume: thread\/resume failed: (?:This chat uses model provider |failed to load configuration: Cannot change this thread.s model provider )/m
export const conversationGone = (sessionId, text) => !!sessionId
  && (GONE_HERE.test(text) || OTHER_PROVIDER.test(text) || [`No conversation found with session ID: ${sessionId}`, `no rollout found for thread id ${sessionId}`, `No session found with ID: ${sessionId}`].some(words => text.includes(words)))

export function taskPaths(cwd, secrets) {
  const folder = cwd.endsWith(sep) ? cwd.slice(0, -1) : cwd
  return {
    folder,
    clean: text => text.split(folder + sep).join('').split(folder + '/').join('').split(folder).join('the task folder'),
    short: text => {
      const hidden = text ? redact(text, secrets) : ''
      return hidden.length > 60 ? firstPart(hidden, 59).trimEnd() + '…' : hidden
    },
    file: path => {
      if (!path) return 'a file'
      const rel = isAbsolute(path) ? relative(folder, path) : path
      if (!rel) return 'the task folder'
      return rel.startsWith('..') || isAbsolute(rel) ? basename(path) : rel.split(sep).join('/')
    },
  }
}

const PLAN_STATE = { pending: 'pending', in_progress: 'inProgress', completed: 'completed' }
const planItems = (todos = []) => todos.map(t => ({ text: t.content, state: PLAN_STATE[t.status] ?? 'pending' }))

function held(text, folder) {
  const code = text.charCodeAt(text.length - 1)
  const surrogate = code >= 0xd800 && code <= 0xdbff ? 1 : 0
  if (folder && (text.endsWith(folder + '/') || text.endsWith(folder + '\\'))) return 0
  for (let n = Math.min(folder.length, text.length - surrogate); n > 0; n--) {
    if (folder.startsWith(text.slice(text.length - surrogate - n, text.length - surrogate))) return n + surrogate
  }
  return surrogate
}

const ESCAPES = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' }

export function jsonFields() {
  let at = 'start'
  let key = ''
  let text = ''
  let escape = ''
  let depth = 0
  let quoted = false
  return chunk => {
    if (at === 'string' && !escape && typeof chunk === 'string' && chunk && !/["\\]/.test(chunk)) return [[key, chunk, false]]
    const out = []
    for (const ch of chunk) {
      if (at === 'key' || at === 'string') {
        if (escape) {
          escape += ch
          if (escape[1] === 'u' && escape.length < 6) continue
          text += escape[1] === 'u' ? String.fromCharCode(parseInt(escape.slice(2), 16)) : ESCAPES[escape[1]] ?? escape[1]
          escape = ''
        } else if (ch === '\\') escape = ch
        else if (ch !== '"') text += ch
        else if (at === 'key') [key, text, at] = [text, '', 'colon']
        else {
          out.push([key, text, true])
          ;[text, at] = ['', 'after']
        }
      } else if (at === 'nested') {
        if (quoted) {
          if (escape) escape = ''
          else if (ch === '\\') escape = ch
          else if (ch === '"') quoted = false
        } else if (ch === '"') quoted = true
        else if (ch === '{' || ch === '[') depth++
        else if ((ch === '}' || ch === ']') && depth > 0) depth--
        else if (depth === 0 && (ch === ',' || ch === '}')) at = ch === ',' ? 'object' : 'end'
      } else if (at === 'start' && ch === '{') at = 'object'
      else if (at === 'object' && ch === '"') at = 'key'
      else if (at === 'colon' && ch === ':') at = 'value'
      else if (at === 'value' && ch === '"') at = 'string'
      else if (at === 'value' && !/\s/.test(ch)) {
        at = 'nested'
        depth = ch === '{' || ch === '[' ? 1 : 0
      } else if (at === 'after' && ch === ',') at = 'object'
      else if ((at === 'after' || at === 'object') && ch === '}') at = 'end'
    }
    if (at === 'string' && text) {
      out.push([key, text, false])
      text = ''
    }
    return out
  }
}

const blocks = message => Array.isArray(message.message?.content) ? message.message.content : []
function lineCount(text) {
  if (!text) return ''
  const n = text.trimEnd().split('\n').length
  return n === 1 ? '1 line' : `${n} lines`
}
function host(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return 'a web page'
  }
}
