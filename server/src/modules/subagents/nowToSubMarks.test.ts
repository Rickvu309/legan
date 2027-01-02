import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { addGiven, addMarks, addRead, clearMarks, LOOKS_INSIDE, marksOf, markUsedWeb, readsAlone, SAYS_INSIDE, setReach, whileTurnHeld, type Marks } from '../runs/testing/turns.ts'
import { oldChat, send } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { heard, nowScene, type NowScene } from './testing/nowToSub.ts'
import { beside, meetAtEvery, meetAtQuery } from './testing/sideBySide.ts'

const AGAIN = 'In euros'
type Act = (c: NowScene) => Promise<unknown>

const before = (s: Bench) => oldChat(s, 'ses-budget00', [['How much?', 'The budget is 700.']])
const readsOther: Act = async c => {
  const { text } = await send(c.s, c.main, 'read_chat', { chat: 'chat-budget00' }).told()
  assert.match(text, /700/)
}
const MARKS: Record<string, { options?: object; act: Act; holds: (marks: Marks) => boolean }> = {
  'read another chat': { options: { before }, act: readsOther, holds: ({ saw, read }) => saw && read.length > 0 },
  'used the web': { act: c => markUsedWeb(c.s.platform.db, c.main.id as RunId), holds: ({ used }) => used === true },
  'was given a document': { options: { document: 'PLAN', more: { sources: ['PLAN'] } }, act: async () => {}, holds: ({ given, kinds }) => given.includes('PLAN') && !!kinds['PLAN'] },
  'was given a document that is deleted now': {
    options: { document: 'PLAN', more: { sources: ['PLAN'] } },
    act: c => c.s.records.mutate(c.s.me, 'browser', [{ mutationId: 'gone', collection: 'documents', id: 'PLAN', op: 'delete' }]),
    holds: ({ given, kinds }) => !given.includes('PLAN') && !kinds['PLAN'],
  },
  'holds text from outside': {
    act: async c => {
      await setReach(c.s.platform.db, c.main.id, 'outside', false)
      await setReach(c.s.platform.db, c.spec.id, 'outside', false)
    },
    holds: ({ carried }) => carried.length === 1,
  },
}

async function afterMessage(act: Act, options: object, isInside: boolean) {
  const c = await nowScene(options)
  await clearMarks(c.s.platform.db, c.spec.id)
  await act(c)
  if (!isInside) await c.ends({})
  const { text, isError } = await c.says(AGAIN)
  assert.ok(!isError, text)
  const turns = await c.own()
  const turn = turns.at(-1)!.id
  assert.equal(turns.length, isInside ? 1 : 2)
  const marks = await marksOf(c.s.platform.db, turn)
  if (isInside) {
    assert.match(text, /has your message and reads it/)
    assert.equal((await c.gets(c.spec)).length, 1)
    await c.ends(heard({ read: await c.ids() }))
  } else {
    await c.opens(turn)
    await c.ends({}, await c.works(turn))
  }
  const reader = await c.s.main({ sessionId: 'ses-reader00', message: 'Look', requestId: 'reader' })
  if (marks.carried.length) await setReach(c.s.platform.db, reader.id, 'outside', false)
  const { text: read } = await send(c.s, reader, 'read_chat', { chat: c.s.runs.search.nameOf(c.sub.session) }).told()
  assert.match(read, /So\./)
  const { used, saw, read: turnsRead, given, carried } = await marksOf(c.s.platform.db, reader.id)
  return { marks, carried: marks.carried.map(run => run === c.main.id), reader: { used, saw, read: turnsRead.length - turns.length, given, carried } }
}

for (const [what, { options = {}, act, holds }] of Object.entries(MARKS)) test(`when the main chat ${what}, its message marks the running turn, and a chat that reads the result later, as a start does`, async () => {
  const [inside, started] = await Promise.all([afterMessage(act, options, true), afterMessage(act, options, false)])
  assert.ok(holds(inside.marks) && holds(started.marks), JSON.stringify([inside.marks, started.marks]))
  const plain = ({ marks: { used, saw, given, kinds }, carried, reader }: typeof inside) => ({ used, saw, given, kinds, carried, reader })
  assert.deepEqual(plain(inside), plain(started))
  assert.equal(inside.marks.read.length, started.marks.read.length)
})

