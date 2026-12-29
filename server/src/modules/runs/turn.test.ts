import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { MARK, OTHER, account, bench } from './testing/router.ts'
import { newAccount, setup } from './testing/setup.ts'
import { cleanPage, turnOutcome, writtenIn, type Clean, type TurnOutcome } from './turn.ts'

const NEW_LEGAN = { version: '1.0.0' }

async function withTurns(begin: (turn: string) => Promise<string | null>, cleaner?: () => Promise<Clean | null>) {
  const s = await setup()
  const { accountId, headers } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  await s.poll(token, [], undefined, NEW_LEGAN)
  const ended: Array<[string, TurnOutcome]> = []
  const turns = s.runs.chatTurns({ begin: (_tx, _account, turn) => begin(turn), ended: async (_tx, _account, turn, outcome) => ended.push([turn, outcome]) > 0, ...(cleaner && { cleaner }) })
  const take = async () => (await s.poll(token, [], undefined, NEW_LEGAN)).flatMap(command => (command.type === 'run' ? [command.run] : []))
  return { s, accountId, headers, token, turns, take, ended }
}

test('a turn goes before work that waits longer, and a turn that is no longer wanted goes away without a word', async () => {
  let wanted: string | null = 'Answer this'
  const { s, accountId, token, turns, take, ended } = await withTurns(async () => wanted)
  const work = await s.start(accountId)
  assert.equal(await turns.queue(accountId, 'turn_1'), null)
  const given = await take()
  assert.deepEqual(given.map(run => [run.sessionId, run.prompt === 'Answer this']), [['turn_1', true], [work.sessionId, false]])
  assert.equal((await s.report(token, given[0]!.id, given[0]!.leaseToken, [{ seq: 1, type: 'done', text: 'Yes', files: [] }])).status, 200)
  wanted = null
  await turns.queue(accountId, 'turn_2')
  assert.deepEqual(await take(), [])
  assert.equal((await s.platform.db.query("select 1 from runs_runs where turn = 'turn_2'")).rowCount, 0)
  assert.deepEqual([ended, (await s.outbox()).length], [[['turn_1', { state: 'done', text: 'Yes' }]], 0])
})

test('a turn whose prompt cannot be written holds up no other work', async () => {
  const { s, accountId, turns, take } = await withTurns(async () => { throw new Error('no prompt') })
  await turns.queue(accountId, 'turn_1')
  const work = await s.start(accountId)
  assert.deepEqual((await take()).map(run => run.id), [work.id])
  assert.deepEqual((await s.platform.db.query("select state, prompt from runs_runs where turn = 'turn_1'")).rows, [{ state: 'queued', prompt: '' }])
})

