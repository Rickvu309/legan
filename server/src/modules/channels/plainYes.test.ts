import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { markRun } from '../runs/testing/chosen.ts'
import { account } from './testing/support.ts'
import type { RunSpec } from '../machines/index.ts'
import { talking } from './testing/talking.ts'

const SHOP = 'doc-shop1'
const OFFICE = 'doc-office1'
const CUT_OFFICE = `Should I cut Rule 2 from Office rules (${OFFICE})?`
const YES = 'Yes, change it.'
const MOVED = /^Noted as new work, not in ISS-1: the yes answers your last question\. What you proposed goes with it\./
const KEPT = /^Noted in ISS-1: the yes answers your last question\. What you proposed goes with it\./
const REFUSED = /^REFUSED: The person’s short answer/

type Said = { open?: readonly string[]; text?: string; question: string }

async function withShopWork(t: TestContext) {
  const c = await talking(t)
  let writes = 0
  const put = async (collection: string, id: string, data: object, op: 'put' | 'patch' = 'put') => {
    const [result] = await c.records.mutate<string>(c.accountId, 'browser', [{ mutationId: `w-${++writes}`, op, collection, id, data: { ...data } }])
    assert.equal(result?.status, 'applied')
  }
  const document = (id: string, title: string, text: string) => put('documents', id, { title, issue: null, owner: null, body: [{ id: 'b1', type: 'p', text }] })
  await document(SHOP, 'Shop rules', 'Count the cups.')
  await document(OFFICE, 'Office rules', 'Water the plants.')
  const ask = async ({ open = [], text = 'Two rules say the same.', question }: Said) => {
    await c.write('Look at my rules and ask me')
    const turn = await c.turn()
    for (const id of open) assert.doesNotMatch(await turn.use('read_work', { id }), /^REFUSED/)
    await turn.done(`${text}\nLEGAN_ASKS: ${question}`)
    await c.settle()
    c.platform.clock.advance(1000)
  }
  const answer = async (words = YES, item: string | null = 'ISS-1', times = 1) => {
    await c.write(words)
    const turn = await c.turn()
    const told: string[] = []
    for (let i = 0; i < times; i++) told.push(await turn.use(item ? 'continue_work' : 'start_work', { ...(item && { item }), messages: turn.ids.slice(-1) }))
    await turn.done()
    await c.settle()
    c.platform.clock.advance(1000)
    return told
  }
  const placed = async (runs?: RunSpec[]) => Promise.all((runs ?? await c.work()).map(async run => {
    const view = await c.s.runs.get(c.accountId, run.id)
    return [view?.issueId, view?.sources.toSorted()]
  }))
  const end = async (runs: RunSpec[], text = 'Done.') => {
    for (const run of runs) await c.computer.finish(run, text)
    await c.settle()
    c.platform.clock.advance(1000)
  }
  await ask({ open: [SHOP], question: `Should I cut Rule 2 from Shop rules (${SHOP})?` })
  assert.match((await answer(YES, null))[0] ?? '', /^Noted, and what you proposed goes with it\./)
  const first = await c.work()
  assert.deepEqual(await placed(first), [['ISS-1', [SHOP]]])
  return { ...c, put, document, ask, answer, placed, end, first }
}

async function finished(t: TestContext) {
  const c = await withShopWork(t)
  await c.end(c.first)
  return c
}

for (const [language, question, yes] of [
  ['English', CUT_OFFICE, YES],
  ['Vietnamese', `Tôi bỏ Điều 2 trong Office rules (${OFFICE}) nhé?`, 'Có, sửa đi nhé'],
] as const) test(`a plain yes in ${language} to a question about another document is new work with only that document`, async t => {
  const c = await finished(t)
  await c.ask({ open: [OFFICE], question })
  assert.match((await c.answer(yes))[0] ?? '', MOVED)
  const [run, ...others] = await c.work()
  assert.ok(run)
  assert.deepEqual([others.length, await c.placed([run])], [0, [['ISS-2', [OFFICE]]]])
  assert.match(run.prompt, /Water the plants/)
  assert.doesNotMatch(run.prompt, /Count the cups/)
})

