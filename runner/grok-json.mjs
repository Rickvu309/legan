import { resolve } from 'node:path'
import { readLine } from './grok-prompt.mjs'
import { livePieces, stepLabels, taskPaths } from './stream-json.mjs'
import { claudeTokens } from './tokens.mjs'

const NAME = 'Grok Build'
const OWN_TOOL = /^legan__([a-z_]+)$/
const TOOLS = {
  read_file: ['Read', input => ({ file_path: input.target_file })],
  write: ['Write', input => ({ file_path: input.file_path, content: input.content })],
  search_replace: ['Edit', input => ({ file_path: input.file_path })],
  list_dir: ['Glob', (input, cwd) => ({ path: resolve(cwd, words(input.target_directory)) })],
  grep: ['Grep', input => ({ pattern: input.pattern, glob: input.glob })],
  web_search: ['WebSearch', input => ({ query: input.query })],
}
const WEB = new Set(['web_search', 'web_fetch'])
const STATE = { pending: 'pending', in_progress: 'inProgress', completed: 'completed' }
const ENDS_TEXT = new Set(['thought', 'tool_call', 'end', 'error'])
const ENDS_THOUGHT = new Set(['text', 'tool_call', 'end', 'error'])
const ENDED = {
  cancelled: `${NAME} stopped before it finished. Try again.`,
  max_tokens: `The answer got too long for ${NAME} before it was finished. Ask for a smaller part, then try again.`,
  max_turn_requests: `${NAME} used all its steps for this answer before it finished. Ask for a smaller part, then try again.`,
  refusal: `${NAME} declined this request.`,
}

const words = value => typeof value === 'string' ? value : ''

const asModel = ({ input_tokens, cache_read_input_tokens, cache_creation_input_tokens, output_tokens }) => ({ inputTokens: input_tokens, cacheReadInputTokens: cache_read_input_tokens, cacheCreationInputTokens: cache_creation_input_tokens, outputTokens: output_tokens })
const nothing = counts => Object.values(counts).every(count => !count)

function tokensOf({ modelUsage, usage }, model) {
  const found = claudeTokens({ modelUsage, usage })
  const names = Object.keys(found.tokens?.total ?? {})
  if (!names.length || !Object.values(found.tokens.total).every(nothing)) return found
  const whole = claudeTokens({ modelUsage: { [names.length === 1 ? names[0] : model ?? '']: asModel(usage ?? {}) }, usage })
  return whole.tokens && !Object.values(whole.tokens.total).every(nothing) ? whole : found
}

function toolOf(name, input, cwd) {
  const own = name === 'use_tool' && OWN_TOOL.exec(input.tool_name)?.[1]
  if (own) return [`mcp__legan__${own}`, input.tool_input ?? {}]
  if (!Object.hasOwn(TOOLS, name)) return [name, {}]
  const [tool, given] = TOOLS[name]
  return [tool, given(input, cwd)]
}

function sentenceOf(message) {
  const at = message.indexOf('{')
  try {
    const { message: inner } = JSON.parse(message.slice(at))
    if (typeof inner === 'string') message = inner
  } catch {}
  return message.replace(/\n\s*\n\s+Model:[\s\S]*$/, '').trim()
}

