import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { watchAccounts } from '../accounts.mjs'
import { claudeLimits, codexLimits, limitOf, windowsUsed } from '../limits.mjs'
import { UNIX, builder } from './builder.mjs'
import { fakeAgent, saying } from './fake-agents.mjs'
import { setup, sleep, withEnv } from './harness.mjs'

const MINUTE = 60_000
const at = Date.UTC(2030, 0, 1) / 1000
const RESETS = '2030-01-01T00:00:00.000Z'
const said = info => ({ type: 'rate_limit_event', rate_limit_info: info, session_id: 's' })
const share = (utilization, over = {}) => said({ status: 'allowed', rateLimitType: 'five_hour', resetsAt: at, utilization, ...over })
const begun = { type: 'system', subtype: 'init', session_id: 's', model: 'haiku' }
const finished = { type: 'result', subtype: 'success', is_error: false, result: 'Done.' }
const window = (usedPercent, windowDurationMins, resetsAt = at) => ({ usedPercent, windowDurationMins, resetsAt })
const codexSays = (primary, secondary = null) => ({ rateLimits: { primary, secondary, rateLimitReachedType: null } })
const plant = (ctx, name, value) => writeFileSync(join(ctx.dir, `${name}.json`), JSON.stringify(value))
const claude = (email = 'minh@example.com', over = {}) => ({ loggedIn: true, authMethod: 'claude.ai', email, orgId: 'org-1', subscriptionType: 'max', ...over })
const codex = { account: { type: 'chatgpt', email: 'lan@example.org', planType: 'pro' } }
const machine = ctx => ctx.backend.machines.get(ctx.config.machineId)
const leftOf = ctx => machine(ctx).left?.map(({ agoMs, ...rest }) => { assert.ok(agoMs >= 0 && agoMs < MINUTE, `${agoMs}`); return rest })

test('each program’s own words become a window, the share used in percent and the reset time, and a missing share is not a number', () => {
  const claudes = info => windowsUsed(claudeLimits(info))
  assert.deepEqual(claudes(share(0.384).rate_limit_info), [{ window: 'five_hour', used: 38, resetsAt: RESETS }])
  assert.deepEqual(claudes({ status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 1.2 }), [{ window: 'seven_day', used: 100, resetsAt: null }])
  assert.deepEqual(claudes({ status: 'rejected', rateLimitType: 'five_hour', isUsingOverage: true }), [{ window: 'five_hour', used: 100, resetsAt: null }])
  for (const info of [undefined, null, {}, { status: 'allowed', rateLimitType: 'five_hour', resetsAt: at }, share('0.5').rate_limit_info, share(NaN).rate_limit_info, { utilization: 0.5 }, share(0.5, { rateLimitType: 'overage' }).rate_limit_info]) assert.deepEqual(claudes(info), [], JSON.stringify(info))
  const windows = { five_hour: { utilization: 0.38, resetsAt: at, status: 'allowed' }, seven_day: { utilization: 0.81, resetsAt: at, status: 'allowed_warning', surpassedThreshold: 0.75 }, seven_day_overage_included: { resetsAt: at, status: 'rejected' }, overage: { utilization: 0.1 }, seven_day_opus: { status: 'allowed' }, seven_day_sonnet: null }
  const calm = { status: 'allowed', resetsAt: at, rateLimitType: 'five_hour', isUsingOverage: false, unifiedWindows: windows }
  assert.deepEqual(claudes(calm), [['five_hour', 38], ['seven_day', 81], ['seven_day_overage_included', 100]].map(([window, used]) => ({ window, used, resetsAt: RESETS })), 'every window the program names, also those that limit nothing now')
  assert.equal(limitOf(claudeLimits(calm)), null, 'one full window alone stops nothing')
  assert.deepEqual(limitOf(claudeLimits({ ...calm, status: 'rejected' })), { window: 'five_hour', resetsAt: RESETS })
  assert.deepEqual(claudes({ ...share(0.5).rate_limit_info, unifiedWindows: {} }).map(({ used }) => used), [50])
  const codexes = answer => windowsUsed(codexLimits(answer))
  assert.deepEqual(codexes(codexSays(window(12, 300), window(61.6, 10080, null))), [{ window: 'five_hour', used: 12, resetsAt: RESETS }, { window: 'seven_day', used: 62, resetsAt: null }])
  assert.deepEqual(codexes(codexSays(window(0, 10080))), [{ window: 'seven_day', used: 0, resetsAt: RESETS }], 'a plan with one window has one')
  for (const answer of [null, {}, codexSays(null), codexSays({ windowDurationMins: 300 }), codexSays({ usedPercent: 5 })]) assert.deepEqual(codexes(answer), [], JSON.stringify(answer))
})

