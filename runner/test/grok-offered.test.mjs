import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { account } from '../accounts.mjs'
import { agentLines } from '../cli.mjs'
import { grokWallProblem } from '../grok-wall.mjs'
import { probeAgents } from '../agents.mjs'
import { FIX, builder } from './builder.mjs'
import { calls, fakeAgent, fakeGrok } from './fake-agents.mjs'
import { fakeGrok as signIn, listed, OUT } from './fake-grok.mjs'
import { withEnv } from './harness.mjs'
import { stands } from './open-wall.mjs'
import { UNIX, withGrok } from './with-grok.mjs'

const NO_SANDBOX = { mac: false, sandboxState: async () => ({ problem: 'It is not there.', fix: ['install it'] }) }
const PLACES = [['not_on_mac', { mac: true }, /^Legan doesn’t work with Grok Build on a Mac\. Choose another agent on this computer\.$/], ['sandbox', NO_SANDBOX, /safety sandbox.*It is not there/]]
const starts = dir => { try { return [...new Set(readFileSync(join(dir, 'grok.starts'), 'utf8').trim().split('\n'))] } catch { return [] } }
const grokOf = machine => machine?.agents?.find(({ id }) => id === 'grok')

async function placed(t, state, options) {
  const ctx = await withGrok(t, options)
  let place = state
  ctx.start({ wallProblem: () => grokWallProblem(place), probeEveryMs: 200 })
  return { ...ctx, repaired: () => { place = { mac: false, sandboxState: async () => null } } }
}

for (const [word, state, says] of PLACES) test(`where the wall can’t stand (${word}) Grok Build is named with that word, without an account, and only asked for its version`, UNIX, async t => {
  const { dir, backend, machine, run } = await placed(t, state)
  await backend.until(() => grokOf(machine()) && machine().accounts?.length === 2, 15000, 'the agents and sign-ins')
  const { version, problem, models } = grokOf(machine())
  assert.deepEqual([version, problem, models], ['1.0.121', word, undefined])
  const { error, reason } = await grokWallProblem(state)
  for (const spec of [{ folder: 'one' }, { folder: 'two', mode: 'chat' }]) {
    const { events } = await run({ prompt: 'write', ...spec })
    assert.deepEqual(events.map(({ type, error, reason }) => [type, error, reason]), [['failed', error, reason]])
  }
  assert.match(error, says)
  for (const agent of ['claude', 'codex']) assert.equal((await run({ agent, prompt: 'write', folder: agent })).queued.status, 'done')
  assert.deepEqual([starts(dir), calls(dir, 'grok')], [['--version'], []])
  assert.deepEqual(machine().accounts.map(({ agent }) => agent).sort(), ['claude', 'codex'])
})

test('when the sandbox works again, the next look names Grok Build as usable with its account, and work starts', UNIX, async t => {
  const { backend, machine, run, repaired } = await placed(t, NO_SANDBOX)
  await backend.until(() => grokOf(machine())?.problem === 'sandbox', 15000, 'the word')
  repaired()
  await backend.until(() => grokOf(machine()) && !grokOf(machine()).problem && machine().accounts.some(({ agent }) => agent === 'grok'), 15000, 'the agent and its account')
  assert.equal((await run({ prompt: 'write', folder: 'one' })).queued.status, 'done')
})

test('work ends also where the wall changes with every look', UNIX, async t => {
  const { start, backend, machine, run } = await withGrok(t)
  let looks = 0
  const flips = () => grokWallProblem(looks++ % 2 ? { mac: false, sandboxState: async () => null } : NO_SANDBOX)
  start({ wallProblem: flips })
  await backend.until(() => grokOf(machine()), 15000, 'the agent')
  for (const folder of ['one', 'two', 'three', 'four']) {
    const from = looks
    const { events } = await run({ prompt: 'write', folder })
    const { type, reason } = events.at(-1)
    assert.ok(type === 'done' || reason === 'sandbox_unavailable', `${type} ${reason}`)
    assert.ok(looks - from <= 10, `${looks - from} looks`)
  }
})

test('a computer that shares its accounts names none of Grok Build where the wall can’t stand, and asks it for its version only', UNIX, async t => {
  const b = await builder(t, { backend: { knownAgents: ['claude', 'codex', 'grok'] }, wallProblem: () => grokWallProblem({ mac: true }) })
  await b.runner.close()
  const signedInAt = join(b.dir, 'made-up-sign-in.json')
  writeFileSync(signedInAt, '{}')
  withEnv(t, { GROK_AUTH_PATH: signedInAt })
  b.commands.grok = fakeGrok(b.dir)
  b.backend.grants.answer = ({ step }) => ({ open: { proof: 'p'.repeat(43), computer: 'Mac mini' }, redeem: { proof: 'p'.repeat(43), agent: 'claude' } })[step] ?? {}
  b.start()
  const machine = () => b.backend.machines.get(b.config.machineId)
  await b.backend.until(() => grokOf(machine())?.problem === 'not_on_mac', 15000, 'the word')
  const { type, error } = await b.last(b.order(FIX, { proxy: { machine: 'mach_x', address: null, grant: `lgg_${'a'.repeat(43)}` } }))
  assert.equal(type, 'done', error)
  const shared = b.backend.grants.asked.filter(({ step }) => step === 'redeem')
  assert.equal(shared.length, 1)
  assert.ok(JSON.stringify(shared).includes('claude'), 'the accounts are named')
  assert.ok(!JSON.stringify(b.backend.grants.asked).includes('grok'))
  assert.deepEqual(starts(b.dir), ['--version'])
})

