import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OrderEntry, SourcePick } from '../../../../shared/index.ts'
import { HUB_ACCOUNT_FROM } from '../machines/testing/install.ts'
import { askRowOf } from '../runs/testing/turns.ts'
import { answer, asker, asksOf, askRun, FORKS, leaves, oldChat, question, refusal } from './testing/asks.ts'
import { bench, signIn, sourceOf, type Bench } from './testing/bench.ts'

const PRICES = 'chat-prices00'
const ASKED = 'ses-prices00'
const BY_NAME = { message: 'Ask @chat-prices00', pick: { agent: 'codex' } } as const
const PAID = '2026-12-01T00:00:00.000Z'
const CLAUDE = sourceOf('claude')
const GONE = `claude/mark/${'9'.repeat(64)}`
const FREE = [signIn('codex'), signIn('claude')]
const COSTS = [signIn('codex'), signIn('claude', { address: { host: 'ai.example.net', custom: false } })]
const KEY = { id: 'src-one', agent: 'claude', name: 'DeepSeek', kind: 'key', host: 'ai.example.net', model: 'big-model', rev: 1, problem: null }
const GONE_KEY = { ...KEY, id: 'src-two', name: 'Mistral', host: 'ai.example.org' }
const YES: OrderEntry[] = [{ source: CLAUDE, paid: { at: PAID } }]

let n = 0
async function orderIs(s: Bench, claude: OrderEntry[] | null) {
  const [done] = await s.records.mutate(s.me, 'server:runs', [{ mutationId: `runs:ask-order-${++n}`, op: 'put', collection: 'settings', id: 'computer', data: { agent: 'claude', models: {}, subagents: { on: true }, order: claude ? { claude: [...claude, { source: GONE }] } : {} } }])
  assert.equal(done?.status, 'applied', JSON.stringify(done))
}

async function withHub() {
  const s = await bench({ accounts: [signIn('codex')] })
  const source = await s.hub('Studio', ['key', 'local'])
  await s.poll(s.desk, { version: HUB_ACCOUNT_FROM, agents: FORKS })
  return { s, source, local: 'a1', paid: 'a0' }
}

async function gets(s: Bench, id: string): Promise<boolean> {
  const got = [...await s.poll(s.desk)]
  s.platform.clock.advance(5000)
  for (let i = 0; i < 3; i++) await s.runs.sweep()
  got.push(...await s.poll(s.desk))
  return got.some(one => one.id === id)
}

const MONEY = {
  'free': { accounts: FREE, before: [], after: [], may: true },
  'costs money': { accounts: COSTS, before: [], after: [], may: false },
  'costs money, with a yes': { accounts: COSTS, before: YES, after: YES, may: true },
  'costs money, and the yes is taken back while the question waits': { accounts: COSTS, before: YES, after: [], may: false },
}
const PICKS: Record<string, SourcePick | null> = { 'nothing': null, 'the program': { agent: 'claude' }, 'the account': { source: CLAUDE, pickedAccount: true } }

for (const [money, { accounts, before, after, may }] of Object.entries(MONEY)) test(`a chat at an account that is “${money}” is asked by the rule of its own turns`, async () => {
  for (const [picked, pick] of Object.entries(PICKS)) {
    const s = await bench({ accounts })
    await s.poll(s.desk, { version: HUB_ACCOUNT_FROM, agents: FORKS })
    await orderIs(s, null)
    await oldChat(s, ASKED, undefined, { pick })
    const main = await asker(s, BY_NAME)
    await orderIs(s, before)
    const sent = question(s, main, PRICES)
    const spends = may || picked === 'the account'
    await sent.response
    const [row] = await asksOf(s, main)
    if (!row) {
      const { isError, text } = await sent.told()
      assert.deepEqual([isError, spends], [true, false], `${picked}: ${text}`)
      continue
    }
    await leaves(sent)
    await orderIs(s, after)
    assert.equal(await gets(s, row.run), spends, picked)
  }
})

test('a question runs on the account of the hub that the asked chat ran on, also the next one', async () => {
  const { s, source, local } = await withHub()
  await orderIs(s, [{ source, account: local }])
  const old = await oldChat(s, ASKED)
  assert.equal(old.hub?.account, local)
  const main = await asker(s, { pick: { agent: 'codex' } })
  for (const way of ['fork', 'again']) {
    const { copy } = await answer(s, main, PRICES, `What does it cost? (${way})`, 'It costs 700.')
    assert.deepEqual([copy.ask, copy.hub?.account], [way, local])
  }
})

