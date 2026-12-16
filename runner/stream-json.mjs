import { basename, isAbsolute, relative, sep } from 'node:path'

// Turns Claude Code's `--output-format stream-json` lines into the task events the app understands:
//   { type: 'started', sessionId, model }  { type: 'step', id, tool, label, detail }  { type: 'stepDone', id, ok }
//   { type: 'text', text }  { type: 'plan', items }  { type: 'done', text, costUsd, durationMs }  { type: 'failed', error }
// TodoWrite is the plan, so it becomes a plan event, not a step.
// cwd is the task folder. Labels and replies name files relative to it and never show absolute paths.
export function createStreamParser({ cwd }) {
  const { clean, file } = taskPaths(cwd)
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
    if (message.type === 'system') {
      return message.subtype === 'init' ? [{ type: 'started', sessionId: message.session_id, model: message.model }] : []
    }
    // Claude Code reports API errors as a synthetic assistant message, then again in the result.
    if (message.type === 'assistant' && message.message?.model !== '<synthetic>') {
      return blocks(message).flatMap(block => {
        if (block.type === 'tool_use' && block.name === 'TodoWrite') return [{ type: 'plan', items: planItems(block.input?.todos) }]
        if (block.type === 'tool_use') {
          const [label, detail] = describe(block.name, block.input)
          return [{ type: 'step', id: block.id, tool: block.name, label, detail }]
        }
        if (block.type === 'text' && block.text.trim()) return [{ type: 'text', text: clean(block.text) }]
        return []
      })
    }
    if (message.type === 'user') {
      return blocks(message).filter(block => block.type === 'tool_result')
        .map(block => ({ type: 'stepDone', id: block.tool_use_id, ok: !block.is_error }))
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

// How labels and replies name paths: relative to the task folder, and only the file name for anything outside it.
export function taskPaths(cwd) {
  const folder = cwd.endsWith(sep) ? cwd.slice(0, -1) : cwd
  return {
    clean: text => text.split(folder + sep).join('').split(folder).join('the task folder'),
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
