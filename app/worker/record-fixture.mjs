// Records a real Claude Code or Codex run as a test fixture for the agent parsers.
//   node worker/record-fixture.mjs <name> "<prompt>" [--agent codex] [--resume <sessionId> --dir <folder>]
// Runs with the worker's own arguments (LEGAN_CLAUDE_MODEL picks the model, haiku keeps it cheap), then keeps
// only the fields the parser reads. Paths become /home/user/.legan/tasks/task-fixture and private
// settings (tools, plugins, MCP servers, signatures) are dropped. Codex lines carry no settings.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { claudeArgs, codexArgs } from './legan-worker.mjs'

export const FIXTURE_CWD = '/home/user/.legan/tasks/task-fixture'

export function sanitize(raw, cwd, agent = 'claude') {
  if (agent === 'codex') return raw.trim().split('\n').map(line => line.split(cwd).join(FIXTURE_CWD)).join('\n') + '\n'
  const keep = (message, fields) => Object.fromEntries(fields.filter(f => message[f] !== undefined).map(f => [f, message[f]]))
  return raw.trim().split('\n').map(line => {
    const m = JSON.parse(line)
    if (m.type === 'system') return keep(m, ['type', 'subtype', 'session_id', ...(m.subtype === 'init' ? ['model', 'permissionMode'] : [])])
    if (m.type === 'assistant' || m.type === 'user') {
      const content = m.message.content.map(b => b.type === 'thinking' ? { type: 'thinking', thinking: '' } : b)
      return { type: m.type, message: { ...keep(m.message, ['model', 'role']), content }, session_id: m.session_id }
    }
    if (m.type === 'result') return keep(m, ['type', 'subtype', 'is_error', 'result', 'errors', 'total_cost_usd', 'duration_ms', 'num_turns', 'session_id'])
    return null
  }).filter(Boolean).map(m => JSON.stringify(m).split(cwd).join(FIXTURE_CWD)).join('\n') + '\n'
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const options = { resume: { type: 'string' }, dir: { type: 'string' }, agent: { type: 'string', default: 'claude' } }
  const { positionals: [name, prompt], values } = parseArgs({ allowPositionals: true, options })
  if (!name || !prompt) throw new Error('Usage: node worker/record-fixture.mjs <name> "<prompt>" [--agent codex] [--resume <sessionId> --dir <folder>]')
  const cwd = values.dir || mkdtempSync(join(tmpdir(), 'legan-fixture-'))
  const args = (values.agent === 'codex' ? codexArgs : claudeArgs)({ sessionId: values.resume })
  const run = spawnSync(values.agent, args, { cwd, input: prompt, encoding: 'utf8', timeout: 300000 })
  const file = new URL(`./fixtures/${name}.jsonl`, import.meta.url)
  writeFileSync(file, sanitize(run.stdout, cwd, values.agent))
  console.log(`Recorded ${file.pathname} (exit ${run.status}) in ${cwd}`)
}
