import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const FIXTURE_CWD = '/home/user/.legan/tasks/task-fixture'
export const fixture = name => readFileSync(new URL(`../fixtures/${name}.jsonl`, import.meta.url), 'utf8')

// A stand-in for the claude command. Every start appends { args, cwd, pid } to claude.calls next to it.
// What it does depends on a marker in the request:
//   [wait]         starts, then works forever ([ignore-term]: and ignores SIGTERM, so only SIGKILL ends it)
//   [ask]          writes draft.md, then ends its turn with a LEGAN_QUESTION line
//   [fail]         starts, then exits 1 with an error on stderr
//   [summarize]    reads inputs/brief.md and writes summary.md from it
//   otherwise      writes note.md and replays the recorded write-and-read run in its own folder
export function fakeClaude(dir) {
  const bin = join(dir, 'claude')
  writeFileSync(bin, `#!${process.execPath}
const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
fs.appendFileSync(${JSON.stringify(join(dir, 'claude.calls'))}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), pid: process.pid }) + '\\n')
const out = m => console.log(JSON.stringify(m))
const resume = process.argv.includes('--resume') ? process.argv[process.argv.indexOf('--resume') + 1] : null
const init = () => out({ type: 'system', subtype: 'init', session_id: resume ?? 'b5a0c2d4-0000-4000-8000-000000000001', model: 'claude-haiku-5-5' })
const say = text => out({ type: 'assistant', message: { model: 'claude-haiku-5-5', content: [{ type: 'text', text }] } })
const result = text => out({ type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0.001, duration_ms: 900 })
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', () => {
  fs.writeFileSync('.prompt', prompt)
  if (prompt.includes('[wait]')) {
    if (prompt.includes('[ignore-term]')) process.on('SIGTERM', () => {})
    init(); say('Working on it.'); setInterval(() => {}, 1000); return
  }
  if (prompt.includes('[ask]')) {
    fs.writeFileSync('draft.md', '# Draft\\n')
    init(); say('I drafted draft.md.'); result('I drafted draft.md.\\nLEGAN_QUESTION: Which year should the summary cover?'); return
  }
  if (prompt.includes('[fail]')) { init(); console.error('boom: the agent fell over'); process.exit(1) }
  if (prompt.includes('[summarize]')) {
    const brief = fs.readFileSync('inputs/brief.md', 'utf8')
    fs.writeFileSync('summary.md', 'Summary: ' + brief.trim().toUpperCase() + '\\n')
    init(); say('Wrote summary.md.'); result('Wrote summary.md from inputs/brief.md.'); return
  }
  fs.writeFileSync('note.md', '# Ghi chú\\n')
  process.stdout.write(${JSON.stringify(fixture('write-and-read'))}.split(${JSON.stringify(FIXTURE_CWD)}).join(process.cwd()))
})
`)
  chmodSync(bin, 0o755)
  return bin
}

// A stand-in for codex: reports its version, passes the sandbox check, and replays the recorded answer.
export function fakeCodex(dir) {
  const bin = join(dir, 'codex')
  writeFileSync(bin, `#!${process.execPath}
const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('codex-cli 0.177.3'); process.exit(0) }
if (process.argv.includes('sandbox')) process.exit(0)
fs.appendFileSync(${JSON.stringify(join(dir, 'codex.calls'))}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), pid: process.pid }) + '\\n')
process.stdin.resume().on('end', () => process.stdout.write(${JSON.stringify(fixture('codex-answer'))}))
`)
  chmodSync(bin, 0o755)
  return bin
}

export const calls = (dir, agent = 'claude') => {
  const file = join(dir, `${agent}.calls`)
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : []
}