test('a chat on an account of a hub that costs money is asked when the person names it, or from the same account only', async () => {
  const { s, source, local, paid } = await withHub()
  await orderIs(s, [{ source, account: paid, paid: { at: PAID } }])
  assert.equal((await oldChat(s, ASKED)).hub?.account, paid)
  const same = await asker(s, { message: 'Ask that chat' })
  assert.equal(same.hub?.account, paid)
  assert.equal((await answer(s, same, PRICES, 'From the same account?', 'Yes.')).copy.hub?.account, paid)
  const named = await asker(s, BY_NAME)
  assert.equal((await answer(s, named, PRICES, 'By name?', 'Yes.')).copy.hub?.account, paid)
  await orderIs(s, [{ source, account: local }, { source, account: paid, paid: { at: PAID } }])
  const other = await asker(s, { message: 'Ask that chat' })
  assert.equal(other.hub?.account, local)
  assert.match(await refusal(question(s, other, PRICES)), /cost money[\s\S]*@/)
})

test('a question waits while the account of its chat is out of the order, and goes on when it is back', async () => {
  const { s, source, paid } = await withHub()
  const order = [{ source, account: paid, paid: { at: PAID } }]
  await orderIs(s, order)
  await oldChat(s, ASKED)
  const main = await asker(s, BY_NAME)
  const sent = question(s, main, PRICES)
  await leaves(sent)
  const [row] = await asksOf(s, main)
  for (const without of [[], null]) {
    await orderIs(s, without)
    assert.equal(await gets(s, row!.run), false)
  }
  await orderIs(s, order)
  const copy = await askRun(s)
  assert.deepEqual([copy.id, copy.hub?.account], [row!.run, paid])
})

for (const way of ['fork', 'again', 'saved'] as const) test(`a question that waits while its account rests never moves to one that costs money: ${way}`, async () => {
  const s = await bench({ accounts: FREE })
  s.platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() }
  await s.poll(s.desk, { version: HUB_ACCOUNT_FROM, agents: FORKS, sources: [KEY, GONE_KEY] })
  const sourceNamed = async (name: string) => String((await s.records.list(s.me, 'aiSources')).find(({ data }) => data?.['name'] === name)?.data?.['source'])
  const [key, gone] = [await sourceNamed(KEY.name), await sourceNamed(GONE_KEY.name)]
  await orderIs(s, [{ source: CLAUDE }, { source: key, paid: { at: PAID, rev: 1 } }])
  const old = await oldChat(s, ASKED, undefined, { pick: way === 'saved' ? { source: gone, pickedAccount: true } : null })
  assert.equal((await s.run(old.id)).choice?.source, way === 'saved' ? gone : CLAUDE)
  if (way === 'saved') await s.poll(s.desk, { sources: [KEY] })
  const main = await asker(s, { pick: { agent: 'codex' } })
  if (way === 'again') await answer(s, main, PRICES, 'What does it cost?', 'It costs 700.')
  await leaves(question(s, main, PRICES, 'And the tax?'))
  const { run } = (await asksOf(s, main)).at(-1)!
  const placeNow = async () => {
    const { source, ask } = JSON.parse((await askRowOf(s.platform.db, run)).all) as { source: string; ask: { way: string } }
    return [ask.way, source]
  }
  assert.deepEqual(await placeNow(), [way, CLAUDE])
  s.platform.clock.advance(1)
  const resetsAt = new Date(s.platform.clock.now().getTime() + 3_600_000).toISOString()
  const got = await s.poll(s.desk, { running: [main.id], left: [{ agent: 'claude', window: 'five_hour', used: 100, resetsAt, agoMs: 0, reached: true }] })
  assert.equal((await s.runs.resolve(s.me, { kind: 'chat' }, { person: s.me })).chosen?.source, key)
  for (let i = 0; i < 3; i++) {
    s.platform.clock.advance(5000)
    await s.runs.sweep()
    got.push(...await s.poll(s.desk, { running: [main.id, ...got.map(({ id }) => id)] }))
  }
  assert.deepEqual(await placeNow(), [way, CLAUDE])
  assert.ok(got.every(spec => spec.id !== run || !spec.source))
})
