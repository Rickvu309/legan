import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fakeAgent } from './fake-agents.mjs'
import { eventually, setup, sleep } from './harness.mjs'

const HUGE = `HUGE-START${'q'.repeat(100_001)}`

const reader = (dir, log) => `const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
if (process.argv.includes('auth')) { console.log(JSON.stringify({ loggedIn: true })); process.exit(0) }
const rec = { stdin: '', ended: false, signals: [], endedAtSignal: false }
const save = () => fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(rec))
process.stdin.setEncoding('utf8')
process.stdin.on('data', d => { rec.stdin += d; save() })
process.stdin.on('end', () => { rec.ended = true; save() })
process.on('SIGINT', () => { rec.signals.push('SIGINT'); rec.endedAtSignal = rec.ended; save() })
const out = m => console.log(JSON.stringify(m))
let buf = ''
let started = false
process.stdin.on('data', d => {
  buf += d
  const lines = buf.split('\\n')
  buf = lines.pop()
  for (const line of lines) {
    if (!line.trim() || started) continue
    const message = JSON.parse(line)
    if (message.type !== 'user') continue
    started = true
    out({ type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'haiku' })
    out({ type: 'assistant', message: { model: 'haiku', content: [{ type: 'text', text: 'Working.' }] } })
    fs.writeFileSync(${JSON.stringify(join(dir, 'ready'))}, '1')
  }
})
setInterval(() => {}, 1000)
`

function seen(file) {
  try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null } catch { return null }
}

async function opened(t) {
  const ctx = await setup(t)
  const log = join(ctx.dir, 'gap.json')
  ctx.commands.claude = fakeAgent(ctx.dir, 'gap', reader(ctx.dir, log))
  const started = ctx.start({ heartbeatMs: 300 })
  const run = ctx.backend.queueRun({ folder: 'chat-1', model: 'haiku', opens: true, prompt: 'Go' })
  await eventually(() => existsSync(join(ctx.dir, 'ready')), 'the program to be waiting')
  return { ...ctx, ...started, run, log }
}

test('a message longer than 100000 characters is not given to the program', async t => {
  const { backend, run, log, runner } = await opened(t)
  backend.send({ type: 'say', runId: run.id, message: 'big', text: HUGE })
  await eventually(() => {
    const body = seen(log)
    const events = backend.events(run.id)
    return body?.stdin.includes('HUGE-START') || events.some(event => event.type === 'message' && event.id === 'big')
  }, 'the long message to be decided')
  await sleep(300)
  const given = seen(log)?.stdin.includes(HUGE) === true
  assert.equal(given, false, 'a message over 100000 characters was given to the program')
  await runner.close()
})

async function afterStop(how, t) {
  const ctx = await opened(t)
  if (how === 'stop') ctx.backend.askStop(ctx.run.id)
  else ctx.backend.loseLease(ctx.run.id)
  await eventually(() => seen(ctx.log)?.signals.includes('SIGINT'), 'the program to be signalled', 20_000)
  const rec = seen(ctx.log)
  assert.equal(rec.endedAtSignal, true, `the input was still open when the program was signalled: ${JSON.stringify({ endedAtSignal: rec.endedAtSignal, ended: rec.ended, signals: rec.signals })}`)
  await ctx.runner.close()
}

test('a stop closes the input before the program is signalled', t => afterStop('stop', t))
test('a lost lease closes the input before the program is signalled', t => afterStop('lease', t))