for (const [what, asked, before] of [
  ['an item above the question does not choose the place', { open: [OFFICE], text: 'ISS-1 is done. Two rules say the same.', question: CUT_OFFICE }],
  ['every opened document must belong to the item', { open: [SHOP, OFFICE], question: 'Should I cut Rule 2 from Office rules?' }],
  ['every document that the question names must belong to the item', { question: `Should I cut Rule 2 from ${SHOP} and ${OFFICE}?` }],
  ['more opened documents than can go along choose no item', { open: [SHOP, OFFICE, 'doc-more1', 'doc-more2'], text: 'ISS-1 is done.', question: 'Should I cut Rule 2?' }],
  ['a document that went into an item does not belong to it', { open: [OFFICE], question: CUT_OFFICE }, { copiedFor: ['ISS-1'] }],
  ['a question about no known work', { text: 'All is quiet.', question: 'Should I write to An?' }],
  ['an item that the question does not name', { question: 'Should I send ISS-2 and ISS-3?' }],
  ['an item that the text does not name', { text: 'ISS-2 is late.', question: 'Should I send it?' }],
] satisfies [string, Said, object?][]) test(`a plain yes is new work: ${what}`, async t => {
  const c = await finished(t)
  for (const n of [1, 2]) await c.document(`doc-more${n}`, `More rules ${n}`, 'We open at eight.')
  for (const n of [2, 3]) await c.put('issues', `ISS-${n}`, { title: `Letter ${n}`, status: 'todo', project: null })
  if (before) await c.put('documents', OFFICE, before, 'patch')
  await c.ask(asked)
  assert.match((await c.answer())[0] ?? '', MOVED)
  assert.deepEqual((await c.placed()).map(([issue]) => issue), ['ISS-4'])
})

for (const [what, asked, before] of [
  ['the question is about a document that was agreed to in it', { open: [SHOP], question: `Should I cut Rule 3 from Shop rules (${SHOP})?` }],
  ['the question names it', { open: [OFFICE], question: `Should I add this to Office rules (${OFFICE}) in ISS-1?` }],
  ['the question is about a document of its own', { open: [OFFICE], question: CUT_OFFICE }, { issue: 'ISS-1' }],
  ['only it is named, and no document is', { text: 'ISS-1 is late.', question: 'Should I send it?' }],
] satisfies [string, Said, object?][]) test(`a plain yes goes on in the item when ${what}`, async t => {
  const c = await finished(t)
  if (before) await c.put('documents', OFFICE, before, 'patch')
  await c.ask(asked)
  assert.match((await c.answer())[0] ?? '', KEPT)
  assert.deepEqual((await c.placed()).map(([issue]) => issue), ['ISS-1'])
})

test('a plain yes is new work: an opened document that is too long to go along still counts', async t => {
  const c = await finished(t)
  await c.document('doc-long1', 'Long rules', 'x'.repeat(160_000))
  await c.ask({ open: [SHOP, 'doc-long1'], question: 'Should I cut the second rule?' })
  assert.match((await c.answer())[0] ?? '', MOVED)
  assert.deepEqual(await c.placed(), [['ISS-2', [SHOP]]])
})

test('a plain yes goes on in an item that waits for the person when the question is about no known work', async t => {
  const c = await withShopWork(t)
  const [run] = c.first
  assert.ok(run)
  assert.equal((await c.computer.events(run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'question', text: 'All of it?' }])).status, 200)
  await c.settle()
  c.platform.clock.advance(1000)
  await c.ask({ text: 'It waits for you.', question: 'Should I go on?' })
  assert.match((await c.answer())[0] ?? '', KEPT)
  assert.deepEqual((await c.placed()).map(([issue]) => issue), ['ISS-1'])
})

