import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { startModules, type ModuleHandle } from '../../platform/index.ts'
import { countAccount, eraseAccount, testPlatform } from '../../platform/testing/index.ts'
import type { RunSpec } from '../machines/index.ts'
import type { RunView } from '../runs/index.ts'
import { an, buttonsOn, history, settleAll, texts as sentTexts } from './testing/chatting.ts'
import { inThisOrder } from './testing/holding.ts'
import { MODULES, postUpdate, sendEmail, signIn } from './testing/support.ts'
import { talking } from './testing/talking.ts'

const ENDED = 'This work has already ended, so nothing has changed.'
const SHARED = 'Other messages of yours are in this work too, so I didn’t stop it. Send /stop to stop everything.'
const EARLY = 'Not ready yet. Wait a moment, then press again.'
const CLOSED = 'This question is closed already, so nothing has changed.'
const INSTEAD = 'Send it again the way you meant it.'
const NOT_AGAIN = /^Your message is saved on ISS-1 \(Write a memo\)\. You stopped this work, so Legan didn’t start it again\. To go on, send your message again\./
const GONE = 'You deleted the message this work came from, so I can’t find the work. Send /stop to stop everything.'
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
  const asks = async (text: string) => {
    const picked = await pick([text])
    await settleAll(c.s)
    const [run] = await c.work()
    assert.ok(run)
    await c.computer.ask(run, 'Which year?')
    await settleAll(c.s)
    const item = (await c.runs.get(c.accountId, run.id))?.issueId ?? ''
    return { picked, run, item }
  }
  const stateOf = async (id: string | undefined) => (await c.runs.get(c.accountId, id as RunSpec['id']))?.state
  const ends = async (by: 'press' | '/stop', picked: Picked) => {
    c.telegramCalls.length = 0
    if (by === 'press') assert.equal(await press(picked), 'All right.')
    else await c.write('/stop')
    await settleAll(c.s)
  }
  let mails = 0
  const byMail = async (item: string, text: string) => {
    const to = await c.handle.replyAddress(c.accountId, item)
    assert.equal((await sendEmail(c.s, Buffer.from(`Content-Type: text/plain; charset=utf-8\r\nFrom: An <an@khachhang.vn>\r\nTo: ${to}\r\nSubject: Re: memo\r\nMessage-ID: <answer-${item}-${++mails}@khachhang.vn>\r\nAuthentication-Results: mx.cloudflare.net; dmarc=pass header.from=khachhang.vn\r\n\r\n${text}\r\n`), { to })).status, 202)
    c.platform.clock.advance(3000)
  }
  return { ...c, pick, press, onPage, said, comments, open, asks, stateOf, ends, byMail }
}

type Picking = Awaited<ReturnType<typeof picking>>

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
      const { id } = await c.runs.rerun(c.accountId, last.id, { startedBy: c.accountId, requestId: `again-${n}-${round}` })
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
  const next = await c.runs.answer(c.accountId, three.run.id, { startedBy: c.accountId, text: '2026', requestId: 'app-answer' })
  const [answered] = await c.work()
  assert.equal(answered?.id, next.id)
  await c.computer.finish(answered, 'Done.')
  assert.equal(await c.press(three.picked), ENDED)
  assert.equal((await c.runs.get(c.accountId, three.run.id))?.state, 'waiting_input')
})

for (const how of ['in the app', 'in the chat', 'by mail'] as const) test(`“Not this” and /stop end the work that goes on from a question answered ${how}`, async t => {
  const c = await picking(t)
  for (const [n, by] of (['press', '/stop'] as const).entries()) {
    const title = `Write memo ${n}`
    const { picked, run, item } = await c.asks(title)
    if (how === 'in the app') await c.runs.answer(c.accountId, run.id, { startedBy: c.accountId, text: '2026', requestId: `app-${n}` })
    else if (how === 'in the chat') await c.pick(['2026'], { item })
    else await c.byMail(item, '2026')
    await settleAll(c.s)
    const [next] = await c.work()
    assert.ok(next)
    assert.notEqual(next.id, run.id)
    assert.match(next.prompt, /2026/)
    await c.ends(by, picked)
    assert.equal(await c.stateOf(next.id), 'stopping')
    if (by === 'press') assert.deepEqual(await c.said(), [`Stopping: ${item} ${title}. ${INSTEAD}`])
    else assert.equal(sentTexts(c.s).filter(text => text.includes(`• ${item} ${title}`)).length, 1)
    await c.computer.finish(next, 'Done.')
    await settleAll(c.s)
    assert.equal(await c.press(picked), ENDED)
  }
})