export function createGrokParser({ cwd, sessionId, model, now = Date.now, streams = [], secrets = [], reasonOf = () => null }) {
  const { clean, file, folder, short } = taskPaths(cwd, secrets)
  const describe = stepLabels({ file, short })
  const flush = livePieces({ streams, now, secrets, clean, folder })
  const open = new Set()
  let started = false
  let texts = 0
  let live = null
  let thinking = ''
  let reply = ''
  let plan = null
  let web = false
  let unclear = false
  let ended = false

  const thoughtOver = () => {
    const text = clean(thinking)
    thinking = ''
    return text.trim() ? [{ type: 'text', text }] : []
  }
  const textOver = () => {
    if (!live) return []
    const { block, text } = live
    live = null
    const rest = flush(block, true)
    if (!text.trim()) return rest
    reply = text
    return [...rest, { type: 'text', ...(streams.includes('textDelta') && { id: block.id }), text: clean(text) }]
  }
  const stranded = () => {
    const left = [...open].map(id => ({ type: 'stepDone', id, ok: false }))
    open.clear()
    return left
  }
  const spent = message => ({ ...(message.total_cost_usd > 0 && { costUsd: message.total_cost_usd }), ...tokensOf(message, model) })
  const failed = (message, more) => {
    const known = reasonOf(message)
    return { type: 'failed', error: clean(known?.error ?? (sentenceOf(message) || `${NAME} stopped with an error. Try again.`)), ...(known?.reason && { reason: known.reason }), ...(known?.limit && { limit: known.limit }), ...more }
  }

  const called = ({ toolCallId: id, toolName, rawInput }) => {
    if (typeof id !== 'string' || typeof toolName !== 'string') return []
    const input = rawInput && typeof rawInput === 'object' ? rawInput : {}
    const [tool, given] = toolOf(toolName, input, cwd)
    if (WEB.has(toolName)) web = true
    else if (tool === toolName && toolName !== 'todo_write') unclear = true
    if (toolName === 'todo_write' || open.has(id)) return []
    open.add(id)
    const [label, detail] = describe(tool, given)
    return [{ type: 'step', id, tool, label, detail }]
  }

  const planned = ({ entries }) => {
    if (!Array.isArray(entries)) return []
    const items = entries.map(entry => ({ text: words(entry?.content), state: STATE[entry?.status] ?? 'pending' }))
    const next = JSON.stringify(items)
    if (next === plan) return []
    plan = next
    return [{ type: 'plan', items }]
  }

  const over = message => {
    ended = true
    if (message.stopReason === 'end_turn') {
      if (!reply.trim()) return { type: 'failed', error: `${NAME} ended without an answer. Try again.`, ...spent(message) }
      return { type: 'done', text: clean(reply), costUsd: message.total_cost_usd, ...tokensOf(message, model) }
    }
    if (words(message.error)) return failed(message.error, spent(message))
    const reason = words(message.stopReason)
    return { type: 'failed', error: Object.hasOwn(ENDED, reason) ? ENDED[reason] : `${NAME} stopped for a reason Legan doesn’t know. Try again.`, ...spent(message) }
  }

  const take = message => {
    switch (message.type) {
      case 'text':
        live ??= { block: { kind: 'text', id: `text-${++texts}`, buf: '', out: '', last: -Infinity }, text: '' }
        live.text += words(message.data)
        live.block.buf += words(message.data)
        return flush(live.block)
      case 'thought':
        thinking += words(message.data)
        return []
      case 'tool_call': return called(message)
      case 'tool_call_update': return ['completed', 'failed'].includes(message.status) && open.delete(message.toolCallId) ? [{ type: 'stepDone', id: message.toolCallId, ok: message.status === 'completed' }] : []
      case 'plan': return planned(message)
      case 'end': return [...stranded(), over(message)]
      case 'error': return [...stranded(), failed(words(message.message), spent(message))]
      default: return []
    }
  }

  return Object.assign(parse, { rest: () => live ? flush(live.block, true) : [], usedWeb: () => web || (ended && !unclear ? false : undefined), whole })

  function whole(kept) {
    const text = words(kept).trim()
    return text && reply.trim().endsWith(text) ? clean(kept) : null
  }

  function parse(line) {
    let message
    try {
      message = readLine(line)
    } catch {
      if (line.trim()) unclear = true
      return []
    }
    if (typeof message?.type !== 'string') return []
    const begun = started || message.type === 'error' ? [] : [{ type: 'started', sessionId }]
    started ||= begun.length > 0
    return [...begun, ...(ENDS_THOUGHT.has(message.type) ? thoughtOver() : []), ...(ENDS_TEXT.has(message.type) ? textOver() : []), ...take(message)]
  }
}