test('what a Claude Code run says of the plan reaches Legan, and an event without a share leaves the earlier one', async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude.account', claude())
  ctx.start()
  await ctx.backend.until(() => machine(ctx).accounts?.length, 30000, 'the account')
  assert.deepEqual(machine(ctx).left, [])
  const run = async (...lines) => ctx.backend.settled(ctx.backend.queueRun({ prompt: saying([begun, ...lines, finished]) }).id)
  await run(share(0.38), share(0.1, { rateLimitType: 'seven_day', resetsAt: undefined }))
  const both = [{ agent: 'claude', window: 'five_hour', used: 38, resetsAt: RESETS }, { agent: 'claude', window: 'seven_day', used: 10, resetsAt: null }]
  await ctx.backend.until(() => machine(ctx).left?.length === 2, 30000, 'what is left')
  assert.deepEqual(leftOf(ctx), both)
  await run(said({ status: 'allowed', rateLimitType: 'five_hour', resetsAt: at }))
  await run(share(0.4))
  await ctx.backend.until(() => machine(ctx).left[0].used === 40, 30000, 'the new share')
  assert.deepEqual(leftOf(ctx), [{ ...both[0], used: 40 }, both[1]])
})

test('the same number at a later time reaches Legan while a poll waits', async t => {
  const now = { is: Date.now() }
  const ctx = await setup(t, { backend: { holdMs: 60000 } })
  plant(ctx, 'claude.account', claude())
  ctx.start({ clock: () => now.is, wokeAfterMs: 60 * MINUTE })
  await ctx.backend.until(() => machine(ctx).accounts?.length, 30000, 'the account')
  const run = () => ctx.backend.settled(ctx.backend.queueRun({ prompt: saying([begun, share(0.38), finished]) }).id)
  await run()
  await ctx.backend.until(() => machine(ctx).left?.[0]?.agoMs === 0, 5000, 'what is left')
  now.is += 6 * MINUTE
  await run()
  await ctx.backend.until(() => machine(ctx).left[0].agoMs === 0, 5000, 'the later time')
})

test('the call that reads the Codex account also reads what is left, and its silence takes nothing away', async t => {
  const ctx = await setup(t)
  plant(ctx, 'codex.account', codex)
  plant(ctx, 'codex.limits', codexSays(window(27, 10080)))
  ctx.start({ probeEveryMs: 150 })
  await ctx.backend.until(() => machine(ctx).left?.length, 30000, 'what is left')
  assert.equal(machine(ctx).accounts.find(a => a.agent === 'codex').label, 'l•••@e•••.org')
  assert.deepEqual(leftOf(ctx), [{ agent: 'codex', window: 'seven_day', used: 27, resetsAt: RESETS }])
  rmSync(join(ctx.dir, 'codex.limits.json'))
  const { polls } = machine(ctx)
  await ctx.backend.until(() => machine(ctx).polls > polls + 1, 30000, 'more polls')
  assert.equal(leftOf(ctx)[0].used, 27)
})

async function watched(t, now = { is: 0 }) {
  const ctx = await setup(t)
  plant(ctx, 'claude.account', claude())
  let changes = 0
  const accounts = watchAccounts({ commands: ctx.commands, home: ctx.home, clock: () => now.is, onChange: () => { changes++ } })
  await accounts.check()
  changes = 0
  return { ctx, accounts, now, changes: () => changes, says: (...info) => accounts.hears('claude')(claudeLimits(share(...info).rate_limit_info)) }
}

test('the same number is told again only after five minutes, and a new one at once', async t => {
  const { accounts, now, changes, says } = await watched(t)
  for (const [minute, used, expected] of [[0, 0.38, 1], [1, 0.38, 1], [4.9, 0.384, 1], [5, 0.38, 2], [6, 0.39, 3], [7, 0.39, 3]]) {
    now.is = minute * MINUTE
    says(used)
    assert.equal(changes(), expected, `after ${minute} minutes`)
  }
  assert.deepEqual(accounts.left(), [{ agent: 'claude', window: 'five_hour', used: 39, resetsAt: RESETS, at: 6 * MINUTE }])
})