for (const [what, goesOn, state] of [
  ['is queued', async () => undefined, 'stopped'],
  ['asks a second time', async (c: Picking) => {
    const [run] = await c.work()
    assert.ok(run)
    await c.computer.ask(run, 'And which month?')
    return undefined
  }, 'stopped'],
  ['was tried again', async (c: Picking, n: number) => {
    const [run] = await c.work()
    assert.ok(run)
    await c.computer.fail(run, 'Disk full')
    await settleAll(c.s)
    await c.runs.rerun(c.accountId, run.id, { startedBy: c.accountId, requestId: `again-${n}` })
    return (await c.work())[0]
  }, 'stopping'],
] as const) test(`“Not this” and /stop end answered work that ${what}`, async t => {
  const c = await picking(t)
  for (const [n, by] of (['press', '/stop'] as const).entries()) {
    const { picked, run, item } = await c.asks(`Write memo ${n}`)
    await c.runs.answer(c.accountId, run.id, { startedBy: c.accountId, text: '2026', requestId: `app-${n}` })
    const running = await goesOn(c, n)
    await settleAll(c.s)
    await c.ends(by, picked)
    const last = await c.runs.latestForIssue(c.accountId, item)
    assert.notEqual(last?.runId, run.id)
    assert.equal(last?.state, state)
    if (running) await c.computer.finish(running, 'Done.')
    await settleAll(c.s)
    assert.deepEqual(await c.work(), [])
  }
})

test('an answer that stands below or between a quoted mail reaches the work, with a Vietnamese and an English header', async t => {
  const c = await picking(t)
  const headers = ['Vào Th 3, 15 thg 12, 2026 vào lúc 13:40 Legan <task@in.legan.app> đã viết:', 'On Tue, Dec 15, 2026 at 1:40 PM Legan <task@in.legan.app> wrote:']
  for (const [n, header] of headers.entries()) {
    const { run, item } = await c.asks(`Write memo ${n}`)
    await c.byMail(item, `Hello Legan,\r\n\r\n${header}\r\n> Which year?\r\n2026, and only the Hanoi office\r\n> For whom?\r\nFor the board`)
    await settleAll(c.s)
    const [next] = await c.work()
    assert.ok(next)
    assert.notEqual(next.id, run.id)
    for (const words of ['Hello Legan,', '2026, and only the Hanoi office', 'For the board']) assert.ok(next.prompt.includes(words), words)
    await c.computer.finish(next, 'Done.')
    await settleAll(c.s)
  }
})

test('an answer that was written before the press starts nothing when Legan passes it on after the press', async t => {
  const c = await picking(t)
  const { picked, run } = await c.asks('Write a memo')
  await c.write('2026')
  const turn = await c.turn()
  assert.equal(await c.press(picked), 'All right.')
  assert.match(await turn.use('continue_work', { item: 'ISS-1', messages: turn.ids }), /^Noted/)
  assert.equal(await turn.done('I’ll go on.'), 200)
  c.telegramCalls.length = 0
  await settleAll(c.s)
  assert.deepEqual([await c.stateOf(run.id), await c.work()], ['stopped', []])
  assert.ok(sentTexts(c.s).some(text => NOT_AGAIN.test(text)), sentTexts(c.s).join())
})