test('the marks are there before the computer can get the message, and stay when it comes back unread', async () => {
  const c = await nowScene({ before })
  await readsOther(c)
  await c.says(AGAIN)
  assert.equal((await marksOf(c.s.platform.db, c.spec.id)).saw, true)
  const [id] = await c.ids()
  await c.gets(c.spec)
  await c.ends(heard({ unread: [id!] }))
  assert.deepEqual([(await marksOf(c.s.platform.db, c.spec.id)).saw, (await c.own()).at(-1)!.message], [true, AGAIN])
})

const reads = async (c: NowScene, by: RunSpec, chat: string, text: RegExp) => assert.match((await send(c.s, by, 'read_chat', { chat }).told()).text, text)
const bothRead = async () => {
  const runs: string[] = []
  const c = await nowScene({ before: async s => {
    runs.push((await oldChat(s, 'ses-prices00', [['And the price?', 'The price is 900.']])).id, (await before(s)).id)
  } })
  await reads(c, c.spec, 'chat-prices00', /900/)
  await reads(c, c.main, 'chat-budget00', /700/)
  await c.says(AGAIN)
  return { c, runs }
}

test('what a turn read itself stays when a message passes on what the main chat read, also for a later reader', async () => {
  const { c, runs } = await bothRead()
  const missing = async (run: string) => {
    const { saw, read } = await marksOf(c.s.platform.db, run)
    return [saw, runs.filter(one => !read.includes(one))]
  }
  assert.deepEqual([await c.states(), await missing(c.spec.id)], [['handed'], [true, []]])
  await c.gets(c.spec)
  await c.ends(heard({ read: await c.ids() }))
  assert.deepEqual(await missing(c.spec.id), [true, []])
  const reader = await c.s.main({ sessionId: 'ses-reader00', message: 'Look', requestId: 'reader' })
  await reads(c, reader, c.s.runs.search.nameOf(c.sub.session), /So\./)
  assert.deepEqual(await missing(reader.id), [true, []])
})

test('a turn that read a chat itself keeps its marks when the main chat that writes to it read none, and notes the turn that wrote', async () => {
  const c = await nowScene({ before })
  await reads(c, c.spec, 'chat-budget00', /700/)
  const { read } = await marksOf(c.s.platform.db, c.spec.id)
  await c.says(AGAIN)
  const after = await marksOf(c.s.platform.db, c.spec.id)
  assert.deepEqual([await c.states(), after.saw, after.read], [['handed'], true, [...new Set([...read, c.main.id])].toSorted()])
})

for (const [n, whose] of ['the turn read itself', 'the main chat read'].entries()) test(`the result is held back when a message that ${whose} is deleted in its chat app`, async () => {
  const { c, runs } = await bothRead()
  await c.gets(c.spec)
  await c.ends(heard({ read: await c.ids() }))
  const deleted = new Set<string>()
  c.s.runs.deletedMessages(async (_tx, _account, ids) => new Set(ids.filter(id => deleted.has(id))))
  const reader = await c.s.main({ sessionId: 'ses-reader00', message: 'Look', requestId: 'reader' })
  const chat = c.s.runs.search.nameOf(c.sub.session)
  await reads(c, reader, chat, /So\./)
  deleted.add(runs[n]!)
  assert.doesNotMatch((await send(c.s, reader, 'read_chat', { chat }).told()).text, /So\./)
})

test('every other mark of the turn itself stays beside those that a message brings', async () => {
  const c = await nowScene({ document: 'PLAN', more: { sources: ['PLAN'] } })
  await clearMarks(c.s.platform.db, c.spec.id)
  await addMarks(c.s.platform.db, c.spec.id, { given: 'OWN', quoted: 'run_own' })
  for (const run of [c.main.id, c.spec.id]) await setReach(c.s.platform.db, run, 'outside', false)
  await c.says(AGAIN)
  const { used, given, kinds, carried } = await marksOf(c.s.platform.db, c.spec.id)
  assert.deepEqual([await c.states(), used, given, Object.keys(kinds).toSorted(), carried], [['handed'], true, ['OWN', 'PLAN'], ['OWN', 'PLAN'], ['run_own', c.main.id]])
  assert.deepEqual(kinds['OWN'], ['documents'])
})

test('a chat that the turn reads in the moment of the handing over stays in its list', async () => {
  const c = await nowScene({ before })
  await readsOther(c)
  const { said } = await whileTurnHeld(c.s.platform.db, c.spec.id, async tx => {
    const waits = c.says(AGAIN)
    await sleep(300)
    await addRead(tx, c.spec.id, 'run_own')
    return { said: waits }
  })
  assert.match((await said).text, /has your message and reads it/)
  const { read } = await marksOf(c.s.platform.db, c.spec.id)
  assert.ok(read.includes('run_own') && read.length > 1, read.join())
})

