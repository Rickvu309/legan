import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { MachineId, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, TEST_FACTORY_ORIGIN, TEST_TASK_ORIGIN, testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { documents } from '../documents/index.ts'
import { factory } from '../factory/index.ts'
import { files } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { machines, setPollHold, type MachinesHandle, type RunSpec } from '../machines/index.ts'
import { needs } from '../needs/index.ts'
import { runs, type RunsHandle } from '../runs/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import type { Entry } from './entries.ts'
import { bot, type BotHandle } from './index.ts'

type Handles = { records: WorkspaceHandle; runner: RunsHandle; computers: MachinesHandle; conversation: BotHandle }

const REPO = 'github.com/kestrel/client-portal'
const HEAD = 'b'.repeat(40)
const SIGN_IN = { agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), expiresAt: null }
const POLL = {
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.400', model: 'sonnet' }], running: [], version: '0.2.18', commands: true, accounts: [SIGN_IN],
  repos: [{ key: REPO, name: 'client-portal', defaultBranch: 'main', host: 'github', checks: [] }],
}
const LINK = `\n\nOpens ${TEST_FACTORY_ORIGIN}/kestrel/work-order/WO-1`

const done = (n: number) => ({
  type: 'done', text: 'Built.', files: [],
  evidence: { repository: REPO, base: 'a'.repeat(40), head: HEAD, branch: `legan/wo-1-attempt-${n}`, files: [{ path: 'src/job.ts', change: 'added', added: 12, removed: 0 }], patch: null, patchTruncated: false, redacted: false, checks: [] },
})