for (const by of ['press', '/stop'] as const) {
  const stop = async (c: Picking, picked: Awaited<ReturnType<Picking['pick']>>) => {
    await (by === 'press' ? c.press(picked) : c.write('/stop'))
    await c.platform.outbox.drain()
  }
  const stopped = (by === 'press' ? [`Stopped: ISS-1 Write a memo. ${INSTEAD}`] : ['Stopped:\n• ISS-1 Write a memo'])
  const saidBy = async (c: Picking) => (await history(c.s, c.headers)).flatMap(entry => (entry.author === 'legan' && entry.text?.startsWith('Stopped') ? [entry.text] : []))

  test(`an answer in the app and ${by} at the same moment: only one of them takes place`, async t => {
    for (const first of ['the answer', by]) {
      const c = await picking(t)
      const { picked, run } = await c.asks('Write a memo')
      const jobs = [() => c.runs.answer(c.accountId, run.id as RunView['id'], { startedBy: c.accountId, text: '2026', requestId: 'app' }).then(({ id }) => id, (error: { code: string }) => error.code), () => stop(c, picked)]
      const [one, two] = await inThisOrder(c.platform, tx => c.runs.stopTogether(tx, c.accountId, [run.id as RunView['id']], () => false), first === by ? jobs.toReversed() : jobs)
      const answered = first === by ? two : one
      if (first === by) assert.equal(answered, 'not_waiting')
      else assert.equal(await c.stateOf(answered as string), 'stopped')
      assert.deepEqual([await c.work(), await saidBy(c)], [[], stopped])
    }
  })

  test(`an answer that came before ${by} and is read after it starts nothing, and Legan says so`, async t => {
    const c = await picking(t)
    const { picked, run, item } = await c.asks('Write a memo')
    await c.byMail(item, '2026')
    c.platform.clock.advance(1000)
    await stop(c, picked)
    await settleAll(c.s)
    assert.deepEqual([await c.stateOf(run.id), await c.work(), await saidBy(c)], ['stopped', [], stopped])
    assert.match(c.platform.mail.sent.at(-1)?.text ?? '', NOT_AGAIN)
    c.platform.clock.advance(1000)
    await c.byMail(item, '2026')
    await settleAll(c.s)
    assert.equal((await c.work()).length, 1, 'an answer sent after it starts the work')
  })

  test(`what Legan says about an answer that came before ${by} names no issue that is private by then`, async t => {
    const c = await picking(t)
    const { picked, run, item } = await c.asks('Write a memo')
    await c.byMail(item, '2026')
    await stop(c, picked)
    await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'private', collection: 'issues', id: item, op: 'patch', data: { title: 'Salary of HR', importedPrivate: true } }])
    const before = c.platform.mail.sent.length
    await settleAll(c.s)
    assert.deepEqual([await c.stateOf(run.id), await c.work()], ['stopped', []])
    const said = c.platform.mail.sent.slice(before).map(mail => mail.text)
    assert.equal(said.length, 1)
    assert.match(said[0] ?? '', /^Your message is saved, and Legan has not started on it\. Its issue is private\./)
    assert.doesNotMatch(said[0] ?? '', /ISS-1|Salary|memo/)
  })

  for (const first of ['the answer', by]) test(`an answer by mail and ${by} at the same moment: ${first} is first, nothing starts and Legan says so`, async t => {
    const c = await picking(t)
    const { picked, run, item } = await c.asks('Write a memo')
    await c.byMail(item, '2026')
    const jobs = [() => settleAll(c.s), () => stop(c, picked)]
    await inThisOrder(c.platform, tx => c.runs.stopTogether(tx, c.accountId, [run.id as RunView['id']], () => false), first === by ? jobs.toReversed() : jobs)
    await settleAll(c.s)
    assert.deepEqual([(await c.runs.latestForIssue(c.accountId, item))?.state, await c.work(), await saidBy(c)], ['stopped', [], stopped])
    assert.equal(NOT_AGAIN.test(c.platform.mail.sent.at(-1)?.text ?? ''), first === by)
  })
}

test('an answer that came before its issue was deleted starts nothing once the issue is back, and the same answer sent again goes on', async t => {
  const c = await picking(t)
  const { run, item } = await c.asks('Write a memo')
  const change = async (mutationId: string, mutation: object) => {
    const [result] = await c.records.mutate(c.accountId, 'browser', [{ mutationId, collection: 'issues', id: item, ...mutation } as never])
    assert.equal(result?.status, 'applied')
  }
  await c.byMail(item, '2026')
  await change('private', { op: 'patch', data: { importedPrivate: true } })
  const issue = await c.records.get(c.accountId, 'issues', item)
  assert.ok(issue?.data)
  await change('deleted', { op: 'delete' })
  await c.platform.outbox.drain()
  const ended = await c.runs.get(c.accountId, run.id)
  assert.deepEqual([ended?.state, ended?.reason, await c.comments(item)], ['stopped', 'issue_gone', []])
  await change('back', { op: 'put', data: issue.data })
  await change('shared', { op: 'patch', data: { importedPrivate: false } })
  await settleAll(c.s)
  assert.deepEqual([await c.comments(item), await c.stateOf(run.id), await c.work()], [['2026'], 'stopped', []])
  c.platform.clock.advance(1000)
  await c.byMail(item, '2026')
  await settleAll(c.s)
  assert.equal((await c.work()).length, 1)
})

