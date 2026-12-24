import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { an, buttonsOn, history, settleAll, texts as sentTexts } from './testing/chatting.ts'
import { postUpdate, signIn } from './testing/support.ts'
import { talking } from './testing/talking.ts'

const ENDED = 'This work has already ended, so nothing has changed.'
const SHARED = 'Other messages of yours are in this work too, so I didn’t stop it. Send /stop to stop everything.'
const EARLY = 'Not ready yet. Wait a moment, then press again.'
const INSTEAD = 'Tell me what you meant instead.'
const THERE = 'Your message is still there; delete it if it doesn’t belong.'

async function picking(t: TestContext) {
  const c = await talking(t)
  let pressId = 5000
  const pick = async (texts: string[], { item, together = false, answer = 'I’ll do it.' }: { item?: string; together?: boolean; answer?: string } = {}) => {
    for (const text of texts) await c.write(text)
    const turn = await c.turn()
    for (const messages of together ? [turn.ids] : turn.ids.map(id => [id])) assert.match(await turn.use(item ? 'continue_work' : 'start_work', { ...(item && { item }), messages }), /^Noted\./)
    c.telegramCalls.length = 0
    assert.equal(await turn.done(answer), 200)
    await c.platform.outbox.drain()
    const call = c.telegramCalls.find(one => buttonsOn(one).length > 0)
    const { rows } = await c.platform.db.query<{ id: string }>('select max(telegram_message_id) as id from channels_outbound')
    const entry = (await history(c.s, c.headers)).findLast(one => one.content['undo'])
    c.platform.clock.advance(1000)
    return { method: call?.method, buttons: buttonsOn(call), data: buttonsOn(call)[0]?.callback_data ?? '', on: Number(rows[0]?.id), entry: entry?.id ?? '', content: entry?.content }
  }
  type Picked = Awaited<ReturnType<typeof pick>>
  const press = async ({ data, on }: Pick<Picked, 'data' | 'on'>) => {
    const id = ++pressId
    await postUpdate(c.s, { update_id: id, callback_query: { id: `press-${id}`, from: { id: an.id, is_bot: false }, message: { message_id: on, chat: { id: an.id, type: 'private' }, date: 0 }, data } })
    return c.telegramCalls.find(call => call.method === 'answerCallbackQuery' && call.body['callback_query_id'] === `press-${id}`)?.body['text']
  }
  const onPage = async (entry: string, headers = c.headers) => {
    const res = await c.app.request(`/api/bot/entries/${entry}/undo`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: '{}' })
    return { status: res.status, body: (await res.json()) as { said?: string } }
  }
  const said = async () => (await history(c.s, c.headers)).flatMap(entry => (entry.text?.includes(INSTEAD) ? [entry.text] : []))
  const comments = async (item: string) => (await c.records.list<string>(c.accountId, 'activity')).flatMap(({ data }) => (data?.['issue'] === item && data['kind'] === 'comment' && data['who'] !== 'legan' ? [data['text']] : []))
  const open = async () => {
    await pick(['Write a memo'])
    await settleAll(c.s)
    const [run] = await c.work()
    assert.ok(run)
    return run
  }
  return { ...c, pick, press, onPage, said, comments, open }
}

test('“Not this” is on an answer that started work by itself, also a formatted one, and stops that work once', async t => {
  const c = await picking(t)
  const picked = await c.pick(['Write a memo'], { answer: '**On it.**\n\n- first the facts\n- then the memo' })
  assert.equal(picked.method, 'sendRichMessage')
  assert.deepEqual([picked.buttons.map(button => button.text), picked.content?.['undo']], [['Not this'], true])
  await settleAll(c.s)
  const [run] = await c.work()
  assert.ok(run)
  c.telegramCalls.length = 0
  assert.deepEqual((await Promise.all([c.press(picked), c.press(picked)])).toSorted(), ['All right.', ENDED])
  await settleAll(c.s)
  assert.equal((await c.runs.get(c.accountId, run.id))?.state, 'stopping')
  assert.deepEqual(await c.said(), [`Stopping: ISS-1 Write a memo. ${INSTEAD}`])
  assert.deepEqual(c.telegramCalls.filter(call => call.method.startsWith('editMessage')).map(call => [call.method, call.body['reply_markup']]), [['editMessageReplyMarkup', undefined]])
  assert.deepEqual((await c.items()).map(item => item.id), ['ISS-1'], 'the item stays')
})

