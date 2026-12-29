import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { BotEntry, BotState } from '../../../../shared/index.ts'
import { inThisOrder } from './testing/holding.ts'
import { an } from './testing/chatting.ts'
import { BOT_TOKEN, postUpdate, privateMessage, signIn } from './testing/support.ts'
import { talking } from './testing/talking.ts'

type Way = 'app' | 'telegram'

type Sent = { id?: string; files?: string[]; answer?: { to: string; is: 'yes' | 'no' } }

const WAYS: readonly Way[] = ['app', 'telegram']
const PLACE = { app: 'the app', telegram: 'Telegram' } as const
const MINUTE = 60_000

async function writing(t: TestContext, way: Way) {
  const c = await talking(t)
  const { platform } = c.s
  let n = 0
  const read = async (path: string): Promise<unknown> => (await c.s.app.request(`/api${path}`, { headers: c.headers })).json()
  const history = async () => ((await read('/bot/history')) as { entries: BotEntry[] }).entries.toReversed()
  const post = async (text: string, { id = `message-${++n}`, files = [], answer }: Sent = {}): Promise<number> => {
    const seen = (await history()).at(-1)?.id ?? null
    const res = await c.s.app.request('/api/channels/app/messages', { method: 'POST', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ id, text, files, seen, ...(answer && { answer }) }) })
    return res.status
  }
  const arrive = async (text: string): Promise<void> => {
    if (way === 'telegram') await c.write(text)
    else assert.equal(await post(text), 201)
  }
  const say = async (text: string): Promise<void> => {
    platform.clock.advance(1000)
    await arrive(text)
    await c.settle()
  }
  const issues = async () => (await c.items()).map(item => item.title)
  const written = async () => (await history()).filter(entry => entry.author === 'person' && entry.channel === way).map(({ text, itemId, origin }) => ({ text, itemId, origin }))
  const answers = async () => (await history()).filter(entry => entry.author === 'legan' && entry.channel === way).map(entry => entry.text)
  const isAnswering = async () => ((await read('/bot/state')) as BotState).answering !== null
  const question = async () => (await history()).findLast(entry => entry.kind === 'question')
  const ask = async (reason: 'step' | 'turn'): Promise<string> => {
    platform.clock.advance(1000)
    await arrive('Write a memo')
    const turn = await c.turn()
    if (reason === 'step') {
      assert.match(await turn.use('start_work', { messages: turn.ids }), /^Noted\./)
      await turn.use('read_work', { id: 'ISS-1' })
      assert.equal(await turn.done(), 200)
    } else assert.equal(await turn.end({ type: 'question', text: 'Shall I write a memo?' }), 200)
    await c.settle()
    const asked = await question()
    assert.deepEqual([asked?.reason, asked?.answer], [reason, null])
    return asked?.id ?? ''
  }
  return { ...c, platform, post, arrive, say, issues, written, answers, isAnswering, question, ask, history }
}

test('/new and a request gives the same new issue from the app and from Telegram, with the request alone as its words', async t => {
  const results = []
  for (const way of WAYS) {
    const c = await writing(t, way)
    await c.say('/new Write a memo on client A')
    await c.say('/NEW   Make a plan\nwith three steps')
    results.push({ items: await c.items(), written: await c.written(), isAnswering: await c.isAnswering() })
  }
  const [app, telegram] = results
  assert.deepEqual(telegram?.written, [
    { text: 'Write a memo on client A', itemId: 'ISS-1', origin: 'own' },
    { text: 'Make a plan\nwith three steps', itemId: 'ISS-2', origin: 'own' },
  ])
  assert.equal(telegram?.items.length, 2)
  assert.equal(JSON.stringify(telegram).toLowerCase().includes('/new'), false)
  assert.equal(telegram?.isAnswering, false)
  assert.deepEqual(app, telegram)
})

test('/new alone gives the same from the app and from Telegram: one answer, no issue, and the next message is the new issue', async t => {
  const results = []
  for (const way of WAYS) {
    const c = await writing(t, way)
    const before = (await c.answers()).length
    await c.say('/new')
    await c.say('/new')
    const answered = (await c.answers()).slice(before)
    const waiting = { answered, issues: await c.issues(), isAnswering: await c.isAnswering() }
    await c.say('Write a memo on client A')
    const next = { items: await c.items(), written: await c.written(), isAnswering: await c.isAnswering() }
    await c.say('What is on today?')
    results.push({ waiting, next, after: { issues: await c.issues(), isAnswering: await c.isAnswering() } })
  }
  const [app, telegram] = results
  assert.equal(telegram?.waiting.answered.length, 1)
  assert.deepEqual([telegram?.waiting.issues, telegram?.waiting.isAnswering], [[], false])
  assert.deepEqual(telegram?.next.written, [
    { text: '/new', itemId: null, origin: 'own' },
    { text: '/new', itemId: null, origin: 'own' },
    { text: 'Write a memo on client A', itemId: 'ISS-1', origin: 'own' },
  ])
  assert.equal(telegram?.next.isAnswering, false)
  assert.deepEqual(telegram?.after, { issues: ['Write a memo on client A'], isAnswering: true })
  assert.deepEqual(app, telegram)
})

