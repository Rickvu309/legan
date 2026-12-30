import assert from 'node:assert/strict'
import { test } from 'node:test'
import { oneBefore, HUB_ACCOUNT_FROM } from '../machines/testing/install.ts'
import { movedHub, movedSource, readOrder } from './setting.ts'
import { DEEPSEEK, HOME, HOME_LABEL, orderBench, PAID, REPORT, WORK, WORK_LABEL } from './testing/order.ts'
import { account, MARK } from './testing/router.ts'

const RELOAD = 'This order of accounts can’t be used. Load the page again, then try again.'
const GONE = 'This account isn’t on any of your computers now. Load the page again, then choose another one.'
const COSTS = '“DeepSeek” costs money per use. Say yes to that first, then save the order again.'
const outdated = (name: string) => ['acc-1', 'acc-2'].map(id => [id, 'runner_outdated', [name]])

test('the accounts that can stand in an order: sign-ins, own keys and each account of the own hub, with what costs per use', async () => {
  const s = await orderBench()
  await s.join()
  const found = (await s.candidates()).filter(({ agent }) => agent === 'claude')
  assert.deepEqual(found.map(({ label, agent, account: id, costs, rev, state, computers }) => [label, agent, id, costs, rev, state, computers]), [
    [WORK_LABEL, 'claude', undefined, false, undefined, 'ready', ['Laptop']],
    [HOME_LABEL, 'claude', undefined, false, undefined, 'ready', ['Desktop']],
    ['DeepSeek', 'claude', undefined, true, 1, 'ready', ['Laptop']],
    ['Work key', 'claude', 'acc-1', true, undefined, 'ready', ['Laptop']],
    ['Local model', 'claude', 'acc-2', false, undefined, 'ready', ['Laptop']],
  ])
  assert.ok(found.every(({ restsUntil }) => restsUntil === null))
  assert.equal((await s.request('GET', '/api/runs/order/accounts')).status, 401)
})

test('an account of a hub needs a runner that can name it, on the computer and on the hub', async () => {
  const s = await orderBench()
  await s.join()
  const states = async () => (await s.candidates()).filter(one => one.account).map(({ account: id, state, computers }) => [id, state, computers])
  await s.tell(s.laptop, { more: { version: oneBefore(HUB_ACCOUNT_FROM) } })
  assert.deepEqual(await states(), outdated('Laptop'))
  await s.tell(s.laptop, { more: { version: HUB_ACCOUNT_FROM } })
  await s.tell(s.desktop, { more: { hub: { rev: null, state: { ...REPORT, version: oneBefore(HUB_ACCOUNT_FROM) } } } })
  assert.deepEqual(await states(), outdated('Desktop'))
  await s.tell(s.desktop, { more: { hub: { rev: null, state: { ...REPORT, accounts: REPORT.accounts.map(one => ({ ...one, on: one.id !== 'acc-1' })) } } } })
  assert.deepEqual(await states(), [['acc-1', 'source_off', ['Desktop']], ['acc-2', 'ready', ['Laptop']]])
})

test('an API key that a program itself is signed in with costs per use too', async () => {
  const s = await orderBench({ signIn: account('claude', MARK, { method: 'api_key', label: 'API key' }) })
  const first = (await s.candidates()).find(({ agent }) => agent === 'claude')
  assert.deepEqual([first?.label, first?.costs, first?.rev], ['API key', true, undefined])
  const source = first?.source ?? ''
  assert.equal(await s.save({ claude: [{ source }] }), '“API key” costs money per use. Say yes to that first, then save the order again.')
  await s.orderIs({ source, paid: { at: PAID } })
})

test('a sign-in with a plan that sends its work to another address costs per use', async () => {
  const s = await orderBench({ signIn: account('claude', MARK, { method: 'oauth_token', label: 'Custom address', address: { host: 'one.example', custom: true } }) })
  const first = (await s.candidates()).find(({ agent }) => agent === 'claude')
  assert.deepEqual([first?.label, first?.costs], ['Custom address', true])
  assert.equal(await s.save({ claude: [{ source: first?.source }] }), '“Custom address” costs money per use. Say yes to that first, then save the order again.')
})

test('an order is saved with the person’s own accounts, and refused with a reason for every other entry', async () => {
  const s = await orderBench()
  await s.join()
  const key = await s.keySource()
  const codex = (await s.candidates()).find(({ agent }) => agent === 'codex')?.source ?? ''
  const [paid, hub] = [{ source: key, paid: { at: PAID, rev: 1 } }, { source: s.HUB, account: 'acc-1', paid: { at: PAID } }]
  await s.orderIs({ source: WORK }, { source: HOME }, paid, hub)
  const before = await s.stored()
  const refused: [string, unknown, string][] = [
    ['no list', 'all', RELOAD],
    ['no entry', [{ account: 'acc-1' }], RELOAD],
    ['twice', [{ source: WORK }, { source: WORK }], 'An account can stand in the order only once.'],
    ['gone', [{ source: `claude/mark/${'9'.repeat(64)}` }], GONE],
    ['another program', [{ source: codex }], 'Claude Code can’t use this account. Choose an account of Claude Code.'],
    ['a hub without its account', [{ source: s.HUB, paid: { at: PAID } }], GONE],
    ['another person’s hub', [{ source: 'claude/hub/guest_mira' }], 'A hub of another person can’t stand in the order. Choose one of your own accounts.'],
    ['a key without the yes', [{ source: key }], COSTS],
    ['a key with a yes to an earlier key', [{ source: key, paid: { at: PAID, rev: 2 } }], COSTS],
    ['a key of the hub without the yes', [{ source: s.HUB, account: 'acc-1' }], '“Work key” costs money per use. Say yes to that first, then save the order again.'],
    ['too many', Array.from({ length: 51 }, (_, n) => ({ source: `claude/mark/${n}` })), 'An order can hold at most 50 accounts.'],
  ]
  for (const [name, claude, text] of refused) assert.equal(await s.save({ claude }), text, name)
  assert.equal(await s.save({ madeup: [{ source: WORK }] }), RELOAD)
  assert.deepEqual(await s.stored(), before)
})