for (const isPrivate of [false, true]) test(`messages that waited for work which then asked and was stopped start nothing, and Legan says so once${isPrivate ? ', without naming a private issue' : ''}`, async t => {
  const c = await picking(t)
  const picked = await c.pick(['Write a memo'])
  await settleAll(c.s)
  const [run] = await c.work()
  assert.ok(run)
  await c.byMail('ISS-1', 'For the board')
  await c.byMail('ISS-1', 'In English')
  await settleAll(c.s)
  const before = c.platform.mail.sent.length
  await c.computer.ask(run, 'Which year?')
  assert.equal(await c.press(picked), 'All right.')
  if (isPrivate) await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'private', collection: 'issues', id: 'ISS-1', op: 'patch', data: { title: 'Salary of HR', importedPrivate: true } }])
  await settleAll(c.s)
  assert.deepEqual([await c.stateOf(run.id), await c.work()], ['stopped', []])
  const told = c.platform.mail.sent.slice(before).map(mail => mail.text.split('\n\n')[0])
  assert.deepEqual(told, [isPrivate
    ? 'Your message is saved, and Legan has not started on it. Its issue is private. Share the issue with Legan first, then send your message again to go on.'
    : 'Your last 2 messages are saved on ISS-1 (Write a memo). You stopped this work, so Legan didn’t start it again. To go on, send them again.'])
  await settleAll(c.s)
  assert.deepEqual([c.platform.mail.sent.length, await c.work()], [before + 1, []])
})

test('a tool that the person started on the item while a question was open goes on after “Not this” and /stop', async t => {
  const c = await picking(t)
  for (const by of ['press', '/stop'] as const) {
    const { picked, run, item } = await c.asks('Write a memo')
    const sessionId = (await c.runs.get(c.accountId, run.id))?.sessionId
    const started = await c.app.request('/api/runs', { method: 'POST', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ requestId: `tool-${item}`, sessionId, issueId: item, agent: 'claude', message: 'For the board', tool: { id: 'board-deck' } }) })
    assert.equal(started.status, 200, await started.clone().text())
    const [deck] = await c.work()
    assert.ok(deck)
    if (by === 'press') assert.equal(await c.press(picked), ENDED)
    else await c.write('/stop')
    await settleAll(c.s)
    assert.equal(await c.stateOf(deck.id), 'running', by)
    assert.deepEqual(await c.said(), [])
    await c.computer.finish(deck, 'Done.')
    await settleAll(c.s)
  }
})

test('/stop ends the question on one item and the work on another', async t => {
  const c = await picking(t)
  const one = await c.asks('Write a memo')
  await c.pick(['Draw a plan'])
  await settleAll(c.s)
  const [plan] = await c.work()
  assert.ok(plan)
  await c.write('/stop')
  await settleAll(c.s)
  assert.deepEqual([await c.stateOf(one.run.id), await c.stateOf(plan.id)], ['stopped', 'stopping'])
})

test('a forward gets its question when “Not this” takes away the words it came with', async t => {
  const c = await picking(t)
  await c.write('Their words', { forward_origin: { type: 'hidden_user' } })
  await c.write('Summarise this')
  await c.settle()
  const picked = await c.pick([], { together: true })
  const asks = () => sentTexts(c.s).filter(text => /What should Legan do with it\?/.test(text)).length
  assert.equal(asks(), 0)
  assert.equal(await c.press(picked), 'All right.')
  await settleAll(c.s)
  assert.equal(asks(), 1)
  assert.deepEqual(await c.work(), [])
})