test('an answer that started nothing, or that the person agreed to with “Do it”, has no “Not this”', async t => {
  const c = await picking(t)
  await c.write('What is VAT?')
  await (await c.turn()).done('A tax.')
  await c.settle()
  await c.mailed()
  await c.held('Write a memo')
  await c.write('yes', { date: Math.floor(c.platform.clock.now().getTime() / 1000) + 2 })
  await settleAll(c.s)
  assert.equal((await c.work()).length, 1)
  assert.ok((await history(c.s, c.headers)).every(entry => entry.content['undo'] === undefined))
})

test('work that no computer has yet, or that is not even picked up, never starts', async t => {
  const c = await picking(t)
  const early = await c.pick(['Write a memo'])
  assert.equal(await c.press(early), 'All right.')
  await settleAll(c.s)
  assert.deepEqual([await c.items(), await c.work()], [[], []])
  const queued = await c.pick(['Write a letter', 'Draw a plan'])
  await settleAll(c.s)
  assert.equal(await c.press(queued), 'All right.')
  await settleAll(c.s)
  assert.deepEqual(await c.work(), [])
  assert.deepEqual(await c.said(), [`Stopped: “Write a memo”. ${INSTEAD}`, `Stopped: ISS-1 Write a letter.\nStopped: ISS-2 Draw a plan.\n\n${INSTEAD}`])
})

test('several messages of one step are stopped together', async t => {
  const c = await picking(t)
  const picked = await c.pick(['Write a memo', 'One page'], { together: true })
  assert.equal(await c.press(picked), 'All right.')
  await settleAll(c.s)
  assert.deepEqual([await c.items(), await c.said()], [[], [`Stopped: “Write a memo”. ${INSTEAD}`]])
})

test('a message that waits on other work is taken off it again, and that work goes on', async t => {
  const c = await picking(t)
  const run = await c.open()
  const picked = await c.pick(['Make it blue'], { item: 'ISS-1' })
  await settleAll(c.s)
  assert.deepEqual(await c.comments('ISS-1'), ['Make it blue'])
  assert.equal(await c.press(picked), 'All right.')
  assert.deepEqual(await c.comments('ISS-1'), [])
  assert.deepEqual(await c.said(), [`Stopped: ISS-1 Write a memo. I took your message off it again. ${INSTEAD}`])
  assert.equal((await history(c.s, c.headers)).find(entry => entry.text === 'Make it blue')?.itemId, null)
  assert.equal((await c.runs.get(c.accountId, run.id))?.state, 'running')
  const [same] = await c.work()
  assert.equal(same?.id, run.id)
  await c.computer.finish(same, 'Done.')
  await c.settle()
  assert.deepEqual(await c.work(), [], 'nothing follows the message')
})

test('a message that somebody answered on the item stays there, and Legan says so', async t => {
  const c = await picking(t)
  await c.open()
  const picked = await c.pick(['Make it blue'], { item: 'ISS-1' })
  await settleAll(c.s)
  const comment = (await c.records.list<string>(c.accountId, 'activity')).find(({ data }) => data?.['text'] === 'Make it blue')
  await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'reply', collection: 'activity', id: comment?.id ?? '', op: 'patch', data: { replies: [{ id: 'r1', who: 'an', time: 'now', text: 'Why?' }] } }])
  assert.equal(await c.press(picked), 'All right.')
  assert.deepEqual([await c.comments('ISS-1'), await c.said()], [['Make it blue'], [`Stopped: ISS-1 Write a memo. ${THERE} ${INSTEAD}`]])
})

test('a message that a run has already read stays on the item, and Legan says so', async t => {
  const c = await picking(t)
  await c.computer.finish(await c.open(), 'Done.')
  await c.settle()
  const picked = await c.pick(['Make it blue'], { item: 'ISS-1' })
  await settleAll(c.s)
  const [run] = await c.work()
  assert.ok(run)
  assert.equal(await c.press(picked), 'All right.')
  assert.equal((await c.runs.get(c.accountId, run.id))?.state, 'stopping')
  assert.deepEqual([await c.comments('ISS-1'), await c.said()], [['Make it blue'], [`Stopping: ISS-1 Write a memo. ${THERE} ${INSTEAD}`]])
})