for (const [question, open] of [['Should I write a new page like the one in ISS-1?', []], [`Should I cut Rule 3 from Shop rules (${SHOP})?`, [SHOP]]] as const) test(`new work stays new work, whatever the question names: ${question}`, async t => {
  const c = await finished(t)
  await c.ask({ open, question })
  assert.match((await c.answer(YES, null))[0] ?? '', /^Noted, and what you proposed goes with it\./)
  const [run] = await c.work()
  assert.ok(run)
  assert.ok(run.prompt.includes('What Legan proposed just before'))
  assert.deepEqual((await c.placed([run])).map(([issue]) => issue), ['ISS-2'])
})

for (const [what, change] of [
  ['is about a document that is closed now', async c => {
    await c.put('issues', 'SHUT-1', { title: 'Salary', importedPrivate: true, project: null })
    await c.put('documents', OFFICE, { issue: 'SHUT-1' }, 'patch')
  }],
  ['was made from reading that is off now', async c => assert.equal((await c.app.request('/api/bot/notices', { method: 'PATCH', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ mayRead: false }) })).status, 200)],
] satisfies [string, (c: Awaited<ReturnType<typeof finished>>) => Promise<unknown>][]) test(`a question that ${what} chooses no place, and a plain yes to it alone starts nothing in an item`, async t => {
  const c = await finished(t)
  await c.ask({ open: [OFFICE], question: `Should I add Office rules (${OFFICE}) to ISS-1?` })
  await change(c)
  assert.match((await c.answer())[0] ?? '', REFUSED)
  assert.deepEqual(await c.placed(), [])
})

for (const words of ['Yes, in ISS-1', 'Yes, and Shop rules too', 'Yes, but only Rule 2', 'Yes?']) test(`the person’s own words count when they say more than yes: ${words}`, async t => {
  const c = await finished(t)
  await c.ask({ open: [OFFICE], question: CUT_OFFICE })
  assert.match((await c.answer(words))[0] ?? '', /^Noted, and what you proposed goes with it\./)
  assert.deepEqual((await c.placed()).map(([issue]) => issue), ['ISS-1'])
})

test('a plain yes after an item’s own question starts nothing', async t => {
  const c = await withShopWork(t)
  const [run] = c.first
  assert.ok(run)
  assert.equal((await c.computer.events(run, [{ seq: 1, type: 'started' }])).status, 200)
  await c.ask({ open: [OFFICE], question: CUT_OFFICE })
  assert.equal((await c.computer.events(run, [{ seq: 2, type: 'question', text: 'All of it?' }])).status, 200)
  await c.settle()
  c.platform.clock.advance(1000)
  assert.match((await c.answer())[0] ?? '', REFUSED)
  assert.deepEqual(await c.placed(), [])
})

test('of a plain yes and another request in one turn only the yes is tied to the question', async t => {
  const c = await finished(t)
  await c.ask({ open: [OFFICE], question: CUT_OFFICE })
  for (const text of [YES, 'Count the plates too']) await c.write(text)
  const turn = await c.turn()
  const [yes, more] = turn.ids.slice(-2)
  assert.match(await turn.use('continue_work', { item: 'ISS-1', messages: [more] }), /^Noted, and/)
  assert.match(await turn.use('continue_work', { item: 'ISS-1', messages: [yes] }), MOVED)
  await turn.done()
  await c.settle()
  assert.deepEqual((await c.placed()).map(([issue]) => issue).toSorted(), ['ISS-1', 'ISS-2'])
})

test('a step that holds a plain yes and another request goes where it was put', async t => {
  const c = await finished(t)
  await c.ask({ open: [OFFICE], question: CUT_OFFICE })
  for (const text of [YES, 'Count the plates too']) await c.write(text)
  const turn = await c.turn()
  assert.match(await turn.use('continue_work', { item: 'ISS-1', messages: turn.ids.slice(-2) }), /^Noted, and/)
  await turn.done()
  await c.settle()
  assert.deepEqual((await c.placed()).map(([issue]) => issue), ['ISS-1'])
})