const KINDS = { documents: { body: 'x' }, issues: { description: 'x', project: null } } as const
type Kind = keyof typeof KINDS
async function becomesOutside(kind: Kind, isRead: boolean, more: { clean?: true } = {}) {
  const put = (s: Bench, outside: boolean) => s.write(kind, 'NEW', { title: 'New', ...KINDS[kind], ...(outside && { outside: true }) })
  const c = await nowScene({ before: async s => {
    await put(s, false)
    await oldChat(s, 'ses-budget00', [['How much?', 'The budget is 700.']], { sources: ['NEW'] })
  } })
  if (isRead) await reads(c, c.spec, 'chat-budget00', /700/)
  else await addGiven(c.s.platform.db, c.spec.id, 'NEW', kind)
  return { c, mark: () => more.clean ? put(c.s, false) : put(c.s, true) }
}

for (const kind of ['documents', 'issues'] as const) for (const isFound of [false, true]) {
  const what = `${kind === 'documents' ? 'a document' : 'an issue'} that the running turn ${isFound ? 'got through read_chat' : 'was given'}`

  test(`${what} is marked as from someone else before the message: it waits, and its start has no web and mode outside`, async () => {
    const { c, mark } = await becomesOutside(kind, isFound)
    await mark()
    assert.match((await c.says(AGAIN)).text, /your message waits for it/)
    assert.deepEqual([await c.states(), await c.gets(c.spec)], [['waiting'], []])
    await c.ends({})
    const next = (await c.own()).at(-1)!
    assert.deepEqual([next.message, next.mode, next.web], [AGAIN, 'outside', false])
  })

  test(`${what} is marked as from someone else between the handing over and the giving out: the message goes back to the line and starts once`, async () => {
    const { c, mark } = await becomesOutside(kind, isFound)
    await c.says(AGAIN)
    assert.deepEqual(await c.states(), ['handed'])
    await mark()
    assert.deepEqual([await c.gets(c.spec), await c.states()], [[], ['waiting']])
    assert.deepEqual([await c.gets(c.spec), await c.states()], [[], ['waiting']])
    assert.match(await c.check(), /Your next message waits for it and starts by itself/)
    await c.ends(heard())
    const own = await c.own()
    assert.deepEqual([own.length, own.at(-1)!.message, own.at(-1)!.mode, own.at(-1)!.web, await c.states()], [2, AGAIN, 'outside', false, ['started']])
  })

  for (const isRead of [true, false]) test(`${what} is marked while the computer has not answered: the message is not said again, and ${isRead ? 'stays read' : 'starts once after the turn'}`, async () => {
    const { c, mark } = await becomesOutside(kind, isFound)
    await c.says(AGAIN)
    assert.equal((await c.gets(c.spec)).length, 1)
    await mark()
    c.s.platform.clock.advance(10_000)
    assert.deepEqual([await c.gets(c.spec), await c.states()], [[], ['handed']])
    await c.ends(isRead ? heard({ read: await c.ids() }) : {})
    const own = await c.own()
    assert.deepEqual([await c.states(), own.map(({ message, mode, web }) => [message, mode, web]).slice(1)], isRead ? [['read'], []] : [['started'], [[AGAIN, 'outside', false]]])
  })

  test(`${what} and that is not marked lets the message in`, async () => {
    const { c, mark } = await becomesOutside(kind, isFound, { clean: true })
    await mark()
    await c.says(AGAIN)
    assert.deepEqual([(await c.gets(c.spec)).length, await c.states()], [1, ['handed']])
  })
}

test('a turn in mode outside with the web that read another chat itself takes no message, as a start would have no web', async () => {
  const c = await nowScene({ before })
  await reads(c, c.spec, 'chat-budget00', /700/)
  await setReach(c.s.platform.db, c.spec.id, 'outside', true)
  await c.says(AGAIN)
  assert.deepEqual(await c.states(), ['waiting'])
})