async function atFactory(t: TestContext, { factoryOrigin = TEST_FACTORY_ORIGIN }: { factoryOrigin?: string | null } = {}) {
  let handles: Handles | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      handles = { records: use(workspace), runner: use(runs), computers: use(machines), conversation: use(bot) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, factory, needs, bot, probe], {
    start: new Date('2026-12-16T10:00:00.000Z'), taskOrigin: TEST_TASK_ORIGIN, ...(factoryOrigin && { factoryOrigin }),
  })
  t.after(() => platform.close())
  setPollHold(platform, 0)
  assert.ok(handles)
  const { records, runner, computers, conversation } = handles
  const { accountId, headers } = await testSignIn(app, platform, 'an@khachhang.vn')
  platform.mayBuild(accountId, true)
  const send = async (path: string, body: unknown, method = 'POST', auth: Record<string, string> = headers) => {
    const res = await app.request(`/api${path}`, { method, headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const answer = (await res.json()) as Record<string, unknown>
    assert.ok(res.ok, JSON.stringify(answer))
    return answer
  }
  await send('/auth/workspace', { name: 'Kestrel', slug: 'kestrel' })
  let writes = 0
  const write = async (collection: string, id: string, data: Record<string, unknown>, op: 'put' | 'patch' = 'put') => {
    const own = collection === 'projects' || collection === 'storeValues'
    const [result] = await records.mutate<string>(accountId, own ? 'browser' : 'server:factory', [{ mutationId: `${own ? '' : 'factory:'}notice-${++writes}`, collection, id, op, data }])
    assert.equal(result?.status, 'applied', JSON.stringify(result))
  }
  await write('storeValues', 'settings', { value: { features: { factory: { enabled: true } } } })
  await write('projects', 'portal', { name: 'Client portal' })
  await send('/bot/notices', { zone: 'UTC' }, 'PATCH')

  const { code } = await computers.createPairingCode(accountId)
  const { token, machineId } = (await send('/runner/pair', { code, name: 'Desk', os: 'Ubuntu 24.04' })) as { token: string; machineId: MachineId }
  const asRunner = { authorization: `Bearer ${token}` }
  const claim = async (more: Partial<typeof POLL> = {}): Promise<RunSpec> => {
    const { commands } = (await send('/runner/poll', { ...POLL, ...more }, 'POST', asRunner)) as { commands: Array<{ type: string; run?: RunSpec }> }
    const [run] = commands.flatMap(one => (one.type === 'run' && one.run ? [one.run] : []))
    assert.ok(run)
    return run
  }
  await send('/runner/poll', POLL, 'POST', asRunner)
  const { records: all } = await records.snapshot(accountId)
  const shown = all.find(one => one.collection === 'agentAccounts')
  const { account } = (await send(`/machines/${machineId}/accounts`, { agent: SIGN_IN.agent, method: SIGN_IN.method, label: SIGN_IN.label, person: shown?.data?.['person'] ?? null })) as { account: { id: string } }

  const said: string[] = []
  conversation.connect({
    reach: async () => ({ telegram: { name: 'Telegram', chats: true, connected: true, linkedAt: new Date('2026-12-16T09:00:00.000Z'), carriesNotices: true } }),
    speak: async ({ text, open }) => void said.push(text + (open ? `\n\nOpens ${open}` : '')),
  })
  const settle = async () => {
    await platform.outbox.drain()
    platform.clock.advance(30_000)
    await conversation.lookAtNotices()
    await platform.outbox.drain()
  }
  await conversation.lookAtNotices()

  const attempts = new Map<number, number>()
  const starts = async (place = 1) => {
    const [order, key] = [`wor_${place}`, `WO-${place}`]
    platform.clock.advance(1000)
    const n = (attempts.get(place) ?? 0) + 1
    attempts.set(place, n)
    const at = platform.clock.now().toISOString()
    const attempt = `${order}:${n}`
    const work = { action: 'build' as const, order, key, attempt: n, title: 'Add the reminder job', repository: REPO, from: null, account: account.id, proxy: null }
    const run = await runner.start(accountId, { startedBy: accountId, sessionId: `wo-${order}`, requestId: `attempt:${attempt}`, projectId: 'portal', title: `${key} Add the reminder job`, message: `Attempt ${n}`, prompt: 'Build it.', agent: 'claude', model: 'haiku', machineId, work })
    await write('workAttempts', attempt, {
      id: attempt, order, project: 'portal', n, run: run.id, session: `wo-${order}`, state: 'queued', title: 'Add the reminder job', criteria: [], checks: [], repository: REPO, target: { machine: machineId, machineName: 'Desk', agent: 'claude', model: 'haiku', account: account.id },
      reason: null, review: null, startedAt: at, endedAt: null,
    })
    await write('workOrders', order, { id: order, ready: true, project: 'portal', key, title: 'Add the reminder job', stage: 'queued', readyAt: at, canceledAt: null, latestAttempt: attempt, latestDelivery: null, acceptedAttempt: null, attempts: n, blockedBy: [], createdAt: at, updatedAt: at })
    await platform.outbox.drain()
    return { run, n }
  }
  const builds = async () => {
    const { run, n } = await starts()
    return { run, n, spec: await claim() }
  }
  const report = async (spec: RunSpec, event: Record<string, unknown>) => {
    platform.clock.advance(1000)
    await send(`/runner/runs/${spec.id}/events`, { leaseToken: spec.leaseToken, events: [{ seq: 1, type: 'started', sessionId: 'agent-1', model: 'haiku' }, { seq: 2, ...event }] }, 'POST', asRunner)
  }
  const stage = async () => (await records.get(accountId, 'workOrders', 'wor_1'))?.data?.stage
  const notices = async () => {
    const res = await app.request('/api/bot/history', { headers })
    return ((await res.json()) as { entries: Entry[] }).entries.filter(one => one.kind === 'notice').toReversed()
  }
  return { app, headers, platform, conversation, records, asRunner, runner, accountId, machineId, send, write, claim, starts, builds, computers, report, stage, settle, notices, said }
}

test('a build that asks, fails and waits for its review tells the person once each, with the Factory’s own address', async t => {
  const s = await atFactory(t)
  const asking = await s.builds()
  await s.report(asking.spec, { type: 'question', text: 'Which time zone?' })
  await s.settle()
  const failing = await s.builds()
  await s.report(failing.spec, { type: 'failed', error: 'The disk is full.' })
  await s.settle()
  const ready = await s.builds()
  await s.report(ready.spec, done(ready.n))
  await s.settle()
  await s.settle()
  assert.equal(await s.stage(), 'review')
  assert.deepEqual(s.said, [
    `Legan: WO-1 Add the reminder job has stopped and has a question: “Which time zone?”${LINK}`,
    `Legan: WO-1 Add the reminder job did not finish: The disk is full.${LINK}`,
    `Legan: WO-1 Add the reminder job needs you. Review the attempt.${LINK}`,
  ])
  assert.deepEqual((await s.notices()).map(one => [one.subkind, one.content['product'], one.content['path']]), [
    ['needs_you', 'factory', '/work-order/WO-1'], ['failed', 'factory', '/work-order/WO-1'], ['needs_you', 'factory', '/work-order/WO-1'],
  ])
  const { rows } = await s.platform.db.query<{ row: string }>('select t::text as row from bot_notice_told t where account_id = $1', [s.accountId])
  assert.equal(rows.length, 3)
  assert.doesNotMatch(rows.map(({ row }) => row).join(), /reminder|disk|zone/i, 'what was told is kept without its words')
})

test('a build the person stopped tells nothing, while it waited and while it ran', async t => {
  const s = await atFactory(t)
  const running = await s.builds()
  await s.runner.stop(s.accountId, running.run.id)
  await s.report(running.spec, { type: 'stopped' })
  await s.settle()
  assert.equal(await s.stage(), 'failed')
  assert.deepEqual(await s.notices(), [])

  const lost = await s.builds()
  await s.runner.stop(s.accountId, lost.run.id)
  s.platform.clock.advance(120_000)
  await s.runner.sweep()
  await s.settle()
  assert.deepEqual(await s.notices(), [])
})

test('a build the person reviewed within the 30 seconds tells nothing', async t => {
  const s = await atFactory(t)
  const { spec, n } = await s.builds()
  await s.report(spec, done(n))
  await s.platform.outbox.drain()
  await s.write('workOrders', 'wor_1', { stage: 'accepted', acceptedAttempt: `wor_1:${n}` }, 'patch')
  await s.settle()
  assert.deepEqual(await s.notices(), [])
})

test('without a Factory address the notice has no link, and in the morning message a Factory of its own has its address', async t => {
  const bare = await atFactory(t, { factoryOrigin: null })
  const first = await bare.builds()
  await bare.report(first.spec, { type: 'failed', error: 'The disk is full.' })
  await bare.settle()
  assert.deepEqual(bare.said, ['Legan: WO-1 Add the reminder job did not finish: The disk is full.'])

  const s = await atFactory(t)
  await s.send('/bot/notices', { kinds: { failed: 'morning' } }, 'PATCH')
  const held = await s.builds()
  await s.report(held.spec, { type: 'failed', error: 'The disk is full.' })
  await s.settle()
  s.platform.clock.advance(Date.parse('2026-12-17T08:00:00Z') - s.platform.clock.now().getTime())
  await s.settle()
  assert.deepEqual(s.said, [`Legan: your morning message.\n\nFailed\n• WO-1 Add the reminder job\n\nOpen Legan: ${TEST_FACTORY_ORIGIN}/kestrel/factory`])
})

test('a pull request that could not be opened is told as not delivered, unless the person stopped it', async t => {
  for (const [event, told] of [[{ type: 'failed', error: 'The branch is protected.' }, true], [{ type: 'stopped' }, false]] as const) {
    const s = await atFactory(t)
    const { spec, n } = await s.builds()
    await s.report(spec, done(n))
    await s.settle()
    const delivery = await s.runner.start(s.accountId, {
      startedBy: s.accountId, sessionId: 'wo-wor_1', requestId: 'deliver:1', projectId: 'portal', title: 'WO-1 Add the reminder job', message: 'Deliver', agent: 'claude', machineId: s.machineId,
      work: { action: 'deliver', order: 'wor_1', key: 'WO-1', attempt: n, repository: REPO, branch: `legan/wo-1-attempt-${n}`, base: 'main', head: HEAD, title: 'Add the reminder job', body: '', pullRequest: null },
    })
    const sending = await s.claim()
    if (!told) await s.runner.stop(s.accountId, delivery.id)
    await s.report(sending, event)
    await s.platform.outbox.drain()
    await s.write('workDeliveries', 'dlv_1', { id: 'dlv_1', order: 'wor_1', attempt: `wor_1:${n}`, project: 'portal', n: 1, run: delivery.id, state: 'failed', pullRequest: null, startedAt: s.platform.clock.now().toISOString() })
    await s.write('workOrders', 'wor_1', { stage: 'delivery_failed', latestDelivery: 'dlv_1' }, 'patch')
    await s.settle()
    assert.deepEqual(s.said.slice(1), told ? [`Legan: WO-1 Add the reminder job was not delivered: The branch is protected.${LINK}`] : [])
  }
})

test('a build that waits for a computer is told like other work that waits for one', async t => {
  const s = await atFactory(t)
  await s.starts()
  s.platform.clock.advance(10 * 60_000)
  await s.computers.sweep()
  for (let i = 0; i < 6; i++) await s.runner.sweep()
  await s.settle()
  assert.deepEqual(s.said, [`Legan: WO-1 Add the reminder job can’t start yet. Wake up its computer.${LINK}`])
  assert.deepEqual((await s.notices()).map(one => [one.subkind, one.reason]), [['needs_you', 'waiting']])
  await s.settle()
  assert.equal(s.said.length, 1)
})

test('a notice that an older server wrote during a deploy is not told again, and its kind can be turned down', async t => {
  const s = await atFactory(t)
  const { spec, run } = await s.builds()
  await s.report(spec, { type: 'failed', error: 'The disk is full.' })
  await s.settle()
  const told = async () => (await s.platform.db.query('select fact, entry_id, kind, less, at from bot_notice_told where account_id = $1', [s.accountId])).rows
  const before = await told()
  assert.equal(before.length, 1)
  const forgets = () => s.platform.db.query('delete from bot_notice_told where account_id = $1', [s.accountId])
  await forgets()
  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.changed.bot', 'again', { accountId: s.accountId, runId: run.id }))
  await s.settle()
  assert.deepEqual(await told(), before)
  assert.equal(s.said.length, 1)
  await forgets()
  const [notice] = await s.notices()
  assert.equal((await s.send(`/bot/notices/${notice?.id}/less`, {}))['now'], 'morning')
  assert.equal((await told()).length, 1)
  await forgets()
  const binh = await testSignIn(s.app, s.platform, 'binh@khachhang.vn')
  assert.equal((await s.app.request(`/api/bot/notices/${notice?.id}/less`, { method: 'POST', headers: binh.headers })).status, 404)
  assert.equal((await s.platform.db.query('select 1 from bot_notice_told')).rowCount, 0, 'somebody else takes nothing over')
})

for (const [what, path] of [['it', (id: string) => `/api/bot/entries/${id}`], ['the conversation', () => '/api/bot/entries'], ['its day', (_id: string, at: string) => `/api/bot/days/${at.slice(0, 10)}?zone=UTC`]] as const) test(`a notice that an older server wrote is not told again once ${what} was deleted`, async t => {
  const s = await atFactory(t)
  const { spec, run } = await s.builds()
  await s.report(spec, { type: 'failed', error: 'The disk is full.' })
  await s.settle()
  await s.platform.db.query('delete from bot_notice_told')
  const [notice] = await s.notices()
  assert.ok(notice)
  assert.ok((await s.app.request(path(notice.id, notice.at), { method: 'DELETE', headers: s.headers })).ok)
  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.changed.bot', 'again', { accountId: s.accountId, runId: run.id }))
  await s.settle()
  assert.deepEqual(await s.notices(), [])
  assert.equal(s.said.length, 1)
})

test('a notice that BOT_NOTICES holds back at the last moment makes no unsubscribe link and no button', async t => {
  const s = await atFactory(t)
  const made = async () => Promise.all(['bot_notice_stops', 'bot_buttons'].map(async table => (await s.platform.db.query(`select 1 from ${table}`)).rowCount))
  s.conversation.connect({ speak: async ({ notice, buttons }) => void await Promise.all([notice?.stop(), buttons?.()]) })
  for (const [notices, links] of [[true, 1], [false, 1]] as const) {
    const { spec } = await s.builds()
    await s.report(spec, { type: 'failed', error: 'The disk is full.' })
    await s.platform.outbox.drain()
    s.platform.clock.advance(30_000)
    await s.conversation.lookAtNotices()
    s.platform.config.bot.notices = notices
    await s.platform.outbox.drain()
    assert.deepEqual(await made(), [links, links], `BOT_NOTICES ${notices}`)
  }
  assert.deepEqual((await s.notices()).map(one => one.channel), ['telegram', 'app'])
})

test('trying the checks tells nothing, whether they ran or could not, and a build that fails after it is told', async t => {
  const s = await atFactory(t)
  const [repo] = POLL.repos
  assert.ok(repo)
  const withChecks = { version: '9.0.0', repos: [{ ...repo, checks: [{ name: 'Tests', command: 'npm test' }] }] } as unknown as Partial<typeof POLL>
  const { rows: [before] } = await s.platform.db.query<{ n: number }>('select count(*)::int as n from bot_entries where account_id = $1', [s.accountId])
  const tried = { name: 'Tests', command: 'npm test', status: 'failed', exitCode: 1, durationMs: 9, log: null }
  for (const [n, event, state] of [[1, { type: 'failed', error: 'The disk is full.' }, 'failed'], [2, { type: 'done', text: '', checked: { commit: HEAD, install: null, checks: [tried] } }, 'done']] as const) {
    await s.send('/runner/poll', { ...POLL, ...withChecks }, 'POST', s.asRunner)
    await s.send('/factory/checks', { requestId: `try-${n}`, machine: s.machineId, repository: REPO })
    const spec = await s.claim(withChecks)
    assert.equal(spec.work?.action, 'checks')
    await s.report(spec, event)
    await s.settle()
    const { records: kept } = await s.records.snapshot(s.accountId)
    assert.deepEqual(kept.filter(one => one.collection === 'checkTries').map(one => one.data?.['state']), [state])
  }
  await s.settle()
  const { rows: [after] } = await s.platform.db.query<{ n: number }>('select count(*)::int as n from bot_entries where account_id = $1', [s.accountId])
  assert.deepEqual([after, s.said, await s.notices()], [before, [], []])

  await s.send('/runner/poll', POLL, 'POST', s.asRunner)
  const failing = await s.builds()
  await s.report(failing.spec, { type: 'failed', error: 'The disk is full.' })
  await s.settle()
  assert.deepEqual(s.said, [`Legan: WO-1 Add the reminder job did not finish: The disk is full.${LINK}`])
  assert.deepEqual((await s.notices()).map(one => one.subkind), ['failed'])
})

test('ten builds of which one stops at the plan’s limit give one notice, and the nine that wait for the plan give none', async t => {
  const s = await atFactory(t)
  s.runner.buildHold(async (_q, _accountId, { waiting, limited }) => new Map(limited.length ? waiting.map(({ run }) => [run, 'Waiting for the account’s limit to reset.']) : []), new Set([s.accountId]))
  await s.send(`/machines/${s.machineId}/at-once`, { atOnce: 1 }, 'PUT')
  const made = []
  for (let place = 1; place <= 10; place++) made.push((await s.starts(place)).run.id)
  await s.report(await s.claim(), { type: 'failed', error: 'Usage limit reached.', reason: 'plan_limit' })
  for (let i = 0; i < 5; i++) await s.runner.sweep()
  const causes = await Promise.all(made.slice(1).map(async id => (await s.runner.get(s.accountId, id))?.queuedCause))
  assert.deepEqual(causes, Array(9).fill('plan_limit'))
  await s.settle()
  await s.settle()
  assert.deepEqual((await s.notices()).map(one => one.text), ['WO-1 Add the reminder job did not finish: Usage limit reached.'])
  assert.equal(s.said.length, 1)
})