test('the same call made twice gives one piece of work, compared with the place that was kept', async t => {
  const c = await finished(t)
  await c.ask({ open: [OFFICE], question: CUT_OFFICE })
  const [first = '', second] = await c.answer(YES, 'ISS-1', 2)
  assert.match(first, MOVED)
  assert.match(second ?? '', /^Noted already\. If your answer ends with a question, nothing starts\./)
  assert.deepEqual(await c.placed(), [['ISS-2', [OFFICE]]])
})

async function sessions(t: TestContext, owner: string, question: boolean) {
  const c = await withShopWork(t)
  const [first] = c.first
  assert.ok(first)
  const mine = owner === 'owner' || owner === 'implicit owner'
  const other = account()
  const ask = async (run: RunSpec) => {
    await c.computer.ask(run, 'All of it?')
    await c.settle()
    c.platform.clock.advance(1000)
  }
  if (question && (mine || owner === 'colleague alone')) await ask(first)
  else await c.end(c.first)
  if (owner === 'implicit owner') await markRun(c.platform.db, first.id, { startedBy: null })
  if (owner === 'colleague alone') await markRun(c.platform.db, first.id, { startedBy: other })
  if (mine) await c.runs.linkDocument(c.accountId, first.sessionId, SHOP)
  let latest = first
  if (owner !== 'colleague alone') {
    await c.runs.start(c.accountId, { startedBy: c.accountId, sessionId: mine ? 'other' : first.sessionId, issueId: 'ISS-1', message: 'Check the dates' })
    const [run] = await c.work()
    assert.ok(run)
    latest = run
    if (question && !mine) await ask(run)
    else await c.end([run])
    await markRun(c.platform.db, run.id, { startedBy: other })
  }
  await c.runs.linkDocument(c.accountId, latest.sessionId, OFFICE)
  return { ...c, mine, latest }
}

for (const owner of ['owner', 'implicit owner', 'shared session', 'colleague alone']) {
  test(`a plain yes stays on the issue with an open question (${owner})`, async t => {
    const c = await sessions(t, owner, true)
    if (owner === 'colleague alone') {
      assert.equal((await c.runs.latestForIssue(c.accountId, 'ISS-1', { startedBy: c.accountId }))?.runId, c.latest.id)
      assert.equal(await c.runs.latestForIssue(c.accountId, 'ISS-1', { startedBy: c.accountId, ownOnly: true }), null)
    }
    if (c.mine) assert.equal((await c.runs.latestForIssue(c.accountId, 'ISS-1', { startedBy: account() }))?.runId, c.latest.id)
    await c.ask({ text: 'It waits for you.', question: 'Should I go on?' })
    await c.write(YES)
    const turn = await c.turn()
    assert.match(await turn.use('continue_work', { item: 'ISS-1', messages: turn.ids.slice(-1) }), KEPT)
    await turn.done()
    const said = await c.settle()
    if (c.mine) assert.deepEqual((await c.placed()).map(([issue]) => issue), ['ISS-1'])
    else {
      assert.match(said.join(' '), /only the person who started this work can answer/)
      assert.deepEqual(await c.work(), [])
      assert.equal((await c.items()).length, 1)
    }
  })

  test(`the sender's session supplies the issue's documents and other documents still count for conflicts (${owner})`, async t => {
    const c = await sessions(t, owner, false)
    if (!c.mine) {
      await c.write('Edit Shop rules')
      const edit = await c.turn()
      assert.match(await edit.use('continue_work', { item: 'ISS-1', messages: edit.ids, change: SHOP }), /That item has another document/)
      await edit.done()
      await c.settle()
    }
    await c.write(c.mine ? 'Read Shop rules and tell me the date' : 'Read Office rules and tell me the date')
    const turn = await c.turn()
    const args = { item: 'ISS-1', messages: turn.ids }
    assert.match(await turn.use('continue_work', { ...args, change: 'none' }), c.mine ? /goes along, if/ : /goes along to read, if/)
    await turn.done()
    await c.settle()
    await c.end(await c.work())
  })
}

