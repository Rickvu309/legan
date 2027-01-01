import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { signIn, sourceOf } from './testing/bench.ts'
import { building, REPOS } from './testing/builds.ts'

const TOOLS = ['start_build', 'check_builds', 'stop_build', 'list_build_computers']

test('only a Factory chat of a person who may build and has sub-agents on gets the tools for builds', async () => {
  const s = await building()
  const has = async (more: object = {}) => (await s.names(await s.chat(more))).filter(name => TOOLS.includes(name))
  assert.deepEqual(await has(), TOOLS)
  assert.deepEqual(await has({ factory: null, projectId: null }), [])
  s.platform.mayBuild(s.me, false)
  assert.deepEqual(await has(), [])
  s.platform.mayBuild(s.me, true)
  await s.write('settings', 'computer', { agent: 'claude', models: {} })
  assert.deepEqual(await has(), [])
})

test('a chat never gets a tool that accepts, reviews or delivers a result', async () => {
  const s = await building()
  assert.deepEqual((await s.names(await s.chat())).filter(name => /accept|review|deliver|approve|merge|decide/.test(name)), [])
})

test('turning sub-agents off, or the Factory off, closes a tool that a turn already has', async () => {
  const s = await building()
  const order = await s.add()
  const main = await s.chat()
  await s.write('settings', 'computer', { agent: 'claude', models: {} })
  await s.refuses(main, 'start_build', { order: order.key })
  await s.settings({})
  await s.write('storeValues', 'settings', { value: { features: { factory: { enabled: false } } } })
  await s.refuses(main, 'start_build', { order: order.key })
  assert.deepEqual(await s.rows(), [])
})

test('the setting for builds wins over the choice of the agent, and the chat hears it', async () => {
  const s = await building()
  await s.settings({}, { routes: { build: { source: sourceOf('claude') } } })
  const order = await s.add()
  const main = await s.chat()
  const said = await s.says(main, 'start_build', { order: order.key, agent: 'Codex' })
  assert.match(said, /Claude Code/)
  assert.match(said, /The person’s default for builds was used, not the AI you chose/)
  assert.match(said, /Tell the person that/)
})

test('the choice of the agent counts with no setting for builds, and when the person named the AI', async () => {
  for (const [routes, message] of [[{}, 'Build it'], [{ routes: { build: { source: sourceOf('claude') } } }, 'Build it with Codex']] as const) {
    const s = await building()
    await s.settings({}, routes)
    const order = await s.add()
    const said = await s.says(await s.chat({ message }), 'start_build', { order: order.key, agent: 'Codex' })
    assert.match(said, /is being built: Codex/)
    assert.doesNotMatch(said, /default/)
  }
})

test('the computers for a build are those with its repository', async () => {
  const s = await building()
  const order = await s.add()
  await s.poll(await s.pair('Laptop'))
  const said = await s.says(await s.chat(), 'list_build_computers', { order: order.key })
  assert.match(said, /“Desk”/)
  assert.doesNotMatch(said, /Laptop/)
  assert.doesNotMatch(said, /sub-agent/)
})

test('a result is read again with its order, and at most 600 characters are the words of the agent', async () => {
  const s = await building()
  const order = await s.add()
  const main = await s.chat()
  await s.says(main, 'start_build', { order: order.key })
  await s.built(order, `${'x'.repeat(600)}END`)
  const said = await s.says(main, 'check_builds', { order: order.key })
  assert.match(said, /In the words of the agent that built it:/)
  assert.ok(said.includes('x'.repeat(590)))
  assert.doesNotMatch(said, /END$/m)
  assert.match(said, /“Unit tests”: passed/)
})

test('an AI that costs money builds only when it is the setting for builds', async () => {
  const s = await building({ accounts: [signIn('claude'), signIn('codex', { address: { host: 'ai.example.net', custom: false } })] })
  const order = await s.add()
  const main = await s.chat()
  assert.match(await s.refuses(main, 'start_build', { order: order.key, agent: 'Codex' }), /may cost money for each use, so a build uses it only when it is the default for builds\./)
  assert.deepEqual(await s.rows(), [])
  await s.settings({}, { routes: { build: { source: sourceOf('codex') } } })
  assert.match(await s.says(main, 'start_build', { order: order.key }), /is being built: Codex/)
})

for (const canBuild of [false, true]) test(`a build on a named computer never falls to an agent that a person has to choose${canBuild ? ', also when that agent can build' : ''}`, async t => {
  const { can } = AGENTS.grok
  t.after(() => Object.assign(AGENTS.grok, { can }))
  Object.assign(AGENTS.grok, { can: { ...can, builds: canBuild } })
  const s = await building()
  const order = await s.add()
  const main = await s.chat()
  const laptop = await s.pair('Laptop')
  await s.poll(laptop, { accounts: [signIn('grok')], repos: REPOS })
  await s.refuses(main, 'start_build', { order: order.key, computer: 'Laptop' })
  assert.deepEqual(await s.rows(), [])
  assert.equal(await s.runOf(order), undefined)
  if (!canBuild) return
  await s.settings({}, { agent: 'grok', routes: { build: { source: sourceOf('grok') } } })
  assert.match(await s.says(main, 'start_build', { order: order.key, computer: 'Laptop' }), /is being built: Grok Build/)
})