test('entries from before stay when their account is gone or its key changed, and the rest of the record is saved beside them', async () => {
  const s = await orderBench()
  const key = await s.keySource()
  const paid = { source: key, paid: { at: PAID, rev: 1 } }
  await s.orderIs({ source: WORK }, paid)
  await s.tell(s.laptop, { accounts: [], more: { sources: [{ ...DEEPSEEK, rev: 2 }] } })
  assert.equal(await s.save({ claude: [paid, { source: WORK }] }, { machine: s.laptop.machineId }), 'applied')
  assert.equal(await s.save({ claude: [paid, { source: WORK }, { source: HOME }] }), 'applied')
  assert.equal(await s.save({ claude: [{ source: key, paid: { at: '2026-12-02T00:00:00.000Z', rev: 1 } }] }), COSTS)
  assert.equal(await s.save({}), 'applied')
  assert.equal(await s.save({ claude: [{ source: HOME }] }, {}, 'patch'), 'applied')
})

test('an order names each program for itself, and what is no entry is left out when it is read', () => {
  const settings = { order: { claude: [{ source: WORK }, 7, { source: '' }, { source: HOME, extra: true }, { source: 'x', account: 'not allowed!' }], codex: 'all', madeup: [{ source: 'x' }] } }
  assert.deepEqual(readOrder(settings), { claude: [{ source: WORK }, { source: HOME }] })
  for (const none of [null, undefined, 'x', {}, { order: null }, { order: 'x' }, { order: [] }]) assert.deepEqual(readOrder(none), {})
})

test('a hub whose computer got a new entry keeps its place in the settings and in the order, for every program', () => {
  const settings = {
    machine: 'mach_1', routes: { chat: { agent: 'claude', source: 'claude/hub/mach_1', model: 'opus' }, message: { agent: 'codex', source: 'codex/mark/one', model: null } },
    order: { claude: [{ source: WORK }, { source: 'claude/hub/mach_1', account: 'acc-1', paid: { at: PAID } }, { source: 'claude/hub/mach_2', account: 'acc-1' }], codex: [{ source: 'codex/hub/mach_1', account: 'acc-2' }, 7] },
  }
  assert.deepEqual(movedHub(settings, 'mach_1', 'mach_2'), {
    routes: { ...settings.routes, chat: { agent: 'claude', source: 'claude/hub/mach_2', model: 'opus' } },
    order: { claude: [{ source: WORK }, { source: 'claude/hub/mach_2', account: 'acc-1', paid: { at: PAID } }], codex: [{ source: 'codex/hub/mach_2', account: 'acc-2' }, 7] },
  })
  assert.deepEqual(movedHub({ order: settings.order }, 'mach_2', 'mach_3'), { order: { ...settings.order, claude: [...settings.order.claude.slice(0, 2), { source: 'claude/hub/mach_3', account: 'acc-1' }] } })
  for (const none of [null, {}, { order: 'x' }, { routes: settings.routes, order: settings.order }]) assert.equal(movedHub(none, 'mach_7', 'mach_8'), null)
  assert.deepEqual(movedSource({ order: { claude: [{ source: 'asrc_1/1', paid: { at: PAID, rev: 3 } }] } }, 'asrc_1/1', 'asrc_2/1'), { order: { claude: [{ source: 'asrc_2/1', paid: { at: PAID, rev: 3 } }] } })
})

test('a hub that is paired again keeps its place in a stored order, and an old page can’t put the old one back', async () => {
  const s = await orderBench()
  await s.join()
  const hub = { source: s.HUB, account: 'acc-1', paid: { at: PAID } }
  await s.orderIs({ source: WORK }, hub)
  s.platform.clock.advance(1)
  const { code } = await s.machines.createPairingCode(s.person.accountId)
  const again = await s.ok('POST', '/api/runner/pair', { body: { code, name: 'Desktop', os: 'Ubuntu 24.04', previousToken: s.desktop.token } }) as { machineId: string }
  const moved = { claude: [{ source: WORK }, { ...hub, source: `claude/hub/${again.machineId}` }] }
  assert.deepEqual((await s.stored())?.['order'], moved)
  assert.equal(await s.save({ claude: [{ source: WORK }, hub] }), GONE)
  await s.platform.outbox.drain()
  assert.deepEqual((await s.stored())?.['order'], moved)
})
