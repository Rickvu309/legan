import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { readAccount } from '../accounts.mjs'
import { FIX, UNIX, builder } from './builder.mjs'
import { OWN_SIGN_INS, SAME_SIGN_INS, SIGN_IN_NAMES, calls, signInBelow } from './fake-agents.mjs'
import { eventually, setup, types, withEnv } from './harness.mjs'

for (const name of SIGN_IN_NAMES) delete process.env[name]

const PERSON = { loggedIn: true, authMethod: 'claude.ai', email: 'minh.tran@example.com', orgId: 'org-1', subscriptionType: 'max' }
const plant = (ctx, agent, value) => writeFileSync(join(ctx.dir, `${agent}.account.json`), JSON.stringify(value))

async function sourceOf(ctx, agent = 'claude') {
  const { account: { method, fingerprint, mark, address } } = await readAccount(agent, { command: ctx.commands[agent], home: ctx.home })
  return { method, fingerprint, mark, address: address?.custom ? address.host : null }
}

async function sent(ctx, signIn, spec = {}) {
  const run = ctx.backend.queueRun({ prompt: 'Write one line.', signIn, ...spec })
  await ctx.backend.settled(run.id)
  return { last: ctx.backend.events(run.id).at(-1), types: types(ctx.backend.events(run.id)) }
}

const started = (ctx, agent = 'claude') => existsSync(join(ctx.dir, `${agent}.calls`)) ? calls(ctx.dir, agent).length : 0

const refused = ({ last }, reason, words) => {
  assert.deepEqual([last.type, last.reason], ['failed', reason], JSON.stringify(last))
  assert.match(last.error, words)
}

const WAYS = [
  ['a Claude account', { ...PERSON }, 'none', {}],
  ['a token', { loggedIn: true, authMethod: 'oauth_token' }, 'none', {}],
  ['a custom address with its token', { loggedIn: true, authMethod: 'oauth_token' }, 'none', { ANTHROPIC_BASE_URL: 'https://ai.example.net/team', ANTHROPIC_AUTH_TOKEN: 'PLANTED-token' }],
  ['a key', { loggedIn: true, authMethod: 'api_key' }, 'ANTHROPIC_API_KEY', {}],
  ['a key from a script', { loggedIn: true, authMethod: 'api_key_helper' }, 'apiKeyHelper', {}],
]

for (const [way, account, says, env] of WAYS) test(`signed in with ${way} as its source says, a run is done; when Claude Code reports the other way of paying, it stops and nothing else is tried`, async t => {
  const ctx = await setup(t)
  withEnv(t, { ...env, LEGAN_FAKE_KEY_SOURCE: says })
  plant(ctx, 'claude', account)
  const source = await sourceOf(ctx)
  ctx.start()
  assert.equal((await sent(ctx, source)).last.type, 'done')
  assert.equal(started(ctx), 1)

  process.env.LEGAN_FAKE_KEY_SOURCE = says === 'none' ? '/login managed key' : 'none'
  const stopped = await sent(ctx, source, { prompt: '[wait]' })
  refused(stopped, 'account_changed', says === 'none' ? /started with an API key instead of the sign-in/ : /started without the API key/)
  assert.deepEqual(stopped.types, ['failed'])
  assert.deepEqual([started(ctx), started(ctx, 'codex')], [2, 0])
})

test('signed in as someone else, with a key, at another address or not at all, Claude Code is not started', async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude', PERSON)
  const source = await sourceOf(ctx)
  ctx.start()
  for (const other of [{ ...PERSON, email: 'lan@example.org' }, { loggedIn: true, authMethod: 'api_key' }]) {
    plant(ctx, 'claude', other)
    refused(await sent(ctx, source), 'account_changed', /signed in another way than the account this work was sent to/)
  }
  plant(ctx, 'claude', { loggedIn: false })
  refused(await sent(ctx, source), 'account_signed_out', /signed out on this computer.*account login claude/)
  plant(ctx, 'claude', { loggedIn: true, authMethod: 'oauth_token' })
  withEnv(t, { ANTHROPIC_BASE_URL: 'https://ai.example.net/team', ANTHROPIC_AUTH_TOKEN: 'PLANTED-token' })
  const custom = await sourceOf(ctx)
  assert.equal(custom.address, 'ai.example.net')
  process.env.ANTHROPIC_BASE_URL = 'https://other.example.net/team'
  refused(await sent(ctx, custom), 'account_changed', /signed in another way/)
  assert.equal(started(ctx), 0)
})

test('Codex says nothing about it in its output, so it is read right before the start: the same person runs, another one or a key does not', async t => {
  const ctx = await setup(t)
  const lan = { account: { type: 'chatgpt', email: 'lan@example.org', planType: 'plus' } }
  plant(ctx, 'codex', lan)
  const source = await sourceOf(ctx, 'codex')
  ctx.start()
  assert.equal((await sent(ctx, source, { agent: 'codex' })).last.type, 'done')
  assert.equal(started(ctx, 'codex'), 1)
  plant(ctx, 'codex', { account: { ...lan.account, email: 'minh@example.org' } })
  refused(await sent(ctx, source, { agent: 'codex' }), 'account_changed', /Codex on this computer is signed in another way/)
  plant(ctx, 'codex', lan)
  withEnv(t, { CODEX_API_KEY: 'PLANTED-key' })
  refused(await sent(ctx, source, { agent: 'codex' }), 'account_changed', /signed in another way/)
  assert.deepEqual([started(ctx, 'codex'), started(ctx)], [1, 0])
})