for (const read of [false, true]) test(`${read ? 'a colleague’s web result that the proposal used calls for the full request' : 'a short yes goes on from the sender’s question'}`, async t => {
  const c = await withShopWork(t)
  const [first] = c.first
  assert.ok(first)
  await c.computer.ask(first, 'Which day?')
  await c.settle()
  c.platform.clock.advance(1000)
  await c.runs.start(c.accountId, { startedBy: c.accountId, sessionId: 'dates', issueId: 'ISS-1', message: 'Check the dates' })
  const [later] = await c.work()
  assert.ok(later)
  await markRun(c.platform.db, later.id, { startedBy: account() })
  assert.equal((await c.computer.events(later, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'The shop opens on Monday.', files: [], usedWeb: true }])).status, 200)
  await c.settle()
  c.platform.clock.advance(1000)
  await c.write('Suggest a day and ask me')
  const proposal = await c.turn()
  assert.doesNotMatch(proposal.run.prompt, /The shop opens on Monday/)
  if (read) assert.match(await proposal.use('read_work', { id: 'ISS-1' }), /The shop opens on Monday/)
  await proposal.done('LEGAN_ASKS: Shall I use Monday?')
  await c.settle()
  c.platform.clock.advance(2000)
  assert.match((await c.answer())[0] ?? '', read ? REFUSED : KEPT)
  if (read) {
    assert.deepEqual(await c.work(), [])
    assert.match((await c.answer('Set the opening day to Monday in ISS-1.'))[0] ?? '', /^Noted/)
  }
  assert.deepEqual((await c.work()).map(run => run.sessionId), [first.sessionId])
})

test('a yes to what Legan proposed does not start the request that was cancelled before it', async t => {
  const c = await finished(t)
  assert.match((await c.answer('Take out Rule 3 as well'))[0] ?? '', /^Noted/)
  const cancelled = await c.s.runs.newestOn(c.accountId, 'ISS-1')
  assert.equal(cancelled?.state, 'queued')
  assert.equal((await c.s.runs.stop(c.accountId, cancelled.id))?.state, 'stopped')
  await c.settle()
  await c.ask({ open: [SHOP], text: 'I would count the pages.', question: 'Should I do that in ISS-1?' })
  assert.match((await c.answer('Go ahead'))[0] ?? '', KEPT)
  const [run, ...others] = await c.work()
  assert.ok(run)
  assert.deepEqual([others.length, await c.placed([run])], [0, [['ISS-1', [SHOP]]]])
  assert.match(run.prompt, /The person cancelled this earlier request[^\n]*:\n> Take out Rule 3 as well\nLeave it undone, unless the new request names it\.\n\nThe new request:\nGo ahead\n\n[^]*I would count the pages\./)
  assert.doesNotMatch(run.prompt, /do it now/)
})

test('going on after a cancelled yes does what Legan proposed, with no order to leave it', async t => {
  const c = await finished(t)
  await c.ask({ open: [SHOP], text: 'I would count the pages.', question: 'Should I do that in ISS-1?' })
  assert.match((await c.answer('Go ahead'))[0] ?? '', KEPT)
  const cancelled = await c.s.runs.newestOn(c.accountId, 'ISS-1')
  assert.equal(cancelled?.state, 'queued')
  assert.equal((await c.s.runs.stop(c.accountId, cancelled.id))?.state, 'stopped')
  await c.settle()
  await c.answer('Continue')
  const [run, ...others] = await c.work()
  assert.ok(run)
  assert.equal(others.length, 0)
  assert.match(run.prompt, /> Go ahead\nIf the new request only tells you to go on[^\n]*do it now\.[^\n]*\n\nThe new request:\nContinue\n\n[^]*do what they agreed to[^]*I would count the pages\./)
  assert.doesNotMatch(run.prompt, /\nLeave it undone/)
})
