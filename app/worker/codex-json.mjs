import { short, taskPaths } from './stream-json.mjs'

// Turns `codex exec --json` lines into the same task events as Claude Code's stream (see stream-json.mjs).
// Codex reports tokens, not cost, and a run that ends normally can still have been unable to touch the
// task folder: when its sandbox can't start, every write fails and the reply explains why.
export const SANDBOX_ERROR = 'Codex couldn’t write files because its sandbox isn’t available on this computer.'
// What the Linux sandbox prints when it can't start. Not "sandbox": a legal reply may mention a regulatory sandbox.
export const SANDBOX_OUTPUT = /\bbwrap\b|bubblewrap|landlock|seccomp/i
const ACTIONS = { add: 'Created', update: 'Edited', delete: 'Deleted' }

export function createCodexParser({ cwd }) {
  const { clean, file } = taskPaths(cwd)
  const writes = { ok: 0, failed: 0 }
  let blocked = false
  let reply = ''

  const describe = item => {
    switch (item.type) {
      case 'command_execution': return ['Ran a command', short(command(item.command))]
      case 'file_change': {
        const changes = item.changes ?? []
        if (changes.length === 1) return [`${ACTIONS[changes[0].kind] ?? 'Changed'} ${file(changes[0].path)}`, '']
        return [`Changed ${changes.length} files`, changes.map(c => file(c.path)).join(', ')]
      }
      case 'web_search': {
        // "site:vbpl.vn thời hạn thuê" reads as a search for "thời hạn thuê" on vbpl.vn.
        const query = item.query || item.action?.query || ''
        const words = query.replace(/\bsite:\S+/g, '').replace(/\s+/g, ' ').trim()
        const sites = [...query.matchAll(/\bsite:(\S+)/g)].map(m => m[1]).join(', ')
        return [words ? `Searched the web for “${short(words)}”` : 'Searched the web', sites]
      }
      case 'mcp_tool_call': return [`Used ${item.tool}`, item.server ?? '']
      default: return [`Used ${item.type.replaceAll('_', ' ')}`, '']
    }
  }
  const quiet = item => ['agent_message', 'reasoning', 'error'].includes(item?.type)
  const started = new Set()

  return function parse(line) {
    let message
    try {
      message = JSON.parse(line)
    } catch {
      return []
    }
    const { item } = message
    // Codex keeps its plan as a todo list item that it updates as it goes.
    if (item?.type === 'todo_list' && message.type.startsWith('item.')) {
      return [{ type: 'plan', items: (item.items ?? []).map(t => ({ text: t.text, state: t.completed ? 'completed' : 'pending' })) }]
    }
    switch (message.type) {
      case 'thread.started': return [{ type: 'started', sessionId: message.thread_id }]
      case 'item.started': {
        if (!item || quiet(item)) return []
        started.add(item.id)
        const [label, detail] = describe(item)
        return [{ type: 'step', id: item.id, tool: item.type, label, detail }]
      }
      case 'item.completed': {
        if (!item) return []
        if (item.type === 'agent_message') {
          if (item.phase === 'final_answer') reply = item.text
          return item.text?.trim() ? [{ type: 'text', text: clean(item.text) }] : []
        }
        if (quiet(item)) return []
        const ok = item.status !== 'failed' && item.status !== 'declined' && (item.exit_code == null || item.exit_code === 0)
        if (item.type === 'file_change') writes[ok ? 'ok' : 'failed']++
        if (!ok && SANDBOX_OUTPUT.test(item.aggregated_output ?? '')) blocked = true
        const [label, detail] = describe(item)
        const done = { type: 'stepDone', id: item.id, ok, label, detail }
        return started.has(item.id) ? [done] : [{ type: 'step', id: item.id, tool: item.type, label, detail }, done]
      }
      case 'turn.completed': {
        if (blocked || (writes.failed > 0 && writes.ok === 0) || SANDBOX_OUTPUT.test(reply)) {
          return [{ type: 'failed', error: SANDBOX_ERROR, reason: 'sandbox' }]
        }
        const usage = message.usage ?? {}
        return [{ type: 'done', text: clean(reply), tokens: { input: usage.input_tokens ?? 0, output: usage.output_tokens ?? 0 } }]
      }
      case 'turn.failed': return [{ type: 'failed', error: clean(message.error?.message || 'Codex stopped with an error.') }]
      case 'error': return [{ type: 'failed', error: clean(message.message || 'Codex stopped with an error.') }]
      default: return []
    }
  }
}

// Codex runs commands through a shell: "/bin/bash -lc 'wc -c a.txt'". Show the command itself.
function command(text = '') {
  const inner = text.match(/^\S*\b(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/)
  return inner ? inner[2] : text
}