test('without a source from the server, or without a word from Claude Code about keys, a run goes on as before', async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude', PERSON)
  const source = await sourceOf(ctx)
  ctx.start()
  assert.equal((await sent(ctx, source)).last.type, 'done')
  withEnv(t, { LEGAN_FAKE_KEY_SOURCE: 'ANTHROPIC_API_KEY' })
  assert.equal((await sent(ctx, undefined)).last.type, 'done')
})

test('a build holds to the same rule, before the start and at it, and leaves no change behind', UNIX, async t => {
  withEnv(t, { LEGAN_FAKE_AUTH: JSON.stringify(PERSON), LEGAN_FAKE_KEY_SOURCE: 'none' })
  const b = await builder(t)
  const source = await sourceOf(b)
  assert.equal((await b.last(b.order(FIX, {}, { signIn: source }))).type, 'done')
  process.env.LEGAN_FAKE_KEY_SOURCE = 'ANTHROPIC_API_KEY'
  refused({ last: await b.last(b.order('wait()', { attempt: 2 }, { signIn: source })) }, 'account_changed', /started with an API key instead/)
  process.env.LEGAN_FAKE_AUTH = JSON.stringify({ ...PERSON, email: 'lan@example.org' })
  refused({ last: await b.last(b.order(FIX, { attempt: 3 }, { signIn: source })) }, 'account_changed', /signed in another way/)
})

async function withOwn(t, settings, method, env = {}) {
  withEnv(t, { LEGAN_FAKE_BELOW: signInBelow, LEGAN_FAKE_KEY_SOURCE: method === 'api_key_helper' ? 'apiKeyHelper' : 'none', ...env })
  const b = await builder(t)
  mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true })
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), JSON.stringify(settings))
  const source = await sourceOf(b)
  assert.equal(source.method, method)
  return { ...b, source }
}

for (const [own, settings, method, env] of OWN_SIGN_INS) test(`a build does not start when the person’s own settings sign in with ${own}, and says why`, UNIX, async t => {
  const b = await withOwn(t, settings, method, env)
  for (const [attempt, signIn] of [[1, b.source], [2, undefined]]) {
    const order = b.order(FIX, { attempt }, { signIn })
    const last = await b.last(order)
    refused({ last }, 'agent_signed_out', /isn't signed in for builds.* the account this work was sent to\. .*doesn't count/)
    assert.ok(!last.error.includes('PLANTED'))
    assert.ok(!existsSync(join(b.home.work, order.id, 'code')), 'no copy was made')
  }
})

for (const [own, settings, method, env] of SAME_SIGN_INS) test(`a build starts when the person’s own settings have ${own}`, UNIX, async t => {
  const b = await withOwn(t, settings, method, env)
  const last = await b.last(b.order(FIX, {}, { signIn: b.source }))
  assert.equal(last.type, 'done', last.error)
})

test('a build sent to an address that is only in the person’s own settings does not start; the same address on the computer itself runs it', UNIX, async t => {
  withEnv(t, { LEGAN_FAKE_AUTH: JSON.stringify({ loggedIn: true, authMethod: 'oauth_token' }), LEGAN_FAKE_KEY_SOURCE: 'none' })
  const b = await builder(t)
  const env = { ANTHROPIC_BASE_URL: 'https://ai.example.net/team', ANTHROPIC_AUTH_TOKEN: 'PLANTED-token' }
  mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true })
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), JSON.stringify({ env }))
  const source = await sourceOf(b)
  assert.equal(source.address, 'ai.example.net')
  const order = b.order(FIX, {}, { signIn: source })
  refused({ last: await b.last(order) }, 'agent_signed_out', /isn't signed in for builds on this computer.*\. .*a model address that is only there/)
  assert.ok(!existsSync(join(b.home.work, order.id, 'code')), 'no copy was made')
  withEnv(t, env)
  assert.equal((await b.last(b.order(FIX, { attempt: 2 }, { signIn: source }))).type, 'done')
})

test('a build looks at the sign-in again right before its agent starts, also when it changed while the packages were installed', UNIX, async t => {
  withEnv(t, { LEGAN_FAKE_BELOW: signInBelow, LEGAN_FAKE_KEY_SOURCE: 'none' })
  const b = await builder(t, { install: 'cd "$CLAUDE_CONFIG_DIR" && touch installing && while [ ! -e changed ]; do sleep 0.05; done' })
  const settings = process.env.CLAUDE_CONFIG_DIR
  mkdirSync(settings, { recursive: true })
  const source = await sourceOf(b)
  const agent = join(b.dir, 'agent-started')
  const order = b.order(`fs.writeFileSync(${JSON.stringify(agent)}, ''); ${FIX}`, {}, { signIn: source })
  await eventually(() => existsSync(join(settings, 'installing')), 'the install')
  writeFileSync(join(settings, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://ai.example.net/team' } }))
  writeFileSync(join(settings, 'changed'), '')
  refused({ last: await b.last(order) }, 'agent_signed_out', /isn't signed in for builds/)
  assert.ok(!existsSync(agent), 'the agent did not start')
})