test('“Not this” leaves a request that was typed later on the same item alone, and one that shares the run', async t => {
  const c = await picking(t)
  const one = await c.pick(['Write a memo'])
  await settleAll(c.s)
  const [first] = await c.work()
  assert.ok(first)
  await c.computer.finish(first, 'Done.')
  await c.settle()
  await c.pick(['Make it blue'], { item: 'ISS-1' })
  await settleAll(c.s)
  const [later] = await c.work()
  assert.ok(later)
  assert.equal(await c.press(one), ENDED)
  assert.equal(await c.stateOf(later.id), 'running')
  await c.computer.finish(later, 'Done.')
  await c.settle()

  const two = await c.pick(['Write a letter'])
  await settleAll(c.s)
  const [letter] = await c.work()
  assert.ok(letter)
  await c.pick(['Add a logo'], { item: 'ISS-2' })
  await settleAll(c.s)
  const [same] = await c.work()
  assert.equal(same?.id, letter.id)
  await c.computer.ask(same, 'Which year?')
  await settleAll(c.s)
  await c.pick(['2026'], { item: 'ISS-2' })
  await settleAll(c.s)
  const [both] = await c.work()
  assert.match(both?.prompt ?? '', /Add a logo\n\n2026/)
  assert.equal(await c.press(two), SHARED)
  assert.equal(await c.stateOf(both?.id), 'running')
})

test('“Not this” and /stop on a second try stop the third', async t => {
  const c = await picking(t)
  for (const [n, by] of (['press', '/stop'] as const).entries()) {
    const picked = await c.pick([`Write memo ${n}`])
    await settleAll(c.s)
    const tries = await c.work()
    for (const round of [1, 2]) {
      const last = tries.at(-1)
      assert.ok(last)
      await c.computer.fail(last, 'Disk full')
      await settleAll(c.s)
      await c.runs.rerun(c.accountId, last.id, { startedBy: c.accountId, requestId: `again-${n}-${round}` })
      tries.push(...(await c.work()))
    }
    const [first, second, third] = tries.map(run => run.id)
    assert.ok(first && second && third)
    for (const table of ['channels_inbound', 'channels_runs']) await c.platform.db.query(`update ${table} set run_id = $2 where run_id = $1`, [first, second])
    await c.ends(by, picked)
    assert.equal(await c.stateOf(third), 'stopping')
    await c.computer.finish(tries.at(-1) ?? assert.fail(), 'Done.')
    await settleAll(c.s)
  }
})

for (const what of ['a second try', 'an answer'] as const) test(`“Not this” at the moment ${what} is queued stops that too`, async t => {
  const c = await picking(t)
  const { picked, run } = await c.asks('Write a memo')
  let from = run.id
  if (what === 'a second try') {
    await c.runs.answer(c.accountId, run.id, { startedBy: c.accountId, text: '2026', requestId: 'app' })
    const [next] = await c.work()
    assert.ok(next)
    await c.computer.fail(next, 'Disk full')
    await settleAll(c.s)
    from = next.id
  }
  const [queued, answer] = await inThisOrder(c.platform, tx => c.runs.stopTogether(tx, c.accountId, [from], () => false), [
    () => (what === 'an answer' ? c.runs.answer(c.accountId, from, { startedBy: c.accountId, text: '2026', requestId: 'late' }) : c.runs.rerun(c.accountId, from, { startedBy: c.accountId, requestId: 'late' })),
    () => c.press(picked),
  ])
  assert.equal(answer, 'All right.')
  assert.equal(await c.stateOf((queued as { id: string }).id), 'stopped')
})

