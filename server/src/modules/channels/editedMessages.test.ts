import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { an, settleAll, texts } from './testing/chatting.ts'
import { linkBot, OTHER_TOKEN, postUpdate, privateMessage, runner, setup, signIn, type TelegramUser } from './testing/support.ts'
import { talking } from './testing/talking.ts'

const SAID = 'I can’t read changes to a message. Please send it again as a new message.'

type Written = Awaited<ReturnType<typeof talking>>

let updates = 900_000
const changed = (messageId: number, more: Record<string, unknown>, from: TelegramUser = an, chat: object = { id: from.id, type: 'private' }) => ({
  update_id: ++updates,
  edited_message: { message_id: messageId, from: { is_bot: false, first_name: 'An', ...from }, chat, date: 1797400000, edit_date: 1797400100, ...more },
})

async function working(t: TestContext) {
  const c = await talking(t)
  await c.write('/new Write a memo of 20 pages')
  await c.settle()
  const [run] = await c.work()
  assert.ok(run)
  return { ...c, run, state: async () => (await c.s.runs.get(c.accountId, run.id))?.state }
}

const inAlbum = (n: number) => ({ document: { file_id: `F${n}`, file_unique_id: `U${n}`, file_name: `${n}.txt`, file_size: 19 }, media_group_id: 'album-1' })

const heardOf = async (c: Written) => (await c.entries()).filter(entry => entry.author === 'person').map(entry => entry.text)

test('changed words are answered once for each message, as a reply to it, and nothing else happens', async t => {
  const c = await working(t)
  const [before, heard] = [await c.items(), await heardOf(c)]
  const first = changed(101, { text: '/new Write a memo of 2 pages' })
  for (const update of [first, first, changed(101, { text: '/new Write a memo of 3 pages' })]) await postUpdate(c.s, update)
  assert.deepEqual(await c.settle(), [SAID])
  assert.deepEqual(c.replies, [101])
  await postUpdate(c.s, changed(101, { text: 'Something else' }))
  assert.deepEqual(await c.settle(), [])
  assert.deepEqual([await c.items(), await heardOf(c), await c.state(), (await c.work()).map(run => run.id)], [before, heard, 'running', [c.run.id]])
})

test('with the conversation off, changed words are answered and start nothing', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await linkBot(s, accountId, an)
  await postUpdate(s, privateMessage(an, { text: 'Write a memo' }, 101))
  await settleAll(s)
  assert.equal((await computer.claim()).length, 1)
  s.telegramCalls.length = 0
  await postUpdate(s, changed(101, { text: 'Write a short memo' }))
  await settleAll(s)
  assert.deepEqual(texts(s), [SAID])
  assert.equal((await s.records.list(accountId, 'issues')).length, 1)
})

for (const [what, words] of [['the same words', '/new Write a memo of 20 pages'], ['the same words with a space behind them', '/new Write a memo of 20 pages ']] as const) test(`a change that leaves ${what} gets no answer`, async t => {
  const c = await working(t)
  await postUpdate(c.s, changed(101, { text: words }))
  assert.deepEqual(await c.settle(), [])
})

test('a changed “/stop” stops nothing', async t => {
  const c = await working(t)
  await postUpdate(c.s, changed(101, { text: '/stop' }))
  assert.deepEqual(await c.settle(), [SAID])
  assert.equal(await c.state(), 'running')
})

test('a changed “yes” answers no question', async t => {
  const c = await talking(t)
  await c.mailed()
  await c.held('Write a memo')
  await postUpdate(c.s, changed(101, { text: 'yes' }))
  assert.deepEqual(await c.settle(), [SAID])
  const question = (await c.entries()).findLast(entry => entry.kind === 'question') as { answer?: string | null } | undefined
  assert.ok(question)
  assert.equal(question.answer ?? null, null)
  assert.deepEqual(await c.work(), [])
})

test('a new caption under a file changes nothing on its issue', async t => {
  const c = await talking(t)
  const document = { file_id: 'F1', file_unique_id: 'U1', file_name: 'plan.txt', file_size: 19 }
  await c.write('Read this', { document })
  await c.settle()
  const [run] = await c.work()
  assert.ok(run)
  const before = await c.items()
  await postUpdate(c.s, changed(101, { document, caption: 'Read this' }))
  assert.deepEqual(await c.settle(), [])
  await postUpdate(c.s, changed(101, { document, caption: '/new Translate this' }))
  assert.deepEqual(await c.settle(), [SAID])
  assert.deepEqual([await c.items(), (await c.work()).map(one => [one.id, one.inputs, one.prompt])], [before, [[run.id, run.inputs, run.prompt]]])
})

test('the caption of an album is compared with the message it belongs to', async t => {
  const c = await talking(t)
  await c.write('Read both', inAlbum(1))
  await c.write('And this one', inAlbum(2))
  await c.settle()
  await postUpdate(c.s, changed(102, { ...inAlbum(2), caption: 'And this one' }))
  assert.deepEqual(await c.settle(), [])
  await postUpdate(c.s, changed(102, { ...inAlbum(2), caption: 'Not this one' }))
  assert.deepEqual(await c.settle(), [SAID])
  assert.deepEqual(c.replies, [102])
})

test('a message Legan has not received, or whose words are gone, gets no answer', async t => {
  const c = await working(t)
  await postUpdate(c.s, changed(77, { text: 'Never seen' }))
  assert.deepEqual(await c.settle(), [])
  await c.s.platform.db.query("update channels_inbound set payload = '{}', text_deleted_at = $1 where account_id = $2", [c.s.platform.clock.now(), c.accountId])
  await postUpdate(c.s, changed(101, { text: '/new Write a memo of 2 pages' }))
  assert.deepEqual(await c.settle(), [])
})

test('a change by somebody else, in a group or in the chat of another bot gets no answer', async t => {
  const c = await working(t)
  const binh = { id: 7000000002, username: 'binh' }
  const other = await signIn(c.s, 'binh@khachhang.vn')
  await linkBot(c.s, other.accountId, binh, OTHER_TOKEN)
  await c.settle()
  const words = { text: '/new Write a memo of 2 pages' }
  await postUpdate(c.s, changed(101, words, binh))
  await postUpdate(c.s, changed(101, words, an, { id: -100, type: 'group' }))
  await postUpdate(c.s, changed(101, words, binh), OTHER_TOKEN)
  assert.deepEqual(await c.settle(), [])
})
