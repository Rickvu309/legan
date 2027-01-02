import assert from 'node:assert/strict'
import { repo } from '../repos.mjs'
import { SIGN_IN_BY_SETTINGS, fakeAgent } from './fake-agents.mjs'
import { repository } from './git-fixture.mjs'
import { setup } from './harness.mjs'

export const UNIX = { skip: process.platform === 'win32' && 'Legan builds on Linux and macOS' }
export const SLOW_BUILD = 90_000
const AGENT = `
if (process.argv.includes('--version')) { console.log((process.env.LEGAN_FAKE_VERSION ?? '2.1.347') + ' (Claude Code)'); process.exit(0) }${SIGN_IN_BY_SETTINGS}
if (process.argv.includes('auth')) { const loggedIn = !(process.env.LEGAN_FAKE_SETTINGS_ONLY && process.argv.includes('--setting-sources')); console.log(loggedIn ? process.env.LEGAN_FAKE_AUTH ?? '{"loggedIn":true}' : '{"loggedIn":false}'); process.exit(loggedIn ? 0 : 1) }
const fs = require('node:fs')
const git = (...args) => require('node:child_process').execFileSync('git', args, { encoding: 'utf8' }).trim()
const out = m => console.log(JSON.stringify(m))
const say = text => out({ type: 'assistant', message: { model: 'haiku', content: [{ type: 'text', text }] } })
const done = text => out({ type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0.002, modelUsage: { haiku: { inputTokens: 5, outputTokens: 7, cacheReadInputTokens: 11, cacheCreationInputTokens: 13 } } })
const wait = () => setInterval(() => {}, 1000)
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', () => { out({ type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'haiku', apiKeySource: process.env.LEGAN_FAKE_KEY_SOURCE }); eval(prompt.split('\\n\\nResolve only the conflicts')[0].split('\\n\\nThe files named under pictures')[0]) })
`
export const TOKENS = { total: { haiku: { fresh: 5, cached: 11, written: 13, output: 7 } } }
export const FIX = "fs.writeFileSync('src/sum.js', 'export const sum = (a, b) => a + b\\n'); done('Fixed sum.')"
export const plainly = { problem: async () => null, codexProblem: async () => null, contained: (command, { folder, env }) => ({ file: '/bin/sh', args: ['-c', command], cwd: folder, env: { ...process.env, ...env } }) }
export const editOnly = { ...plainly, problem: async () => 'No sandbox in this test.' }

export async function builder(t, { checks = [], install, files, gh, sourceIn = repository, ...options } = {}) {
  const ctx = await setup(t, { sandbox: plainly, wakeCheckMs: 50, ...options })
  if (gh) ctx.commands.gh = gh
  ctx.commands.claude = fakeAgent(ctx.dir, 'builder', AGENT)
  const source = sourceIn(ctx.dir, 'app', files)
  const lines = []
  assert.equal(await repo(ctx.home, ['add', source.folder, ...(install ? ['--install', install] : []), ...checks.flatMap(check => ['--check', check])], line => lines.push(line)), 0, lines.join('\n'))
  const started = ctx.start()
  const order = (prompt, work = {}, spec = {}) => ctx.backend.queueRun({
    folder: 'wo-1', prompt, model: 'haiku', ...spec,
    work: { action: 'build', order: 'wo1', key: 'WO-1', attempt: 1, title: 'Fix the sum', repository: source.key, from: null, account: 'acc_1', proxy: null, ...work },
  })
  const last = async (run, ms) => {
    await ctx.backend.settled(run.id, ms)
    return ctx.backend.events(run.id).at(-1)
  }
  return { ...ctx, ...source, ...started, order, last, fileOf: id => ctx.backend.files.get(id).bytes.toString('utf8') }
}
