import { resolve } from 'node:path'
import { grokRefusal, placeOf } from './grok-guard.mjs'
import { readLine } from './grok-prompt.mjs'
import { grokSignIn } from './reach.mjs'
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
const WRITES = new Set(['write', 'search_replace'])
const REFUSED = /^(?:Hook denied: |Tool `[^`]*` was not executed: Denied by permission policy\b|Tool `[^`]*` failed: IO Error: .*\(os error (?:1|13|30)\)$)/
const WEB = new Set(['web_search', 'web_fetch'])
const STATE = { pending: 'pending', in_progress: 'inProgress', completed: 'completed' }
const ENDS_TEXT = new Set(['thought', 'tool_call', 'end', 'error'])
const ENDS_THOUGHT = new Set(['text', 'tool_call', 'end', 'error'])
const ANSWERS = new Set(['text', 'thought', 'tool_call', 'plan', 'usage'])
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

const toldIn = content => Array.isArray(content) ? words(content[0]?.content?.text) : ''
const mayBeWritten = (path, folder) => !grokRefusal({ tool: 'write', input: { file_path: placeOf(path, folder), content: '' }, limits: { folder, reads: [], writes: true, web: false, tools: [], closed: [], never: [], signIn: grokSignIn() } })

function statusOf(message) {
  try {
    const { http_status: status } = JSON.parse(message.slice(message.indexOf('{')))
    if (status) return status
  } catch {}
  return Number(/\bAPI error \(status (\d{3})\b/.exec(message)?.[1])
}

export const grokServiceFailed = message => statusOf(message) >= 500

export function grokTrouble(message, source = false) {
  if (!grokServiceFailed(message)) return `${NAME} stopped with an error that Legan doesn’t know. If it changed files, they were not sent. Start the work again. If it happens again, choose another agent.`
  return source ? 'The AI address had a problem, so this work ended. If it changed files, they were not sent. Start the work again in a few minutes, or choose another account.' : `${NAME}’s service had a problem, so this work ended. If it changed files, they were not sent. Start the work again in a few minutes.`
}

const NONE = { fresh: 0, cached: 0, written: 0, output: 0 }
const sum = (one, two) => Object.fromEntries(Object.keys(NONE).map(name => [name, one[name] + two[name]]))

function withEarlier(found, earlier, model) {
  if (nothing(earlier)) return found
  if (!found.tokens) return { tokens: { total: { [model ?? '']: earlier }, turn: earlier } }
  const { total, turn = NONE } = found.tokens
  const names = Object.keys(total)
  const name = names.length === 1 ? names[0] : model ?? ''
  return { tokens: { total: { ...total, [name]: sum(total[name] ?? NONE, earlier) }, turn: sum(turn, earlier) } }
}

export function createGrokParser({ cwd, sessionId, model, now = Date.now, streams = [], secrets = [], reasonOf = () => null, source = false, before = {} }) {
  const { clean, file, folder, short } = taskPaths(cwd, secrets)
  const describe = stepLabels({ file, short })
  const flush = livePieces({ streams, now, secrets, clean, folder })
  const open = new Map()
  let started = false
  let texts = before.texts ?? 0
  let live = null
  let thinking = ''
  let reply = ''
  let plan = null
  let web = before.web ?? false
  let unclear = before.unclear ?? false
  const earlier = before.counts ?? NONE
  let counts = NONE
  let ended = false
  let refused = false
  let trouble = null
  let shutOut = before.shutOut ?? false
  let wrote = before.wrote ?? false
  let stepped = false
  let answering = false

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
    const left = [...open.keys()].map(id => ({ type: 'stepDone', id, ok: false }))
    open.clear()
    return left
  }
  const tokens = message => withEarlier(tokensOf(message, model), earlier, model)
  const costOf = message => nothing(earlier) ? message.total_cost_usd : undefined
  const spent = message => ({ ...(costOf(message) > 0 && { costUsd: message.total_cost_usd }), ...tokens(message) })
  const failed = (message, more) => {
    const known = reasonOf(message)
    if (!known) trouble = sentenceOf(message) || 'an error without words'
    return { type: 'failed', error: known?.error ?? grokTrouble(message, source), ...(known?.reason && { reason: known.reason }), ...(known?.limit && { limit: known.limit }), ...more }
  }

  const called = ({ toolCallId: id, toolName, rawInput }) => {
    if (typeof id !== 'string' || typeof toolName !== 'string') return []
    const input = rawInput && typeof rawInput === 'object' ? rawInput : {}
    const [tool, given] = toolOf(toolName, input, cwd)
    if (WEB.has(toolName)) web = true
    else if (tool === toolName && toolName !== 'todo_write') unclear = true
    if (toolName === 'todo_write' || open.has(id)) return []
    stepped = true
    open.set(id, WRITES.has(toolName) ? words(input.file_path) : null)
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
      return { type: 'done', text: clean(reply), costUsd: costOf(message), ...tokens(message) }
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
      case 'tool_call_update': {
        const { toolCallId: id, status } = message
        if (!['completed', 'failed'].includes(status) || !open.has(id)) return []
        const path = open.get(id)
        open.delete(id)
        const ok = status === 'completed'
        if (path && ok) wrote = true
        if (path && !ok && REFUSED.test(toldIn(message.content)) && mayBeWritten(path, cwd)) shutOut = true
        return [{ type: 'stepDone', id, ok }]
      }
      case 'plan': return planned(message)
      case 'usage': {
        const { turn } = claudeTokens({ modelUsage: { [model ?? '']: asModel(message.usage ?? {}) }, usage: message.usage }).tokens ?? {}
        if (turn) counts = sum(counts, turn)
        return []
      }
      case 'end': return [...stranded(), over(message)]
      case 'error':
        refused = !open.size && statusOf(words(message.message)) === 401
        return [...stranded(), failed(words(message.message), spent(message))]
      default: return []
    }
  }

  const soFar = () => ({ answering, texts: live ? texts - 1 : texts, web, unclear, shutOut, wrote, stepped, counts: sum(earlier, counts) })

  return Object.assign(parse, { soFar, working: () => open.size > 0, refused: () => refused, trouble: () => trouble, shutOut: () => shutOut && !wrote, rest: () => live ? flush(live.block, true) : [], usedWeb: () => web || (ended && !unclear ? false : undefined), whole })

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
    answering ||= ANSWERS.has(message.type)
    return [...begun, ...(ENDS_THOUGHT.has(message.type) ? thoughtOver() : []), ...(ENDS_TEXT.has(message.type) ? textOver() : []), ...take(message)]
  }
}