test('what was left of one account is never told of the next one, and a key, a token or a custom address has nothing', async t => {
  const { ctx, accounts, changes, says } = await watched(t)
  says(0.38)
  plant(ctx, 'claude.account', claude('other@example.com'))
  await accounts.check()
  assert.deepEqual(accounts.left(), [])
  says(0.1, { rateLimitType: 'seven_day' })
  assert.deepEqual(accounts.left().map(({ window, used }) => [window, used]), [['seven_day', 10]])
  for (const authMethod of ['api_key', 'oauth_token', 'third_party']) {
    plant(ctx, 'claude.account', { loggedIn: true, authMethod })
    await accounts.check()
    const before = changes()
    says(0.5)
    assert.deepEqual([accounts.left(), changes()], [[], before], authMethod)
  }
  plant(ctx, 'claude.account', { loggedIn: false })
  await accounts.check()
  says(0.5)
  assert.deepEqual(accounts.left(), [])
})

test('numbers that belong to an account that is not the known one yet are not kept', async t => {
  const { ctx, accounts } = await watched(t)
  plant(ctx, 'codex.account', codex)
  await accounts.check()
  plant(ctx, 'codex.account', { account: { type: 'chatgpt', email: 'mai@example.net', planType: 'pro' } })
  plant(ctx, 'codex.limits', codexSays(window(88, 10080)))
  const checking = accounts.check()
  await sleep(1)
  accounts.ended('codex', '401 Unauthorized')
  await checking
  assert.deepEqual([accounts.report().find(({ agent }) => agent === 'codex').label, accounts.left()], ['l•••@e•••.org', []])
  await accounts.check()
  assert.deepEqual([accounts.report().find(({ agent }) => agent === 'codex').label, accounts.left().map(({ used }) => used)], ['m•••@e•••.net', [88]])
})

for (const kind of ['chat', 'build']) {
  test(`a ${kind} on an address of your own says nothing about the plan of this computer`, UNIX, async t => {
    withEnv(t, { LEGAN_FAKE_AUTH: JSON.stringify(claude()), LEGAN_FAKE_KEY_SOURCE: 'apiKeyHelper' })
    const b = await builder(t)
    if (kind === 'chat') {
      b.commands.claude = fakeAgent(b.dir, 'chatter', `if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
if (process.argv[2] === 'auth') { console.log(process.env.LEGAN_FAKE_AUTH); process.exit(0) }
process.stdin.resume().on('end', () => { for (const line of ${JSON.stringify([{ ...begun, apiKeySource: 'apiKeyHelper' }, share(0.7), finished])}) console.log(JSON.stringify(line)) })`)
    }
    b.home.writeSources({ 'source-1': { agent: 'claude', address: 'http://127.0.0.1:1', key: 'made-up-key-of-an-address' } })
    await b.backend.until(() => machine(b).accounts?.length, 30000, 'the account')
    const ask = source => (kind === 'build'
      ? b.last(b.order(`fs.writeFileSync('src/sum.js', 'export const sum = (a, b) => a + b\\n'); out(${JSON.stringify(share(0.7))}); out(${JSON.stringify(finished)})`, {}, { source }))
      : b.last(b.backend.queueRun({ prompt: 'Say hello.', source })))
    assert.equal((await ask('source-1')).type, 'done')
    const { polls } = machine(b)
    await b.backend.until(() => machine(b).polls > polls + 1, 30000, 'more polls')
    assert.deepEqual(machine(b).left, [])
    assert.equal((await ask()).type, 'done')
    await b.backend.until(() => machine(b).left[0]?.used === 70, 30000, 'the same words without that address')
  })
}