test('a turn takes no files, is no session to go on with, and the database refuses to keep its words', async () => {
  const { s, accountId, token, turns, take, ended } = await withTurns(async () => 'Answer this')
  await turns.queue(accountId, 'turn_1')
  await turns.queue(accountId, 'turn_1')
  const [run, twice] = await take()
  assert.equal(twice, undefined, 'asking twice makes one run')
  assert.ok(run)
  const form = new FormData()
  for (const [name, value] of Object.entries({ leaseToken: run.leaseToken, path: 'a.txt' })) form.set(name, value)
  form.set('file', new Blob(['words']), 'a.txt')
  assert.equal((await s.app.request(`/api/runner/runs/${run.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form })).status, 409)
  await assert.rejects(s.platform.db.query("update runs_runs set state = 'done' where id = $1", [run.id]), /runs_runs_turn_text/)
  assert.equal((await s.report(token, run.id, run.leaseToken, [{ seq: 1, type: 'done', text: 'Yes', files: [], costUsd: 0.02 }])).status, 200)
  assert.deepEqual((await s.platform.db.query('select state, prompt, cost_usd from runs_runs')).rows, [{ state: 'done', prompt: '', cost_usd: 0.02 }])
  assert.equal((await s.platform.db.query('select 1 from runs_events')).rowCount, 0)
  assert.deepEqual(ended, [['turn_1', { state: 'done', text: 'Yes' }]])
  await assert.rejects(s.start(accountId, { sessionId: 'turn_1' }), { status: 404 })
  assert.deepEqual(await s.outbox(), [])
})

test('a turn that is asked for again after its run ended gets a new run, and one that still works does not', async () => {
  const { accountId, turns, take, ended } = await withTurns(async () => 'Answer this')
  await turns.queue(accountId, 'turn_1')
  await turns.stop(accountId, 'turn_1')
  assert.deepEqual(ended, [['turn_1', { state: 'stopped' }]])
  assert.deepEqual(await take(), [])
  await turns.queue(accountId, 'turn_1')
  const [again] = await take()
  assert.equal(again?.prompt, 'Answer this')
  await turns.queue(accountId, 'turn_1')
  assert.deepEqual(await take(), [])
})

for (const [how, end] of [
  ['is done', async ({ s, token }, run) => void (await s.report(token, run.id, run.leaseToken, [{ seq: 3, type: 'done', text: 'Yes', files: [] }]))],
  ['is stopped and its computer is gone', async ({ s, accountId, turns }) => {
    await turns.stop(accountId, 'turn_1')
    s.platform.clock.advance(10 * 60_000)
    await s.runs.sweep()
  }],
  ['loses its computer', async ({ s }) => {
    s.platform.clock.advance(10 * 60_000)
    await s.runs.sweep()
  }],
] as [string, (t: Awaited<ReturnType<typeof withTurns>>, run: { id: string; leaseToken: string }) => Promise<void>][]) {
  test(`its owner can follow a turn as it is written, and a request that waits comes back when the turn ${how}`, async () => {
    const t = await withTurns(async () => 'Answer this')
    const { s, accountId, headers, token, turns, take } = t
    const other = await testSignIn(s.app, s.platform)
    const follow = async (id: string, after: number, who = headers) => {
      const res = await s.app.request(`/api/runs/${id}/events?after=${after}&wait=1`, { headers: who })
      return { status: res.status, page: res.status === 200 ? ((await res.json()) as { events: { type: string }[]; live: boolean }) : null }
    }
    assert.equal(await turns.run(accountId, 'turn_1'), null)
    await turns.queue(accountId, 'turn_1')
    const id = await turns.run(accountId, 'turn_1')
    const [run] = await take()
    assert.ok(id && run)
    assert.deepEqual([run.id, await turns.run(accountId, 'turn_1'), await turns.run(other.accountId, 'turn_1')], [id, id, null])
    await s.report(token, id, run.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'textDelta', id: 'text-1', text: 'Yes' }])
    const written = await follow(id, 0)
    assert.deepEqual([written.page?.events.map(event => event.type), written.page?.live], [['started', 'textDelta'], true])
    assert.equal((await follow(id, 0, other.headers)).status, 404)
    assert.equal((await s.app.request(`/api/runs/${id}/stop`, { method: 'POST', headers })).status, 404, 'only its events can be reached')
    const waiting = follow(id, 2)
    await new Promise(resolve => setTimeout(resolve, 200))
    const began = performance.now()
    await end(t, run)
    assert.deepEqual((await waiting).page?.live, false)
    assert.ok(performance.now() - began < 5000, 'it does not wait until its own time is up')
    assert.equal(await turns.run(accountId, 'turn_1'), null)
    const after = await follow(id, 0)
    assert.deepEqual([after.page?.events, after.page?.live], [[], false])
  })
}

test('a turn that never arrived is lost, not handed out again, when its computer comes back with a Legan that is too old', async () => {
  const { s, accountId, token, turns, take, ended } = await withTurns(async () => 'Answer this')
  await turns.queue(accountId, 'turn_1')
  assert.equal((await take()).length, 1)
  s.platform.clock.advance(20_000)
  assert.deepEqual(await s.poll(token, [], undefined, { version: '0.2.35' }), [])
  assert.deepEqual(ended, [['turn_1', { state: 'lost' }]])
  assert.deepEqual((await s.platform.db.query('select state, prompt from runs_runs')).rows, [{ state: 'lost', prompt: '' }])
  assert.deepEqual(await take(), [])
})

test('an answer that ends with a question keeps all of its text, and the mark never shows', () => {
  for (const [text, state, said] of [
    ['I would cut:\n1. The history\n2. The proof\nLEGAN_ASKS: Is that fine?\n', 'asked', 'I would cut:\n1. The history\n2. The proof\n\nIs that fine?'],
    ['LEGAN_ASKS: Which lease?', 'asked', 'Which lease?'],
    ['Two leases.\n\n**LEGAN_ASKS:** Which one?', 'asked', 'Two leases.\n\nWhich one?'],
    ['Two leases.\n**LEGAN_ASKS: Which one?**', 'asked', 'Two leases.\n\n**Which one?**'],
    ['LEGAN_ASKS: Which one?\n\nThere are two.', 'done', 'Which one?\n\nThere are two.'],
    ['It says LEGAN_ASKS: at the top.\n\nThat is all.', 'done', 'It says at the top.\n\nThat is all.'],
    ['That is all.\nLEGAN_ASKS:', 'done', 'That is all.'],
    ['LEGAN_ASKS:', 'done', ''],
  ] as const) assert.deepEqual(turnOutcome({ state: 'done', stop_requested_at: null, result_text: text, question: null, error: null }), { state, text: said }, text)
})

for (const router of [true, false]) test(`with ${router ? 'the rule on' : 'ROUTER=off'} a turn uses only the person’s own computers, and never names somebody else’s`, async () => {
  const s = await bench({ router })
  const { accountId } = s.person
  const ended: TurnOutcome[] = []
  const turns = s.runs.chatTurns({ begin: async () => 'Answer this', ended: async (_tx, _account, _turn, outcome) => ended.push(outcome) > 0 })
  const theirs = await s.computer('Theirs', [account('claude', OTHER)], undefined, newAccount())
  await s.set({ source: `claude/mark/${OTHER}`, machine: theirs.machineId })
  for (const wait of [await turns.waits(accountId), await turns.queue(accountId, 'turn_1')]) {
    assert.ok(wait)
    assert.equal(wait.computer, null)
  }
  assert.equal((await s.platform.db.query('select 1 from runs_runs')).rowCount, 0)
  await s.set({})
  const mine = await s.computer('Mine', [account('claude', MARK)])
  assert.equal(await turns.queue(accountId, 'turn_1'), null)
  assert.deepEqual(await s.claim(theirs), [])
  const [run] = await s.claim(mine)
  assert.equal(run?.sessionId, 'turn_1')
  assert.deepEqual((await s.platform.db.query('select started_by, started_from from runs_runs')).rows, [{ started_by: accountId, started_from: null }])
  await s.finish(mine, run!.id, run!.leaseToken)
  assert.equal(await turns.queue(accountId, 'turn_2'), null)
  await s.platform.db.query("update runs_runs set started_by = $1 where turn = 'turn_2'", [newAccount()])
  assert.deepEqual([await s.claim(theirs), await s.claim(mine)], [[], []])
  assert.deepEqual(ended.map(({ state }) => state), ['done', 'failed'])
  assert.deepEqual((await s.platform.db.query("select state, prompt, error from runs_runs where turn = 'turn_2'")).rows, [{ state: 'failed', prompt: '', error: null }])
  assert.equal((await s.platform.db.query('select 1 from runs_events')).rowCount, 0)
})

test('a turn cleans a word split across pages without loading its prompt or older tool output', async t => {
  const { s, accountId, token, turns, take } = await withTurns(async () => 'Private prompt', async () => text => text.replaceAll('private-name', 'someone'))
  await turns.queue(accountId, 'turn_1')
  const [run] = await take()
  assert.ok(run)
  const result = await s.report(token, run.id, run.leaseToken, [
    { seq: 1, type: 'started' },
    { seq: 2, type: 'text', id: 'reply', text: 'Ask ' },
    { seq: 3, type: 'step', id: 'tool', tool: 'Read', detail: 'Earlier tool output' },
    { seq: 4, type: 'textDelta', id: 'reply', text: 'private-' },
    { seq: 5, type: 'textDelta', id: 'reply', text: 'name first.' },
  ])
  assert.equal(result.status, 200)
  const read: unknown[] = []
  const query = s.platform.db.query
  s.platform.db.query = async (sql, params) => {
    const answer = await query<never>(sql, params)
    read.push(...answer.rows)
    return answer
  }
  t.after(() => { s.platform.db.query = query })
  const page = await s.runs.events(accountId, run.id, 4)
  assert.deepEqual(page?.events.map(event => [event.seq, event.type, event['text']]), [[5, 'text', 'Ask someone first.']])
  assert.deepEqual([page?.lastSeq, page?.more, page?.live], [5, false, true])
  assert.doesNotMatch(JSON.stringify(read), /Private prompt|Earlier tool output/)
})

test('a page of a turn stays open until its answer begins, and closes once the turn is over', async () => {
  let clean: Clean | null = null
  const { s, accountId, token, turns, take } = await withTurns(async () => 'Answer this', async () => clean)
  await turns.queue(accountId, 'turn_1')
  const id = await turns.run(accountId, 'turn_1')
  assert.ok(id)
  const page = async () => {
    const read = await s.runs.events(accountId, id)
    return [read?.events.map(event => event.type), read?.live]
  }
  assert.deepEqual(await page(), [[], true])
  clean = text => text
  const [run] = await take()
  assert.ok(run)
  await s.report(token, run.id, run.leaseToken, [{ seq: 1, type: 'started' }])
  assert.deepEqual(await page(), [['started'], true])
  clean = null
  assert.deepEqual(await page(), [[], false])
})

test('what a page is searched for is exactly what is cleaned in it, also deep inside an event', () => {
  const at = '2026-12-16T10:00:00.000Z'
  const page = [
    { seq: 2, type: 'step', at, data: { id: 's1', title: 'read_work', input: { rows: [['Office rules:\ndoc-1', 7, null]] } } },
    { seq: 3, type: 'textDelta', at, data: { id: 't1', text: 'rules' } },
  ]
  const before = [{ seq: 1, type: 'textDelta', at, data: { id: 't1', text: 'Office ' } }]
  const cleaned: string[] = []
  cleanPage(page, before, text => {
    cleaned.push(text)
    return text
  })
  assert.equal(writtenIn(page, before), ['Office rules', 's1', 'read_work', 'Office rules:\ndoc-1'].join('\n'))
  assert.deepEqual(cleaned.toSorted(), ['Office rules', 's1', 'read_work', 'Office rules:\ndoc-1'].toSorted())
})
