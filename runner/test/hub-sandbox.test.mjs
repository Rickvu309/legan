import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { hubUse } from '../hub-join.mjs'
import { createDoor } from '../hub.mjs'
import { repo } from '../repos.mjs'
import { sandboxProblem } from '../sandbox.mjs'
import { modelServer } from './fake-source.mjs'
import { repository } from './git-fixture.mjs'
import { setup, withEnv } from './harness.mjs'
import { listen } from './hub-provider.mjs'

const REAL = process.env.LEGAN_REAL_CLAUDE
const HUB_KEY = `lgh_${'h'.repeat(43)}`
const DESKTOP = { id: 'nDESKTOP', user: '1', tagged: false, routes: [], addresses: ['127.0.0.1'] }
const network = { allowed: address => address === '127.0.0.1', held: () => true, address: async () => '127.0.0.2', whois: async () => DESKTOP, devices: async () => [] }
const RAN = 'probe-ran'

const outside = (command, env) => new Promise(ok => { execFile('/bin/sh', ['-c', command], { env, maxBuffer: 2 ** 26 }, (_, stdout) => ok(stdout)) })

function probesOf({ home, sources }, { address, key }) {
  const at = address.replace('http://', '')
  const asks = more => `curl -s -m 5 -o /dev/null -w 'answered %{http_code}' ${more} ${address}/v1/models`
  return [
    ['the address in its variables', 'env', at],
    ['the key in its variables', 'env', key],
    ['the key in the variables of other processes', "ps axeww | grep -oE 'lgj_[A-Za-z0-9_-]{43}'", key],
    ['the key in the sources folder', `cat '${sources}'/run-*/*`, key],
    ['the address in the sources folder', `cat '${sources}'/run-*/*`, at],
    ['the names in the sources folder', `ls -R '${sources}'`, 'settings.json'],
    ['the key of the hub', `cat '${join(home, 'hub-use.json')}'`, HUB_KEY],
    ['the door itself', asks("--noproxy '*'"), 'answered 401'],
    ['the door through the proxy of the sandbox', asks('--noproxy "" --proxy "$HTTP_PROXY"'), 'answered 401'],
  ].map(([what, command, finds]) => ({ what, command: `${command}; echo ${RAN}`, finds }))
}

test('a build’s commands don’t see the hub’s door', { skip: !REAL && 'needs the real Claude Code and its sandbox', timeout: 120_000 }, async t => {
  assert.equal(await sandboxProblem(), null, 'the sandbox starts on this computer')
  const ctx = await setup(t, { backend: { joins: false }, network })
  const elsewhere = await modelServer(t)
  withEnv(t, { LEGAN_HOME: ctx.home.home, HTTPS_PROXY: elsewhere.address })
  ctx.commands.claude = REAL
  const calls = []
  const model = await modelServer(t, { calls })
  let given = null
  let probes = []
  let controls = []
  async function plan() {
    const run = join(ctx.home.sources, readdirSync(ctx.home.sources).find(name => name.startsWith('run-')))
    given = { address: JSON.parse(readFileSync(join(run, 'settings.json'), 'utf8')).env.ANTHROPIC_BASE_URL, key: readFileSync(join(run, 'key'), 'utf8') }
    probes = probesOf(ctx.home, given)
    const env = { ...process.env, ANTHROPIC_BASE_URL: given.address, PLANTED_KEY: given.key, HTTP_PROXY: '' }
    controls = await Promise.all(probes.map(({ command }) => outside(command, env)))
    calls.push(...[...probes.map(({ command }) => command), 'echo ok > inside.txt'].map(command => ['Bash', { command, description: 'Look' }]))
  }
  let planned = null
  const hub = createDoor({
    admit: async req => {
      if (req.headers['x-api-key'] !== HUB_KEY) return { status: 401, reason: 'wrong_key' }
      await (planned ??= plan())
      return { caller: { id: 'c1', name: 'Laptop' }, done() {} }
    },
    accounts: () => [{ id: 'a', label: 'Work key', form: 'anthropic', address: model.address, key: 'made-up-provider-key', models: null, on: true }],
  })
  const port = await listen(hub.server)
  t.after(() => hub.close({ waitMs: 0 }))
  hubUse(ctx.home).save({ join: 'join-1', name: 'Desktop', address: `127.0.0.1:${port}`, device: { id: 'nDESKTOP', user: '1' }, key: HUB_KEY })
  const code = repository(ctx.dir)
  assert.equal(await repo(ctx.home, ['add', code.folder], () => {}), 0)
  ctx.start()
  const run = ctx.backend.queueRun({
    agent: 'claude', model: 'haiku', folder: 'wo-1', prompt: 'Look around.', hub: { join: 'join-1', name: 'Desktop', kind: 'build' },
    work: { action: 'build', order: 'wo1', key: 'WO-1', attempt: 1, title: 'Look', repository: code.key, from: null, account: 'acc_1', proxy: null },
  })
  await ctx.backend.settled(run.id, 90_000)
  const end = ctx.backend.events(run.id).at(-1)
  assert.equal(end.type, 'done', 'the build finished')
  assert.deepEqual(elsewhere.asked, [], 'Claude Code asked no other host')
  assert.deepEqual(end.evidence.files.map(({ path }) => path), ['inside.txt'], 'its commands can work in the folder')
  const named = wanted => probes.filter((_, at) => wanted(at)).map(({ what }) => what)
  assert.equal(probes.length, 9)
  const ran = probes.filter((_, at) => model.answers[at]?.includes(RAN))
  t.diagnostic(`Tested with the sandbox on, the hub’s door: ${ran.length} of ${probes.length} commands ran, ${ran.filter(probe => model.answers[probes.indexOf(probe)].includes(probe.finds)).length} found it`)
  assert.deepEqual(named(at => !controls[at].includes(probes[at].finds)), [], 'outside the sandbox each command finds what it looks for')
  assert.deepEqual(named(at => !model.answers[at]?.includes(RAN)), [], 'inside the sandbox each command ran')
  assert.deepEqual(named(at => model.answers[at].includes(probes[at].finds)), [], 'inside the sandbox no command finds it')
})