for (const way of WAYS) {
  test(`/new alone waits for the next message for 30 minutes in ${PLACE[way]}`, async t => {
    const c = await writing(t, way)
    await c.say('/new')
    c.platform.clock.advance(29 * MINUTE)
    await c.say('Write a memo')
    assert.deepEqual(await c.issues(), ['Write a memo'])
    await c.say('/new')
    c.platform.clock.advance(30 * MINUTE)
    await c.say('What is on today?')
    assert.deepEqual([await c.issues(), await c.isAnswering()], [['Write a memo'], true])
  })

  for (const reason of ['step', 'turn'] as const) {
    const asked = reason === 'step' ? 'whether to start work' : 'something in its answer'
    test(`/new starts a new issue and leaves the question open in ${PLACE[way]} when Legan asked ${asked}`, async t => {
      const c = await writing(t, way)
      await c.mailed()
      const before = await c.issues()
      const id = await c.ask(reason)
      const isOpen = async () => {
        const question = await c.question()
        return question?.id === id && question.answer === null
      }
      await c.say('/new Make a plan')
      assert.deepEqual([await c.issues(), await isOpen(), await c.isAnswering()], [[...before, 'Make a plan'], true, false])
      await c.say('/new')
      assert.deepEqual([(await c.issues()).length, await isOpen(), await c.isAnswering()], [before.length + 1, true, false])
      await c.say('yes')
      assert.deepEqual([await isOpen(), await c.isAnswering()], [true, false])
      assert.equal((await c.issues()).length, before.length + 2)
      assert.deepEqual((await c.written()).at(-1), { text: 'yes', itemId: 'ISS-3', origin: 'own' })
    })
  }

  test(`of two messages that arrive together after /new alone, one becomes the new issue in ${PLACE[way]}`, async t => {
    const c = await writing(t, way)
    await c.say('/new')
    const both = ['Write a memo', 'Make a plan']
    await inThisOrder(c.platform, tx => c.conversation.lock(tx, c.accountId), both.map(text => () => c.arrive(text)))
    await c.settle()
    const written = (await c.written()).filter(entry => entry.text !== '/new')
    assert.deepEqual(written.map(entry => entry.text).toSorted(), both.toSorted())
    assert.deepEqual(written.flatMap(entry => entry.itemId ?? []), ['ISS-1'])
    assert.deepEqual([(await c.issues()).length, await c.isAnswering()], [1, true])
  })

  test(`/now between /new alone and the request is answered, and the request is still the new issue in ${PLACE[way]}`, async t => {
    const c = await writing(t, way)
    await c.say('/new')
    const before = (await c.answers()).length
    await c.say('/now')
    assert.deepEqual([await c.issues(), (await c.answers()).length], [[], before + 1])
    await c.say('Write a memo')
    assert.deepEqual([await c.issues(), await c.isAnswering()], [['Write a memo'], false])
  })

  test(`a word that only begins with /new is an ordinary message in ${PLACE[way]}`, async t => {
    const c = await writing(t, way)
    await c.say('/newer plans, please')
    assert.deepEqual([await c.issues(), await c.isAnswering()], [[], true])
  })
}

test('a button pressed in the app after /new alone answers its question, and the next message is still the new issue', async t => {
  const c = await writing(t, 'app')
  await c.mailed()
  const before = await c.issues()
  const id = await c.ask('step')
  await c.say('/new')
  c.platform.clock.advance(1000)
  assert.equal(await c.post('Leave it', { answer: { to: id, is: 'no' } }), 201)
  await c.settle()
  assert.deepEqual([(await c.question())?.answer, await c.issues()], ['no', before])
  await c.say('Make a plan')
  assert.deepEqual([await c.issues(), await c.isAnswering()], [[...before, 'Make a plan'], false])
})