test('a server that doesn’t know Grok Build gets no new agent and no account of it, whatever the wall', UNIX, async t => {
  const { dir, backend, machine } = await placed(t, { mac: true }, { knownAgents: null })
  await backend.until(() => machine().polls >= 4 && machine().agents?.length && machine().accounts?.length, 15000, 'a few polls')
  assert.deepEqual(machine().agents.map(({ id }) => id), ['claude', 'codex'])
  for (const told of machine().told) assert.ok(!told.includes('grok'), told)
  assert.deepEqual(starts(dir), [])
})

test('Grok Build is never told of without its version, also after a restart, and the rest of the report stays whole', UNIX, async t => {
  const ctx = await withGrok(t)
  const { backend, commands, machine } = ctx
  const settled = async (word, more) => {
    const from = machine().polls
    const { runner } = ctx.start({ wallProblem: () => grokWallProblem({ mac: true }), probeEveryMs: 200, ...more })
    await backend.until(() => machine().polls >= from + 4 && machine().accounts?.length === 2 && machine().agents?.length >= 2 && grokOf(machine())?.problem === word, 15000, String(word))
    await runner.close()
    assert.deepEqual(machine().agents.map(({ id }) => id).filter(id => id !== 'grok'), ['claude', 'codex'])
    for (const { agents } of machine().told.map(told => JSON.parse(told))) for (const agent of agents ?? []) assert.ok(agent.version, JSON.stringify(agent))
  }
  await settled('not_on_mac')
  await settled('not_on_mac')
  commands.grok = fakeAgent(ctx.dir, 'without-version', 'process.exit(1)')
  await settled(undefined)
  assert.equal(grokOf(machine()), undefined)
})

test('the account commands and the status say why Grok Build can’t start here, and ask it for its version only', UNIX, async t => {
  const { dir, home, commands } = await withGrok(t)
  const wallProblem = () => grokWallProblem({ mac: true })
  const said = []
  const asked = words => account(home, words, { commands, print: line => said.push(line), wallProblem })
  assert.equal(await asked(['list']), 0)
  assert.equal(await asked(['login', 'grok']), 1)
  const { error } = await wallProblem()
  assert.deepEqual(said.filter(line => line.includes('Grok')), [`Grok Build: ${error}`, error])
  assert.deepEqual(starts(dir), ['--version'])
  for (const [problem, says] of [['not_on_mac', /^Grok Build: installed, but Legan works with it only on Linux\.$/], ['sandbox', /^Grok Build: installed, but its safety sandbox can't start/]]) assert.match(agentLines([{ id: 'grok', version: '1.0.121', problem }])[2], says)
})

test('while the program doesn’t say whether it is signed in, the status says that Legan couldn’t check its sign-in, and the runner reports it as not checked until its account is named', UNIX, async t => {
  const { dir, commands, home, start, backend, machine, run } = await withGrok(t)
  const line = async () => agentLines(await probeAgents({ grok: commands.grok }, home.tasks, { whole: true, wallProblem: stands }), {}, 'linux').find(said => said.startsWith('Grok Build'))
  assert.equal(await line(), 'Grok Build: ready (version 1.0.121).')
  for (const said of [listed(OUT), 'Something new.']) {
    signIn(join(dir, 'account'), { models: [said] })
    writeFileSync(process.env.GROK_AUTH_PATH, JSON.stringify({ said }))
    assert.equal(await line(), "Grok Build: installed (version 1.0.121). Legan couldn't check its sign-in.", said)
  }
  start({ wakeCheckMs: 100 })
  const named = () => machine()?.accounts?.some(({ agent }) => agent === 'grok')
  await backend.until(() => grokOf(machine())?.problem === 'unchecked', 15000, 'the word')
  assert.deepEqual([grokOf(machine()).version, !!named()], ['1.0.121', false])
  signIn(join(dir, 'account'))
  writeFileSync(process.env.GROK_AUTH_PATH, '{"said":"again"}')
  await backend.until(() => grokOf(machine()) && !grokOf(machine()).problem && named(), 15000, 'the agent and its account')
  assert.equal((await run({ prompt: 'write', folder: 'one' })).queued.status, 'done')
  for (const { agents } of machine().told.map(told => JSON.parse(told))) for (const agent of agents ?? []) assert.ok(!('unsure' in agent), JSON.stringify(agent))
})