test('“Not this” or an answer and the deletion of a message at the same moment both take place', async t => {
  const c = await picking(t)
  await c.open()
  const entryOf = async (find: (entry: Awaited<ReturnType<typeof history>>[number]) => boolean) => (await history(c.s, c.headers)).findLast(find)?.id ?? ''
  const remove = async (path: string) => (await c.app.request(`/api/bot/${path}`, { method: 'DELETE', headers: c.headers })).status
  const picked = await c.pick(['Make it blue'], { item: 'ISS-1' })
  await settleAll(c.s)
  const message = await entryOf(entry => entry.text === 'Make it blue')
  assert.deepEqual(await inThisOrder(c.platform, tx => tx.query("select 1 from channels_inbound where waits_for = 'ISS-1' for update"), [
    () => c.press(picked),
    () => remove(`entries/${message}`),
  ]), ['All right.', 200])
  assert.deepEqual(await c.comments('ISS-1'), [])

  c.telegramCalls.length = 0
  await c.records.markOutside(c.accountId, 'server:channels', { mutationId: 'channels:mark', id: 'ISS-1' })
  await c.asked('Write a letter')
  await settleAll(c.s)
  const question = await entryOf(entry => entry.kind === 'question')
  const data = c.telegramCalls.flatMap(buttonsOn).find(button => button.text === 'Do it')?.callback_data ?? ''
  const { rows } = await c.platform.db.query<{ id: string }>('select max(telegram_message_id) as id from channels_outbound')
  const { rows: asked } = await c.platform.db.query<{ key: string }>("select regexp_replace(key, '(:[0-9]+)+$', '') as key from channels_sends where key like 'turn:%:steps%'")
  assert.equal(asked.length, 1)
  const [removed, answered] = await inThisOrder(c.platform, tx => c.conversation.place(tx, c.accountId, asked.map(row => row.key), null), [
    () => remove(`entries/${question}`),
    () => c.press({ data, on: Number(rows[0]?.id) }),
  ])
  assert.deepEqual([removed, answered], [200, CLOSED])
  assert.equal((await c.items()).length, 1)

  const last = await c.pick(['Draw a plan'])
  assert.deepEqual((await Promise.all([c.press(last), remove('entries')]))[1], 204)
  assert.deepEqual(await history(c.s, c.headers), [])
})

test('“Not this” and the deletion of the account at the same moment both take place', async t => {
  const c = await picking(t)
  const picked = await c.pick(['Write a memo'])
  await settleAll(c.s)
  const [run] = await c.work()
  assert.ok(run)
  const own = await testPlatform({ database: c.platform.database, start: c.platform.clock.now() })
  t.after(() => own.close())
  const handles: ModuleHandle[] = startModules(MODULES, own).map(({ erase: { stop: _stop, close: _close, ...rules } = {}, ...handle }) => ({ ...handle, erase: rules }))
  const [found, answer] = await inThisOrder(c.platform, tx => c.runs.holdRunning(tx, c.accountId, run.id), [
    () => eraseAccount({ db: own.db, log: own.log, files: c.platform.files }, handles, c.accountId, { settleMs: 0, stopMs: 0 }).then(() => 'erased'),
    () => c.onPage(picked.entry).then(({ status }) => status),
  ])
  assert.deepEqual([found, answer], ['erased', 404])
  assert.deepEqual((await countAccount(own, handles, c.accountId)).rows, {})
})

test('what “Not this” says goes with a message of an earlier answer that it names', async t => {
  const c = await picking(t)
  await c.write('Plan the garden')
  const first = await c.turn()
  assert.equal(await first.done('LEGAN_ASKS: For whom?'), 200)
  await c.settle()
  await c.write('For Chi')
  const second = await c.turn()
  assert.ok(second.ids.includes(first.ids[0] ?? ''))
  assert.match(await second.use('start_work', { messages: second.ids }), /^Noted/)
  assert.equal(await second.done('I’ll do it.'), 200)
  await settleAll(c.s)
  const entry = (await history(c.s, c.headers)).findLast(one => one.content['undo'])
  assert.equal((await c.onPage(entry?.id ?? '')).body.said, 'All right.')
  assert.match((await c.said()).join(), /Plan the garden/)
  assert.ok((await c.app.request(`/api/bot/entries/${first.ids[0]}`, { method: 'DELETE', headers: c.headers })).ok)
  assert.equal((await history(c.s, c.headers)).some(one => one.text?.includes('Plan the garden')), false)
})

test('when the only message of a step was deleted, “Not this” says so and doesn’t call the work ended', async t => {
  const c = await picking(t)
  await c.write('Plan the garden')
  const first = await c.turn()
  assert.equal(await first.done('LEGAN_ASKS: Now?'), 200)
  await c.settle()
  await c.write('Now, please')
  const second = await c.turn()
  assert.match(await second.use('start_work', { messages: first.ids }), /^Noted/)
  assert.equal(await second.done('I’ll do it.'), 200)
  await settleAll(c.s)
  const [run] = await c.work()
  assert.ok(run)
  const entry = (await history(c.s, c.headers)).findLast(one => one.content['undo'])?.id ?? ''
  assert.ok((await c.app.request(`/api/bot/entries/${first.ids[0]}`, { method: 'DELETE', headers: c.headers })).ok)
  for (let i = 0; i < 2; i++) assert.equal((await c.onPage(entry)).body.said, GONE)
  assert.equal(await c.stateOf(run.id), 'running')
  c.telegramCalls.length = 0
  await c.write('/stop')
  await settleAll(c.s)
  assert.equal(await c.stateOf(run.id), 'stopping', 'what the sentence promises')
})