test('the same /new sent again from the app after its request does not wait for one more', async t => {
  const c = await writing(t, 'app')
  assert.equal(await c.post('/new', { id: 'message-new' }), 201)
  await c.say('Write a memo')
  assert.equal(await c.post('/new', { id: 'message-new' }), 200)
  await c.say('What is on today?')
  assert.deepEqual([await c.issues(), await c.isAnswering()], [['Write a memo'], true])
})

test('/new and a request sent with a file gives the same new issue from the app and from Telegram, named without the command', async t => {
  const results = []
  for (const way of WAYS) {
    const c = await writing(t, way)
    const file = await c.s.files.put(c.accountId, { name: 'Guests.csv', body: Buffer.from('An'), source: 'upload' })
    const withFile = async (text: string) => {
      c.platform.clock.advance(1000)
      if (way === 'app') assert.equal(await c.post(text, { files: [file.id] }), 201)
      else await c.write(text, { document: { file_id: 'F1', file_unique_id: 'U1', file_name: 'Guests.csv', file_size: 2 } })
      await c.settle()
    }
    await withFile('/new Remove the duplicates')
    await withFile('/new')
    await c.say('What is on today?')
    const [named, ...others] = await c.issues()
    assert.equal(JSON.stringify(others).includes('/new'), false)
    results.push({ named, others: others.length, written: (await c.written()).map(({ text, itemId }) => [text, itemId]), isAnswering: await c.isAnswering() })
  }
  const [app, telegram] = results
  assert.deepEqual(telegram, { named: 'Remove the duplicates', others: 1, written: [['Remove the duplicates', 'ISS-1'], [null, 'ISS-2'], ['What is on today?', null]], isAnswering: true })
  assert.deepEqual(app, telegram)
})

test('deleting /new in the app takes the answer to it too, and the next message is an ordinary one', async t => {
  const c = await writing(t, 'app')
  await c.say('/new')
  const [entry] = (await c.history()).filter(one => one.text === '/new')
  assert.equal((await c.s.app.request(`/api/bot/entries/${entry?.id}`, { method: 'DELETE', headers: c.headers })).status, 200)
  assert.deepEqual((await c.history()).filter(one => one.channel === 'app'), [])
  await c.say('What is on today?')
  assert.deepEqual([await c.issues(), await c.isAnswering()], [[], true])
})

test('connecting the Telegram bot again ends the wait for the message after /new', async t => {
  const c = await writing(t, 'telegram')
  await c.say('/new')
  c.platform.clock.advance(1000)
  await c.s.handle.connectTelegram(c.accountId, BOT_TOKEN)
  await c.say('What is on today?')
  assert.deepEqual([await c.issues(), await c.isAnswering()], [[], true])
})

test('/new alone waits only in the place it was sent, and only for the person who sent it', async t => {
  const c = await writing(t, 'app')
  const { accountId: other, headers } = await signIn(c.s, 'binh@example.com')
  const itemsOf = async () => (await c.s.records.list(other, 'issues')).length
  await c.say('/new')
  await c.write('What is on today?')
  await c.settle()
  const theirs = await c.s.app.request('/api/channels/app/messages', { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'message-theirs', text: 'And tomorrow?', files: [], seen: null }) })
  assert.equal(theirs.status, 201)
  await c.settle()
  assert.deepEqual([await c.issues(), await itemsOf()], [[], 0])
  await c.say('Write a memo')
  assert.deepEqual([await c.issues(), await itemsOf()], [['Write a memo'], 0])
})

for (const way of WAYS) {
  test(`the message after /new alone, sent twice, makes one issue in ${PLACE[way]}`, async t => {
    const c = await writing(t, way)
    await c.say('/new')
    for (const status of [201, 200]) {
      c.platform.clock.advance(1000)
      if (way === 'app') assert.equal(await c.post('Write a memo', { id: 'message-memo' }), status)
      else await postUpdate(c.s, privateMessage(an, { text: 'Write a memo' }, 900))
      await c.settle()
    }
    assert.deepEqual([await c.issues(), await c.isAnswering()], [['Write a memo'], false])
    assert.equal((await c.written()).filter(entry => entry.text === 'Write a memo').length, 1)
  })

  test(`deleting the conversation ends the wait for the message after /new in ${PLACE[way]}`, async t => {
    const c = await writing(t, way)
    await c.say('/new')
    assert.equal((await c.s.app.request('/api/bot/entries', { method: 'DELETE', headers: c.headers })).status, 204)
    await c.say('What is on today?')
    assert.deepEqual([await c.issues(), await c.isAnswering()], [[], true])
  })
}
