import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { hubUse } from '../hub-join.mjs'
import { createDoor } from '../hub.mjs'
import { repo } from '../repos.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { repository } from './git-fixture.mjs'
import { setup } from './harness.mjs'
import { listen, standInProvider } from './hub-provider.mjs'

const program = `const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
if (process.argv.includes('auth')) { console.log('{"loggedIn":false}'); process.exit(1) }
const given = process.argv[process.argv.indexOf('--settings') + 1]
const own = JSON.parse(given.startsWith('{') ? given : fs.readFileSync(given, 'utf8'))
const key = require('node:child_process').execSync(own.apiKeyHelper, { encoding: 'utf8' }).trim()
const out = message => console.log(JSON.stringify(message))
process.stdin.resume().on('end', async () => {
  out({ type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-000000000001', model: 'haiku', apiKeySource: 'apiKeyHelper' })
  const answer = await fetch(own.env.ANTHROPIC_BASE_URL + '/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body: '{"model":"haiku"}' })
  out({ type: 'result', subtype: 'success', is_error: !answer.ok, result: 'API Error: ' + answer.status + ' ' + await answer.text() })
  process.exitCode = answer.ok ? 0 : 1
})`

const { spec, kind, retry } = JSON.parse(readFileSync(0, 'utf8'))
const cleanups = []
const t = { after: close => cleanups.push(close) }
try {
  const provider = await standInProvider(t, (_, res) => res.writeHead(429, retry ? { 'retry-after': retry } : {}).end('Busy.'))
  const key = `lgh_${'h'.repeat(43)}`
  const hub = createDoor({
    admit: async req => req.headers['x-api-key'] === key ? { caller: { id: 'c1', name: 'Desk', guest: true } } : { status: 401 },
    accounts: () => [{ id: 'a', label: 'Work', kind, form: 'anthropic', address: provider.address, key: kind === 'local' ? null : 'made-up-provider-key', on: true, models: null }],
  })
  const port = await listen(hub.server)
  t.after(() => hub.close({ waitMs: 0 }))
  const device = { id: 'desktop', user: '1' }
  const network = { allowed: host => host === '127.0.0.1', held: () => true, address: async () => '127.0.0.2', whois: async () => ({ ...device, addresses: ['127.0.0.1'], routes: [], tagged: false }), devices: async () => [] }
  const ctx = await setup(t, { backend: { joins: false }, network, sandbox: { problem: async () => 'No sandbox in this test.' } })
  ctx.commands.claude = fakeAgent(ctx.dir, 'claude-of-the-hub', program)
  hubUse(ctx.home).save({ ...spec.hub, device, key, address: `127.0.0.1:${port}` })
  const code = repository(ctx.dir)
  assert.equal(await repo(ctx.home, ['add', code.folder], () => {}), 0)
  ctx.start()
  delete spec.leaseToken
  const run = ctx.backend.queueRun({ ...spec, work: { ...spec.work, repository: code.key } })
  await ctx.backend.settled(run.id)
  const events = ctx.backend.events(run.id)
  assert.equal(provider.requests.length, 1, events.at(-1)?.error)
  process.stdout.write(JSON.stringify(events))
} finally {
  for (const close of cleanups.toReversed()) await close()
}
