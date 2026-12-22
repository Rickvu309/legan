import { basename, isAbsolute, relative, sep } from 'node:path'

const WRITING = { Write: 'Writing', Edit: 'Editing', MultiEdit: 'Editing', NotebookEdit: 'Editing' }
const TARGET = /"(?:file_path|notebook_path)"\s*:\s*"((?:[^"\\]|\\.)*)"/
const TARGET_WITHIN = 4096

export function createStreamParser({ cwd }) {
  const { clean, file } = taskPaths(cwd)
  const writing = new Map()
  const shown = new Map()
  const early = event => {
    if (event?.type === 'message_start') writing.clear()
    if (event?.type === 'content_block_start' && Object.hasOwn(WRITING, event.content_block?.name ?? '')) writing.set(event.index, { ...event.content_block, json: '' })
    const block = event?.type === 'content_block_delta' && event.delta?.type === 'input_json_delta' ? writing.get(event.index) : null
    if (!block) return []
    block.json += event.delta.partial_json ?? ''
    const target = TARGET.exec(block.json)?.[1]
    if (target === undefined && block.json.length < TARGET_WITHIN) return []
    writing.delete(event.index)
    if (target === undefined) return []
    shown.set(block.id, null)
    return [{ type: 'step', id: block.id, tool: block.name, label: `${WRITING[block.name]} ${file(unquote(target))}`, detail: '' }]
  }
  const describe = (name, input = {}) => {
    switch (name) {
      case 'Write': return [`Wrote ${file(input.file_path)}`, lineCount(input.content)]
      case 'Edit': case 'MultiEdit': return [`Edited ${file(input.file_path)}`, '']
      case 'NotebookEdit': return [`Edited ${file(input.notebook_path)}`, '']
      case 'Read': return [`Read ${file(input.file_path)}`, '']
      case 'Glob': return ['Looked for files', [input.pattern, input.path && file(input.path) !== 'the task folder' && `in ${file(input.path)}`].filter(Boolean).join(' ')]
      case 'Grep': return [`Searched files for “${short(input.pattern)}”`, input.glob || '']
      case 'WebSearch': return [`Searched the web for “${short(input.query)}”`, '']
      case 'WebFetch': return [`Opened ${host(input.url)}`, input.url || '']
      default: return [`Used ${name.startsWith('mcp__') ? name.split('__').at(-1) : name}`, '']
    }
  }

  return function parse(line) {
    let message
    try {
      message = JSON.parse(line)
    } catch {
      return []
    }
    if (message.type === 'stream_event') return early(message.event)
    if (message.type === 'system') {
      return message.subtype === 'init' ? [{ type: 'started', sessionId: message.session_id, model: message.model }] : []
    }
    if (message.type === 'assistant' && message.message?.model !== '<synthetic>') {
      return blocks(message).flatMap(block => {
        if (block.type === 'tool_use' && block.name === 'TodoWrite') return [{ type: 'plan', items: planItems(block.input?.todos) }]
        if (block.type === 'tool_use') {
          const [label, detail] = describe(block.name, block.input)
          if (!shown.has(block.id)) return [{ type: 'step', id: block.id, tool: block.name, label, detail }]
          shown.set(block.id, { label, detail })
          return []
        }
        if (block.type === 'text' && block.text.trim()) return [{ type: 'text', text: clean(block.text) }]
        return []
      })
    }
    if (message.type === 'user') {
      return blocks(message).filter(block => block.type === 'tool_result').map(block => {
        const final = shown.get(block.tool_use_id)
        shown.delete(block.tool_use_id)
        return { type: 'stepDone', id: block.tool_use_id, ok: !block.is_error, ...final }
      })
    }
    if (message.type === 'result') {
      if (message.subtype === 'success' && !message.is_error) {
        return [{ type: 'done', text: clean(message.result ?? ''), costUsd: message.total_cost_usd, durationMs: message.duration_ms }]
      }
      const error = (typeof message.result === 'string' && message.result) || message.errors?.join('\n') || `Claude Code ended with ${message.subtype}.`
      return [{ type: 'failed', error: clean(error) }]
    }
    return []
  }
}

export function taskPaths(cwd) {
  const folder = cwd.endsWith(sep) ? cwd.slice(0, -1) : cwd
  return {
    clean: text => text.split(folder + sep).join('').split(folder + '/').join('').split(folder).join('the task folder'),
    file: path => {
      if (!path) return 'a file'
      const rel = isAbsolute(path) ? relative(folder, path) : path
      if (!rel) return 'the task folder'
      return rel.startsWith('..') || isAbsolute(rel) ? basename(path) : rel.split(sep).join('/')
    },
  }
}

export const short = text => !text ? '' : text.length > 60 ? text.slice(0, 59).trimEnd() + '…' : text

const PLAN_STATE = { pending: 'pending', in_progress: 'inProgress', completed: 'completed' }
const planItems = (todos = []) => todos.map(t => ({ text: t.content, state: PLAN_STATE[t.status] ?? 'pending' }))

function unquote(raw) {
  try {
    return JSON.parse(`"${raw}"`)
  } catch {
    return raw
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
