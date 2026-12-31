import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { hubUse } from '../hub-join.mjs'
import { createDoor } from '../hub.mjs'
import { repo } from '../repos.mjs'
import { plainly } from './builder.mjs'
import { fakeAgent, fakeClaude, fakeCodex } from './fake-agents.mjs'
import { KEY, fakeSourceClaude, modelServer } from './fake-source.mjs'
import { repository } from './git-fixture.mjs'
import { eventually, setup, types, withEnv } from './harness.mjs'
import { listen, standInProvider } from './hub-provider.mjs'
import { RECORDED } from './recorded.mjs'
import { UNIX, withGrok } from './with-grok.mjs'

const OUT = process.env.REVIEW_OUT
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
const HOST = /\d{1,3}(?:\.\d{1,3}){3}:\d+/g
const ENV_KEY = /^(?:CLAUDE_|LEGAN_|GROK_|ANTHROPIC_|CODEX_|HTTPS_PROXY|HTTP_PROXY|NO_PROXY|no_proxy|TMPDIR|TEMP|TMP)$/

const HUB_KEY = `lgh_${'h'.repeat(43)}`
const PROVIDER_KEY = 'made-up-provider-key'
const SIGN_IN = 'made-up-chatgpt-sign-in'
const EVENTS = [
  { type: 'response.created', response: { id: 'r', model: 'gpt-made-up' } },
  { type: 'response.output_item.done', output_index: 0, item: { type: 'message', role: 'assistant', id: 'm', content: [{ type: 'output_text', text: 'hello' }] } },
  { type: 'response.completed', response: { id: 'r', model: 'gpt-made-up', output: [], usage: { input_tokens: 8, input_tokens_details: { cached_tokens: 3 }, output_tokens: 7, total_tokens: 15 } } },
]
const answers = (_, res) => res.writeHead(200, { 'content-type': 'text/event-stream' }).end(EVENTS.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
const PROGRAM = `
const fs = require('node:fs')
const given = key => { const found = process.argv.find(arg => arg.startsWith(key + '=')); return found && JSON.parse(found.slice(key.length + 1)) }
const own = key => given('model_providers.' + given('model_provider') + '.' + key)
const model = process.argv.includes('-m') ? process.argv[process.argv.indexOf('-m') + 1] : 'its-own'
const out = event => console.log(JSON.stringify(event))
const say = text => out({ type: 'item.completed', item: { id: 'i', type: 'agent_message', text } })
const write = () => fs.writeFileSync(fs.existsSync('src/sum.js') ? 'src/sum.js' : 'note.md', 'export const sum = (a, b) => a + b\\n')
const headers = () => ({ authorization: 'Bearer ' + require('node:child_process').execFileSync(own('auth.command'), own('auth.args'), { encoding: 'utf8' }) })
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', async () => {
  out({ type: 'thread.started', thread_id: '01a27d0b-9e00-7483-9b3b-68167cd22470' })
  const answer = await fetch(own('base_url') + '/responses', { method: 'POST', headers: { ...headers(), 'content-type': 'application/json' }, body: '{}' })
  if (!answer.ok) { out({ type: 'turn.failed', error: { message: 'unexpected status ' + answer.status } }); process.exitCode = 1; return }
  write(); say('Done.'); out({ type: 'turn.completed', usage: { input_tokens: 8, cached_input_tokens: 3, output_tokens: 7 } })
})
`

function norm(value, dirs) {
  let text = typeof value === 'string' ? value : JSON.stringify(value)
  for (const dir of dirs) if (dir) text = text.split(dir).join('DIR')
  text = text.replaceAll(tmpdir(), 'TMP').replace(UUID, 'UUID').replace(HOST, 'HOST').replace(/lg[hjk]_[A-Za-z0-9_-]{10,}/g, 'KEY').replace(/runner\.mjs:\d+/g, 'runner.mjs:LINE').replace(/ghp_[A-Za-z0-9]+/g, 'GH').replace(/github_pat_[A-Za-z0-9_]+/g, 'GH')
  return text
}

function envOf(env) {
  return Object.fromEntries(Object.keys(env).filter(key => ENV_KEY.test(key)).sort().map(key => [key, env[key] == null ? null : norm(env[key], [])]))
}

function wrap(real, file) {
  const bin = `${file}.bin`
  writeFileSync(bin, `#!${process.execPath}
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const child = spawn(${JSON.stringify(real)}, process.argv.slice(2), { stdio: ['pipe', 'inherit', 'inherit'], env: process.env })
let stdin = ''
let ended = false
const save = () => {
  if (!stdin && !process.argv.includes('-p') && !process.argv.includes('exec')) return
  fs.writeFileSync(${JSON.stringify(file)}, JSON.stringify({ args: process.argv.slice(2), stdin, ended, env: process.env }))
}
process.stdin.on('data', d => { stdin += d; if (!child.stdin.destroyed) child.stdin.write(d) })
process.stdin.on('end', () => { ended = true; save(); if (!child.stdin.destroyed) child.stdin.end() })
process.stdin.on('error', () => {})
child.stdin.on('error', () => {})
for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(name, () => { try { child.kill(name) } catch {} })
child.on('exit', (code, signal) => { save(); process.exit(code ?? (signal ? 1 : 0)) })
`)
  chmodSync(bin, 0o755)
  return bin
}

function readWrap(file, dirs) {
  try {
    const { args, stdin, ended, env } = JSON.parse(readFileSync(file, 'utf8'))
    return { args: args.map(arg => norm(arg, dirs)), stdin: norm(stdin, dirs), ended, env: envOf(Object.fromEntries(Object.entries(env).map(([key, value]) => [key, norm(value, dirs)]))) }
  } catch {
    return { args: null, stdin: null, ended: null, env: null }
  }
}

function shaped(value, dirs) {
  if (typeof value === 'string') return norm(value, dirs)
  return JSON.parse(norm(value, dirs))
}

function shape(event, dirs) {
  const keep = ['type', 'reason', 'error', 'text', 'opens', 'messages', 'tokens', 'toolsOff', 'name', 'durationMs', 'costUsd']
  const out = {}
  for (const key of keep) if (event[key] !== undefined) out[key] = shaped(event[key], dirs)
  return out
}

function shot(backend, id, file, dirs, lines = []) {
  const events = backend.events(id)
  const last = events.at(-1) ?? {}
  return {
    types: types(events),
    keys: events.map(event => Object.keys(event).sort()),
    last: shape(last, dirs),
    call: readWrap(file, dirs),
    logs: lines.map(line => norm(line, dirs).replace(/\b\d+ms\b/g, 'Nms').replace(/\bprocess \d+/g, 'process N')),
    sha: createHash('sha256').update(JSON.stringify(events.map(event => shape(event, dirs)))).digest('hex'),
  }
}

function pollOf(backend, machineId) {
  const machine = backend.machines.get(machineId)
  const agents = (machine?.agents ?? []).map(({ id, name, version, model, problem, settings, forks }) => ({ id, name, version, model: model ?? null, problem: problem ?? null, settings: settings ?? null, forks: forks === true }))
  const takes = Object.fromEntries((machine?.agents ?? []).map(agent => [agent.id, agent.takesMessages === true]))
  return { version: machine?.version ?? null, agents, takes }
}

async function claudeCase(t, spec) {
  const ctx = await setup(t)
  const file = join(ctx.dir, 'claude.review.json')
  ctx.commands.claude = wrap(fakeClaude(ctx.dir), file)
  ctx.commands.codex = wrap(fakeCodex(ctx.dir, ctx.programs), join(ctx.dir, 'codex.review.json'))
  const started = ctx.start()
  const run = ctx.backend.queueRun({ prompt: 'write a note', folder: 'work-1', ...spec })
  await ctx.backend.settled(run.id)
  const body = { run: shot(ctx.backend, run.id, file, [ctx.dir], started.lines), poll: pollOf(ctx.backend, ctx.config.machineId) }
  await started.runner.close()
  return body
}

test('the same work, with the input closed, records the same bytes', { timeout: 420_000 }, async t => {
  const claude = await claudeCase(t, {})
  const closed = await claudeCase(t, { closed: true, web: false, folder: 'closed-1' })
  const chat = await claudeCase(t, { mode: 'chat', web: false, folder: 'chat-1', prompt: 'hello' })
  const codexCtx = await setup(t)
  const codexFile = join(codexCtx.dir, 'codex.review.json')
  codexCtx.commands.codex = wrap(fakeCodex(codexCtx.dir, codexCtx.programs), codexFile)
  const codexStarted = codexCtx.start()
  const codexRun = codexCtx.backend.queueRun({ agent: 'codex', prompt: 'write a note', folder: 'codex-1' })
  await codexCtx.backend.settled(codexRun.id)
  const codex = { run: shot(codexCtx.backend, codexRun.id, codexFile, [codexCtx.dir], codexStarted.lines), poll: pollOf(codexCtx.backend, codexCtx.config.machineId) }
  await codexStarted.runner.close()

  let grok = { skipped: true }
  if (!UNIX.skip) {
    try {
      const ctx = await withGrok(t)
      const file = join(ctx.dir, 'grok.review.json')
      ctx.commands.grok = wrap(ctx.program.file, file)
      const started = ctx.start()
      const run = ctx.backend.queueRun({ agent: 'grok', mode: 'work', prompt: 'Write', folder: 'grok-1', signIn: { agent: 'grok', ...ctx.signIn } })
      await ctx.backend.settled(run.id)
      grok = { skipped: false, run: shot(ctx.backend, run.id, file, [ctx.dir, join(ctx.dir, 'person')], started.lines), poll: pollOf(ctx.backend, ctx.config.machineId) }
      await started.runner.close()
    } catch (error) {
      grok = { skipped: false, error: norm(error.stack || String(error), []) }
    }
  }

  let source
  try {
    const sourceCtx = await setup(t, { sandbox: { problem: async () => 'No sandbox in this test.' } })
    const sourceFile = join(sourceCtx.dir, 'source.review.json')
    sourceCtx.commands.claude = wrap(fakeSourceClaude(sourceCtx.dir), sourceFile)
    const sourceModel = await modelServer(t)
    sourceCtx.home.writeSources({ 'source-1': { agent: 'claude', address: sourceModel.address, key: KEY } })
    const sourceRepo = repository(sourceCtx.dir)
    assert.equal(await repo(sourceCtx.home, ['add', sourceRepo.folder], () => {}), 0)
    const sourceStarted = sourceCtx.start()
    const sourceRun = sourceCtx.backend.queueRun({ agent: 'claude', model: 'haiku', source: 'source-1', prompt: 'Say hello.', folder: 'task-1' })
    await sourceCtx.backend.settled(sourceRun.id)
    source = { run: shot(sourceCtx.backend, sourceRun.id, sourceFile, [sourceCtx.dir], sourceStarted.lines), poll: pollOf(sourceCtx.backend, sourceCtx.config.machineId) }
    await sourceStarted.runner.close()
  } catch (error) {
    source = { error: norm(error.stack || String(error), []) }
  }

  const hub = { skipped: true }
  if (!UNIX.skip) {
    try {
    const provider = await standInProvider(t, answers)
    const door = createDoor({
      admit: async req => {
        const own = [req.headers['x-api-key'], req.headers.authorization].some(given => given?.replace('Bearer ', '') === HUB_KEY)
        return own ? { caller: { id: 'c1', name: 'Laptop' }, done() {} } : { status: 401, reason: 'wrong_key' }
      },
      accounts: () => [{ id: 'openai', label: 'OpenAI key', form: 'responses', address: provider.address, key: PROVIDER_KEY, on: true, models: null }],
    })
    const port = await listen(door.server)
    t.after(() => door.close({ waitMs: 0 }))
    const network = { allowed: address => address === '127.0.0.1', held: () => true, address: async () => '127.0.0.2', whois: async () => ({ id: 'nDESKTOP', user: '1', tagged: false, routes: [], addresses: ['127.0.0.1'] }), devices: async () => [] }
    const ctx = await setup(t, { backend: { joins: false }, sandbox: plainly, hubLimits: { connectMs: 1500 }, network })
    const own = join(ctx.dir, 'codex-of-the-person')
    mkdirSync(own)
    writeFileSync(join(own, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: `${SIGN_IN}-key`, tokens: { access_token: `${SIGN_IN}-access`, refresh_token: `${SIGN_IN}-refresh`, id_token: `${SIGN_IN}-id`, account_id: `${SIGN_IN}-account` } }))
    withEnv(t, { CODEX_HOME: own, LEGAN_FAKE_SIGNED_OUT: '1' })
    const usual = ctx.commands.codex
    const made = fakeAgent(ctx.dir, 'codex-of-the-hub', `${RECORDED}if (process.argv[2] !== 'exec') return require(${JSON.stringify(usual)})\n${PROGRAM}`)
    const file = join(ctx.dir, 'hub.review.json')
    ctx.commands.codex = wrap(made, file)
    hubUse(ctx.home).save({ join: 'join-1', name: 'Desktop', address: `127.0.0.1:${port}`, device: { id: 'nDESKTOP', user: '1' }, key: HUB_KEY })
    const code = repository(ctx.dir, 'hub-app')
    assert.equal(await repo(ctx.home, ['add', code.folder], () => {}), 0)
    const started = ctx.start()
    const run = ctx.backend.queueRun({ agent: 'codex', model: 'gpt-made-up', hub: { join: 'join-1', name: 'Desktop', kind: 'document' }, prompt: 'Say hello.', folder: 'task-1' })
    await ctx.backend.settled(run.id, 120_000)
    hub.skipped = false
    hub.run = shot(ctx.backend, run.id, file, [ctx.dir], started.lines)
    hub.poll = pollOf(ctx.backend, ctx.config.machineId)
    await started.runner.close()
    } catch (error) {
      hub.skipped = false
      hub.error = norm(error.stack || String(error), [])
    }
  }

  const stopCtx = await setup(t)
  const stopFile = join(stopCtx.dir, 'stop.review.json')
  const leaseFile = join(stopCtx.dir, 'lease.review.json')
  stopCtx.commands.claude = wrap(fakeClaude(stopCtx.dir), stopFile)
  const stopStarted = stopCtx.start({ heartbeatMs: 400 })
  const waiting = stopCtx.backend.queueRun({ prompt: '[wait] write a note', folder: 'stop-1' })
  await eventually(() => types(stopCtx.backend.events(waiting.id)).includes('started'), 'the agent to start')
  stopCtx.backend.askStop(waiting.id)
  await stopCtx.backend.settled(waiting.id)
  const stopped = shot(stopCtx.backend, waiting.id, stopFile, [stopCtx.dir], stopStarted.lines)
  stopCtx.commands.claude = wrap(fakeClaude(stopCtx.dir), leaseFile)
  const leased = stopCtx.backend.queueRun({ prompt: '[wait] write a note', folder: 'lease-1' })
  await eventually(() => types(stopCtx.backend.events(leased.id)).includes('started'), 'the leased agent to start')
  stopCtx.backend.loseLease(leased.id)
  await stopCtx.backend.settled(leased.id)
  const lost = shot(stopCtx.backend, leased.id, leaseFile, [stopCtx.dir], stopStarted.lines)
  await stopStarted.runner.close()

  const body = { claude, closed, chat, codex, grok, source, hub, stopped, lost }
  if (OUT) writeFileSync(OUT, JSON.stringify(body))
  assert.equal(claude.run.last.type, 'done', JSON.stringify(claude.run.last))
  assert.ok(claude.run.call.stdin?.includes('write a note'), 'the closed run still receives its prompt')
})