test('a run that other messages started too goes on, and the button stays', async t => {
  const c = await picking(t)
  await c.open()
  const one = await c.pick(['Make it blue'], { item: 'ISS-1' })
  await settleAll(c.s)
  await c.pick(['Add a logo'], { item: 'ISS-1' })
  await settleAll(c.s)
  const [first] = await c.work()
  assert.ok(first)
  await c.computer.finish(first, 'Done.')
  await c.settle()
  const [both] = await c.work()
  assert.match(both?.prompt ?? '', /Make it blue\n\nAdd a logo/)
  for (let i = 0; i < 2; i++) assert.equal(await c.press(one), SHARED)
  assert.ok(both)
  assert.equal((await c.runs.get(c.accountId, both.id))?.state, 'running')
  await c.computer.finish(both, 'Done.')
  assert.equal(await c.press(one), ENDED)
  assert.deepEqual(await c.said(), [])
})

test('when one work has ended and the other is shared, nothing changes and the button stays', async t => {
  const c = await picking(t)
  await c.open()
  for (const text of ['Make it blue', 'Write a letter']) await c.write(text)
  const turn = await c.turn()
  const [blue, letter] = turn.ids
  await turn.use('continue_work', { item: 'ISS-1', messages: [blue] })
  await turn.use('start_work', { messages: [letter] })
  await turn.done('I’ll do both.')
  await settleAll(c.s)
  const entry = (await history(c.s, c.headers)).findLast(one => one.content['undo'])?.id ?? ''
  c.platform.clock.advance(1000)
  await c.pick(['Add a logo'], { item: 'ISS-1' })
  await settleAll(c.s)
  for (const run of await c.work()) await c.computer.finish(run, 'Done.')
  await c.settle()
  const [both, ...more] = await c.work()
  assert.match(both?.prompt ?? '', /Make it blue\n\nAdd a logo/)
  assert.deepEqual(more, [])
  for (let i = 0; i < 2; i++) assert.deepEqual(await c.onPage(entry), { status: 200, body: { said: SHARED } })
  assert.equal((await history(c.s, c.headers)).find(one => one.id === entry)?.content['undo'], true)
  assert.deepEqual(await c.said(), [])
})

test('Legan never says “Stopped” for work that finished, also when both happen at once', async t => {
  const c = await picking(t)
  for (let i = 0; i < 6; i++) {
    const picked = await c.pick([`Write memo ${i}`])
    await settleAll(c.s)
    const [run] = await c.work()
    assert.ok(run)
    const before = (await c.said()).length
    const press = () => c.press(picked)
    const finish = () => c.computer.finish(run, 'Done.')
    const [answer] = i % 2 ? (await Promise.all([finish(), press()])).toReversed() : await Promise.all([press(), finish()])
    const said = (await c.said()).slice(before)
    assert.equal((await c.runs.get(c.accountId, run.id))?.state, 'done')
    assert.ok(said.every(text => text.startsWith('Stopping: ')), said.join())
    assert.deepEqual([answer, said.length], answer === ENDED ? [ENDED, 0] : ['All right.', 1])
    await c.settle()
  }
  const late = await c.pick(['Write the last memo'])
  await settleAll(c.s)
  const [run] = await c.work()
  assert.ok(run)
  await c.computer.finish(run, 'Done.')
  assert.equal(await c.press(late), ENDED)
})