const outside: Act = c => setReach(c.s.platform.db, c.main.id, 'outside', false)
const WAIT: Record<string, { act: Act; inside: boolean }> = {
  'text from outside never enters a turn in mode work with the web': { act: outside, inside: false },
  'text from outside never enters a turn in mode work without the web': { act: async c => { await outside(c); await setReach(c.s.platform.db, c.spec.id, 'work', false) }, inside: false },
  'text from outside never enters a turn in mode outside with the web': { act: async c => { await outside(c); await setReach(c.s.platform.db, c.spec.id, 'outside', true) }, inside: false },
  'text from outside enters a turn in mode outside without the web': { act: async c => { await outside(c); await setReach(c.s.platform.db, c.spec.id, 'outside', false) }, inside: true },
  'text of a chat that read others never enters a turn in mode outside with the web': { act: async c => { await readsOther(c); await setReach(c.s.platform.db, c.spec.id, 'outside', true) }, inside: false },
  'text of a chat that read others enters a turn in mode outside that works without the web': { act: async c => { await readsOther(c); await setReach(c.s.platform.db, c.spec.id, 'outside', true); await readsAlone(c.s.platform.db, c.spec.id) }, inside: true },
  'text of a chat that read no other enters a turn in mode outside with the web': { act: c => setReach(c.s.platform.db, c.spec.id, 'outside', true), inside: true },
}

for (const [what, { act, inside }] of Object.entries(WAIT)) test(what, async () => {
  const c = await nowScene({ before })
  await act(c)
  const had = await marksOf(c.s.platform.db, c.spec.id)
  await c.says(AGAIN)
  const said = await c.gets(c.spec)
  assert.deepEqual([await c.states(), said.length], [[inside ? 'handed' : 'waiting'], Number(inside)])
  if (!inside) assert.deepEqual(await marksOf(c.s.platform.db, c.spec.id), had)
})

test('text from outside stands between marks for the agent, in the running turn and when the turn is tried again', async () => {
  const c = await nowScene()
  for (const run of [c.main.id, c.spec.id]) await setReach(c.s.platform.db, run, 'outside', false)
  await c.says(AGAIN)
  const [said] = await c.gets(c.spec)
  assert.match(said!, /<<<TEXT_FROM_OUTSIDE id="(\w+)">>>\nIn euros\n<<<END_TEXT_FROM_OUTSIDE id="\1">>>$/)
  const [id] = await c.ids()
  c.alive.delete(c.spec.id)
  await c.reports(c.spec, { type: 'message', id, state: 'read' }, { type: 'failed', reason: 'agent_error', error: 'x', ...heard({ read: [id!] }) })
  const res = await c.s.app.request(`/api/runs/${c.spec.id}/rerun`, { method: 'POST', headers: c.s.person.headers, body: JSON.stringify({ requestId: 'again' }) })
  assert.ok(res.ok, await res.text())
  assert.match((await c.own()).at(-1)!.prompt, /Agent: <<<TEXT_FROM_OUTSIDE id="(\w+)">>>\nIn euros\n<<<END/)
})

test('only text from outside stands between marks, also in a turn that holds such text of another chat', async () => {
  const c = await nowScene()
  await addMarks(c.s.platform.db, c.spec.id, { given: 'OWN', quoted: 'run_own' })
  await setReach(c.s.platform.db, c.spec.id, 'outside', false)
  await c.says(AGAIN)
  const [said] = await c.gets(c.spec)
  assert.match(said!, /\n\nIn euros$/)
  assert.doesNotMatch(said!, /TEXT_FROM_OUTSIDE/)
})

test('a mark that is saved at any moment of giving a message of an agent out is seen, or comes after the message', async t => {
  const all = await meetAtEvery(async nth => {
    const { c } = await becomesOutside('documents', false)
    const other = await beside(c.s)
    await c.says(AGAIN)
    const { answer, isMet, wasFirst } = await meetAtQuery(c.s, [LOOKS_INSIDE, SAYS_INSIDE], nth, () => c.gets(c.spec), () => other.records.mutate(c.s.me, 'browser', [{ mutationId: 'mark', collection: 'documents', id: 'NEW', op: 'patch', data: { outside: true } }]))
    await Promise.all([c.s.platform.close(), other.platform.close()])
    return { isMet, wasFirst, said: answer.length }
  })
  t.diagnostic(`${all.length} moments, ${all.filter(({ wasFirst }) => wasFirst).length} with the mark first`)
  assert.ok(all.length > 5 && all.some(({ wasFirst }) => wasFirst) && all.some(({ wasFirst }) => !wasFirst), JSON.stringify(all))
  assert.deepEqual(all.filter(({ wasFirst, said }) => said !== (wasFirst ? 0 : 1)), [])
})