test('an account the program never names has no numbers, neither its own nor those of the one before', async t => {
  const { ctx, accounts, changes } = await watched(t)
  plant(ctx, 'codex.account', { account: { type: 'chatgpt', planType: 'pro' } })
  plant(ctx, 'codex.limits', codexSays(window(27, 10080)))
  await accounts.check()
  const { label, fingerprint } = accounts.report().find(({ agent }) => agent === 'codex')
  assert.deepEqual([label, fingerprint, accounts.left()], ['ChatGPT account', null, []])
  const began = accounts.hears('codex')
  plant(ctx, 'codex.account', { account: { type: 'chatgpt', planType: 'plus' } })
  rmSync(join(ctx.dir, 'codex.limits.json'))
  await accounts.check()
  const before = changes()
  for (const hears of [began, accounts.hears('codex')]) hears(codexLimits(codexSays(window(80, 10080))))
  assert.deepEqual([accounts.left(), changes()], [[], before])
})

test('a job that began on one account says nothing about the next one signed in there', async t => {
  const { ctx, accounts, changes } = await watched(t)
  const hears = accounts.hears('claude')
  hears(claudeLimits(share(0.38).rate_limit_info))
  plant(ctx, 'claude.account', claude('other@example.com'))
  await accounts.check()
  const before = changes()
  hears(claudeLimits(share(0.9).rate_limit_info))
  assert.deepEqual([accounts.left(), changes()], [[], before])
  accounts.hears('claude')(claudeLimits(share(0.2).rate_limit_info))
  assert.deepEqual(accounts.left().map(({ used }) => used), [20])
})

test('a build says what is left of the account it uses here', UNIX, async t => {
  withEnv(t, { LEGAN_FAKE_AUTH: JSON.stringify(claude()) })
  const b = await builder(t)
  await b.backend.until(() => machine(b).accounts?.length, 30000, 'the account')
  await b.last(b.order(`out(${JSON.stringify(share(0.7))}); out(${JSON.stringify(finished)})`))
  await b.backend.until(() => machine(b).left[0]?.used === 70, 30000, 'what is left')
})

test('a window is called reached only when the program says so, never because the share is 100', async t => {
  const claudes = info => windowsUsed(claudeLimits({ resetsAt: at, rateLimitType: 'five_hour', ...info }))
  const codexes = answer => windowsUsed(codexLimits(answer))
  const stopped = { window: 'five_hour', used: 100, resetsAt: RESETS, reached: true }
  assert.deepEqual(claudes({ status: 'allowed_warning', utilization: 0.996 }), [{ window: 'five_hour', used: 100, resetsAt: RESETS }], 'rounded up')
  assert.deepEqual(claudes({ status: 'rejected', isUsingOverage: true }), [{ window: 'five_hour', used: 100, resetsAt: RESETS }], 'paid extra use goes on')
  assert.deepEqual(claudes({ status: 'rejected' }), [stopped])
  const others = { seven_day: { utilization: 0.4, resetsAt: at, status: 'allowed' } }
  assert.deepEqual(claudes({ status: 'rejected', unifiedWindows: others }), [{ window: 'seven_day', used: 40, resetsAt: RESETS }, stopped], 'also a window that the list leaves out')
  assert.deepEqual(claudes({ status: 'rejected', unifiedWindows: { ...others, five_hour: { status: 'rejected', resetsAt: at } } }), [{ window: 'seven_day', used: 40, resetsAt: RESETS }, stopped])
  assert.deepEqual(codexes(codexSays(window(100, 300), window(20, 10080))).map(one => one.reached), [undefined, undefined])
  const says = codexSays(window(100, 300), window(20, 10080))
  assert.deepEqual(codexes({ rateLimits: { ...says.rateLimits, rateLimitReachedType: 'primary' } }).map(one => one.reached), [true, undefined])

  const { accounts, changes, now } = await watched(t)
  const hear = info => accounts.hears('claude')(claudeLimits({ resetsAt: at, rateLimitType: 'five_hour', ...info }))
  hear({ status: 'allowed', utilization: 1 })
  hear({ status: 'rejected' })
  assert.deepEqual([changes(), accounts.left()], [2, [{ agent: 'claude', ...stopped, at: 0 }]], 'the word alone is news')
  hear({ status: 'rejected', isUsingOverage: true })
  assert.deepEqual(accounts.left().map(one => one.reached), [false], 'a full share that stops nothing says so')
  now.is = MINUTE
  hear({ status: 'allowed', utilization: 0 })
  assert.deepEqual(accounts.left(), [{ agent: 'claude', window: 'five_hour', used: 0, resetsAt: RESETS, at: MINUTE }], 'the next word takes it back')
})