test('“Not this” and /stop find work that was tried again', async t => {
  const c = await picking(t)
  for (const [n, how] of (['press', '/stop'] as const).entries()) {
    const picked = await c.pick([`Write memo ${n}`])
    await settleAll(c.s)
    const [first] = await c.work()
    assert.ok(first)
    let last = first
    for (const [round, error] of ['Disk full', 'Disk full again'].entries()) {
      await c.computer.fail(last, error)
      await settleAll(c.s)
      const { id } = await c.runs.rerun(c.accountId, last.id, { requestId: `again-${n}-${round}` })
      const next = (await c.work()).find(run => run.id === id)
      assert.ok(next)
      last = next
    }
    c.telegramCalls.length = 0
    if (how === 'press') assert.equal(await c.press(picked), 'All right.')
    else await c.write('/stop')
    await settleAll(c.s)
    assert.equal((await c.runs.get(c.accountId, last.id))?.state, 'stopping', how)
    if (how === 'press') assert.deepEqual(await c.said(), [`Stopping: ISS-1 Write memo 0. ${INSTEAD}`])
    else assert.ok(sentTexts(c.s).includes('Stopped:\n• ISS-2 Write memo 1'))
    await c.computer.finish(last, 'Done.')
    await settleAll(c.s)
    if (how === 'press') assert.equal(await c.press(picked), ENDED)
    else assert.equal((await c.onPage(picked.entry)).body.said, ENDED)
  }
})

test('“Not this” and /stop end work that waits for an answer, and an answered question is over', async t => {
  const c = await picking(t)
  const asks = async (text: string) => {
    const picked = await c.pick([text])
    await settleAll(c.s)
    const [run] = await c.work()
    assert.ok(run)
    await c.computer.ask(run, 'Which year?')
    await settleAll(c.s)
    assert.equal((await c.runs.get(c.accountId, run.id))?.state, 'waiting_input')
    return { picked, run }
  }
  const one = await asks('Write a memo')
  assert.equal(await c.press(one.picked), 'All right.')
  assert.equal((await c.runs.get(c.accountId, one.run.id))?.state, 'stopped')
  assert.deepEqual(await c.said(), [`Stopped: ISS-1 Write a memo. ${INSTEAD}`])
  const inbox = (await c.records.list(c.accountId, 'inbox')).map(({ data }) => data?.['outcome'])
  assert.deepEqual(inbox, ['stopped'])
  assert.equal(await c.press(one.picked), ENDED)

  const two = await asks('Write a letter')
  c.telegramCalls.length = 0
  await c.write('/stop')
  await settleAll(c.s)
  assert.ok(sentTexts(c.s).includes('Stopped:\n• ISS-2 Write a letter'))
  assert.equal((await c.runs.get(c.accountId, two.run.id))?.state, 'stopped')
  assert.deepEqual(await c.work(), [])

  const three = await asks('Draw a plan')
  const next = await c.runs.answer(c.accountId, three.run.id, { text: '2026', requestId: 'app-answer' })
  const [answered] = await c.work()
  assert.equal(answered?.id, next.id)
  await c.computer.finish(answered, 'Done.')
  assert.equal(await c.press(three.picked), ENDED)
  assert.equal((await c.runs.get(c.accountId, three.run.id))?.state, 'waiting_input')
})

test('while the server is starting the work the button asks for a moment and then works', async t => {
  const c = await picking(t)
  const picked = await c.pick(['Write a memo'])
  assert.ok(await c.handle.claimNextInbound())
  assert.equal(await c.press(picked), EARLY)
  c.platform.clock.advance(61_000)
  await settleAll(c.s)
  assert.equal(await c.press(picked), 'All right.')
  assert.deepEqual(await c.work(), [])
})

test('the page does the same, for its own account only, and after /stop nothing is left to stop', async t => {
  const c = await picking(t)
  const picked = await c.pick(['Write a memo'])
  await settleAll(c.s)
  const other = await signIn(c.s, 'binh@khachhang.vn')
  assert.equal((await c.onPage(picked.entry, other.headers)).status, 404)
  assert.equal((await c.onPage('ent_missing')).status, 404)
  assert.equal((await c.app.request(`/api/bot/entries/${picked.entry}/undo`, { method: 'POST' })).status, 401)
  assert.equal((await c.work()).length, 1)
  assert.deepEqual(await c.onPage(picked.entry), { status: 200, body: { said: 'All right.' } })
  assert.deepEqual(await c.onPage(picked.entry), { status: 200, body: { said: ENDED } })
  assert.equal(await c.press(picked), ENDED)
  await settleAll(c.s)

  const next = await c.pick(['Write a letter'])
  await c.write('/stop')
  await settleAll(c.s)
  assert.equal(await c.press(next), ENDED)
  assert.equal((await c.said()).length, 1)
})
