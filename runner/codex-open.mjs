import { createHash } from 'node:crypto'
import { accessSync, constants, lstatSync, readdirSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { prepareTurn } from './codex-turn.mjs'
import { newer } from './restart.mjs'
import { midway } from './open-input.mjs'
import { managedCodex } from './source.mjs'

export function codexDiagnostic(stderr) {
  return stderr.split('\n').filter(line => ![
    'Warning: -c/--config for web_search is deprecated. Use --web-search <MODE>.',
    'Warning: -c/--config for model_reasoning_summary is deprecated. Use --reasoning-summary <VALUE>.',
  ].includes(line.trim())).join('\n')
}

const home = () => process.env.CODEX_HOME || join(homedir(), '.codex')

function entry(path) {
  try { return lstatSync(path) } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

export function withoutRules({ task, servers, missedSkills }, own = home(), system = '/etc/codex') {
  if (process.env.CODEX_API_KEY || !servers || missedSkills || !isAbsolute(own) || !isAbsolute(task)) return false
  try {
    if (managedCodex({ folder: system, own })) return false
    const folders = new Set([system, own, join(homedir(), '.codex')])
    for (let here = task; ; here = dirname(here)) {
      folders.add(join(here, '.codex'))
      if (dirname(here) === here) break
    }
    for (const folder of folders) {
      const found = entry(folder)
      if (!found) continue
      if (!found.isDirectory()) return false
      const rules = join(folder, 'rules')
      const info = entry(rules)
      if (info && (!info.isDirectory() || readdirSync(rules).length)) return false
      for (const name of ['config.toml', 'requirements.toml', 'managed_config.toml']) {
        const file = join(folder, name)
        const config = entry(file)
        if (!config) continue
        if (!config.isFile() || name !== 'config.toml') return false
        accessSync(file, constants.R_OK)
      }
    }
    return true
  } catch {
    return false
  }
}

const receipt = (turn, number, text) => createHash('sha256').update(JSON.stringify([turn, number, text])).digest('hex')

async function kept(session, [turn], own = home()) {
  if (!session || !turn) return null
  try {
    const folder = join(own, 'sessions')
    const files = (await readdir(folder, { recursive: true, withFileTypes: true })).filter(file => file.isFile() && file.name.endsWith(`-${session}.jsonl`))
    if (files.length !== 1) return null
    const found = new Set()
    const seen = new Set()
    for (const line of (await readFile(join(files[0].parentPath, files[0].name), 'utf8')).split('\n')) {
      if (!line.includes(turn)) continue
      const { type, payload } = JSON.parse(line)
      if (type !== 'event_msg' || payload?.type !== 'item_completed' || payload.thread_id !== session || payload.turn_id !== turn) continue
      const { item } = payload
      if (item?.type !== 'UserMessage' || seen.has(item.id)) continue
      const text = item.content?.[0]?.text
      if (!item.id || typeof text !== 'string' || item.content.length !== 1) return null
      seen.add(item.id)
      found.add(found.size ? receipt(turn, found.size, text) : turn)
    }
    return found
  } catch {
    return null
  }
}

const input = text => [{ type: 'text', text }]
const types = { commandExecution: 'command_execution', fileChange: 'file_change', mcpToolCall: 'mcp_tool_call', webSearch: 'web_search', agentMessage: 'agent_message', reasoning: 'reasoning', collabAgentToolCall: 'collab_tool_call' }
const tools = new Set(['imageView', 'imageGeneration', 'dynamicToolCall', 'sleep'])

function translated(item, version) {
  const type = Object.hasOwn(types, item.type) ? types[item.type] : tools.has(item.type) && version && !newer('0.180.0', version) ? 'tool_call' : null
  if (!type) return
  return {
    ...item, type, exit_code: item.exitCode, aggregated_output: item.aggregatedOutput,
    ...(item.type === 'reasoning' && { text: item.summary?.join('\n') }),
    ...(item.type === 'fileChange' && { changes: item.changes.map(change => ({ ...change, kind: change.kind?.type ?? change.kind })) }),
  }
}

function errorWords(error) {
  return error?.additionalDetails ? `${error.message} (${error.additionalDetails})` : error?.message
}

function step(method, params, version) {
  try {
    if (method === 'turn/plan/updated') return { type: 'item.updated', item: { type: 'todo_list', items: params.plan.map(({ step, status }) => ({ text: step, completed: status === 'completed' })) } }
    const item = translated(params.item, version)
    if (item) return { type: method.replace('/', '.'), item }
  } catch {}
}

export function codexInput({ stdin, cwd, sessionId, model, source, readOnly, profile, version, onState, onWrite, onTimeout, onFallback = onTimeout }) {
  const preparation = prepareTurn({ cwd, sessionId, model, source, readOnly, profile })
  let submitted = false
  let timedOut = false
  let next = 0
  let threadId
  let turnId
  let prompt
  let usage
  let closed = false
  let disabled = false
  let begun = false
  let sending = false
  let count = 0
  const pending = new Map()
  const messages = new Map()
  const seen = new Set()
  const write = value => stdin.write(JSON.stringify(value) + '\n')
  const request = (method, params, message) => {
    const id = ++next
    pending.set(id, { method, message, timer: setTimeout(submitted ? timeout : fallback, 60000).unref() })
    write({ method, params, id })
  }
  const close = () => {
    if (closed) return
    closed = true
    for (const { timer } of pending.values()) clearTimeout(timer)
    pending.clear()
    if (!stdin.destroyed) stdin.end()
  }
  function timeout() {
    if (closed) return
    timedOut = true
    close()
    onTimeout()
  }
  function fallback() {
    if (closed || submitted) return
    close()
    onFallback()
  }
  stdin.on('error', () => submitted ? close() : fallback())
  const fail = message => {
    close()
    return { type: 'turn.failed', error: { message } }
  }
  function send() {
    if (closed || !turnId || sending) return
    const message = [...messages.values()].find(m => !m.sent && m.state === 'taken')
    if (!message) return
    sending = message.sent = true
    onWrite(receipt(turnId, ++count, message.text), message.id)
    request('turn/steer', { threadId, expectedTurnId: turnId, input: input(message.text) }, message)
  }
  function answer({ id, result, error }) {
    const call = pending.get(id)
    if (!call) return
    clearTimeout(call.timer)
    pending.delete(id)
    if (call.message) {
      sending = false
      if (error) {
        disabled = true
        for (const m of messages.values()) if ((!m.sent || m === call.message) && m.state === 'taken') onState(m.id, m.state = 'late')
      } else send()
      return
    }
    if (!submitted) {
      if (error || !result) return fallback()
      if (call.method === 'initialize') write({ method: 'initialized' })
      const { done, value } = preparation.next(result)
      if (!done) return request(...value)
      if (!value) return fallback()
      threadId = value.threadId
      submitted = true
      request('turn/start', { ...value, input: input(prompt) })
      return { type: 'thread.started', thread_id: threadId }
    }
    if (error) return fail(error.message)
    turnId = result?.turn?.id
    if (!turnId) return fail('Codex did not start the turn.')
    onWrite(turnId)
    send()
  }
  function hear({ id, method, params, ...reply }) {
    if (closed) return
    if (id !== undefined) {
      if (!method) return answer({ id, ...reply })
      write({ id, error: { code: -32601, message: 'Unsupported request.' } })
      return
    }
    if (!turnId || params?.threadId !== threadId || (params.turnId ?? params.turn?.id) !== turnId) return
    const { item, turn } = params
    if (method === 'item/started' || method === 'item/completed') {
      if (item?.type !== 'userMessage') return step(method, params, version)
      if (method !== 'item/completed' || !item.id || seen.has(item.id)) return
      seen.add(item.id)
      if (!begun) begun = true
      else {
        const message = [...messages.values()].find(m => m.sent && m.state === 'taken' && m.text === item.content?.[0]?.text)
        if (message) onState(message.id, message.state = 'read')
      }
    }
    if (method === 'thread/tokenUsage/updated') usage = params.tokenUsage?.total
    if (method === 'turn/plan/updated') return step(method, params, version)
    if (method === 'error') return { type: 'error', message: errorWords(params.error) }
    if (method === 'turn/completed') {
      close()
      if (turn.status !== 'completed') return fail(errorWords(turn.error) ?? turn.status)
      return { type: 'turn.completed', usage: usage && { input_tokens: usage.inputTokens, cached_input_tokens: usage.cachedInputTokens, cache_write_input_tokens: usage.cacheWriteInputTokens, output_tokens: usage.outputTokens } }
    }
  }
  return {
    get problem() { return timedOut ? 'Codex did not answer in time.' : null },
    get preparing() { return !submitted && prompt !== undefined },
    get begun() { return begun },
    first(text) {
      if (closed) return 'late'
      prompt = text
      request('initialize', { clientInfo: { name: 'legan', version: '1' }, capabilities: { experimentalApi: true } })
      return 'taken'
    },
    say({ id, text }) {
      if (messages.has(id)) return messages.get(id).state
      if (disabled || closed) return 'late'
      messages.set(id, { id, text: midway(text), state: 'taken' })
      send()
      return 'taken'
    },
    unsay(id) {
      const message = messages.get(id)
      if (message) onState(id, message.state)
    },
    hear(line) {
      try { return JSON.stringify(hear(JSON.parse(line))) ?? null } catch {
        if (submitted) return JSON.stringify(fail('Codex sent an invalid response.'))
        fallback()
        return null
      }
    },
    ended() { close(); return 'over' },
    leave() { close(); return { hard: false } },
    disable() { disabled = true },
    close,
  }
}

export const CODEX_OPEN = {
  args: [], create: codexInput, kept, messagesStay: true, systems: ['linux', 'darwin'], check: withoutRules,
  accepts: ({ hub, factory, mode }) => !hub && !factory && mode !== 'chat',
}