test('“Not this” names no issue that is private by the time it is pressed', async t => {
  const c = await picking(t)
  const picked = await c.pick(['Write a memo'])
  await settleAll(c.s)
  await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'secret', collection: 'issues', id: 'ISS-1', op: 'patch', data: { title: 'Salary of HR', importedPrivate: true } }])
  c.telegramCalls.length = 0
  assert.equal(await c.press(picked), 'All right.')
  await settleAll(c.s)
  assert.deepEqual(await c.said(), [`Stopped: work on one of your issues. ${INSTEAD}`])
})

test('“Not this” names a deleted issue only if Legan could read it', async t => {
  for (const [importedPrivate, named] of [[true, 'work on one of your issues'], [false, 'ISS-1']] as const) {
    const c = await picking(t)
    await c.open()
    const picked = await c.pick(['Make it blue'], { item: 'ISS-1' })
    await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'marked', collection: 'issues', id: 'ISS-1', op: 'patch', data: { importedPrivate } }])
    await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'deleted', collection: 'issues', id: 'ISS-1', op: 'delete' }])
    assert.equal(await c.press(picked), 'All right.')
    assert.deepEqual(await c.said(), [`Stopped: ${named}. ${INSTEAD}`])
  }
})

test('an answer that names work follows the rule for its words', async t => {
  const c = await picking(t)
  const originOf = async () => (await history(c.s, c.headers)).findLast(entry => entry.text?.includes(INSTEAD))?.origin
  assert.equal(await c.press(await c.pick(['Write a memo'])), 'All right.')
  await settleAll(c.s)
  assert.deepEqual([await c.said(), await originOf()], [[`Stopped: “Write a memo”. ${INSTEAD}`], 'outside'])
  await c.write('What is new?')
  const next = await c.turn()
  assert.doesNotMatch(next.run.prompt, /Stopped: “Write a memo”/)
  await next.done()
  await settleAll(c.s)
  const picked = await c.pick(['Draw a plan'])
  await settleAll(c.s)
  await c.records.mutate(c.accountId, 'browser', [{ mutationId: 'private', collection: 'issues', id: 'ISS-1', op: 'patch', data: { importedPrivate: true } }])
  assert.equal(await c.press(picked), 'All right.')
  assert.deepEqual([(await c.said()).at(-1), await originOf()], [`Stopped: work on one of your issues. ${INSTEAD}`, 'legan'])
})

test('an answer that names an item by its number and a message by its words follows the rule for both', async t => {
  const c = await picking(t)
  await c.open()
  await c.write('Make it blue')
  await c.write('Fwd: The lease of Chi')
  const turn = await c.turn()
  const [onItem = '', alone = ''] = turn.ids
  assert.match(await turn.use('continue_work', { item: 'ISS-1', messages: [onItem] }), /^Noted/)
  assert.match(await turn.use('start_work', { messages: [alone] }), /^Noted/)
  assert.equal(await turn.done('I’ll do both.'), 200)
  await c.platform.outbox.drain()
  const button = (await history(c.s, c.headers)).findLast(entry => entry.content['undo'])?.id ?? ''
  assert.equal((await c.onPage(button)).body.said, 'All right.')
  await settleAll(c.s)
  const said = (await history(c.s, c.headers)).findLast(entry => entry.text?.includes(INSTEAD))
  assert.deepEqual([said?.text, said?.origin, said?.content['items']], [`Stopped: ISS-1 Write a memo.\nStopped: “Fwd: The lease of Chi”.\n\n${INSTEAD}`, 'outside', ['ISS-1']])
  await c.write('What is new?')
  assert.doesNotMatch((await c.turn()).run.prompt, /Stopped: |“Fwd: The lease of Chi”/)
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
