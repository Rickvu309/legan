import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { an, settleAll, texts } from './testing/chatting.ts'
import { linkBot, postUpdate, privateMessage, runner, setup, signIn } from './testing/support.ts'

const file = (name: string, size = 30 * 1024 * 1024) => ({ document: { file_id: name, file_unique_id: name, file_name: name, file_size: size } })
const NOTHING = 'plans.pdf is over 20 MB, which Telegram does not let bots download. Nothing has started. Upload it in Legan instead (up to 50 MB), or send your request again without it.'
const FORWARDED = { forward_origin: { type: 'hidden_user', sender_user_name: 'Mara', date: 1 } }

async function writing(t: TestContext, thread?: 'on') {
  const s = await setup(t, thread ? { thread } : {})
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await linkBot(s, accountId, an)
  await settleAll(s)
  s.telegramCalls.length = 0
  let date = 1797400000
  const post = async (fields: Record<string, unknown>, seconds = 60) => {
    date += seconds
    await postUpdate(s, privateMessage(an, { date, ...fields }))
  }
  const said = async () => {
    for (let look = 0; look < 3; look++) {
      s.platform.clock.advance(2100)
      await settleAll(s)
    }
    const all = texts(s).map(text => text.split('\n\nOpen ')[0] ?? '')
    s.telegramCalls.length = 0
    return all
  }
  const issues = async () => (await s.records.list(accountId, 'issues')).map(({ id, data }) => [id, data?.['description']])
  return { s, accountId, computer, post, said, issues }
}

for (const thread of [undefined, 'on'] as const) for (const [how, fields] of [['without words', {}], ['with words', { caption: 'Summarise this' }], ['with /new', { caption: '/new Summarise this' }], ['that is forwarded', FORWARDED]] as const) test(`a message ${how} whose file is too large for Telegram is saved, starts nothing and gets one answer, with the conversation ${thread ?? 'off'}`, async t => {
  const c = await writing(t, thread)
  await c.post({ ...file('plans.pdf'), ...fields })
  assert.deepEqual(await c.said(), [NOTHING])
  assert.deepEqual(await c.computer.claim(), [])
  assert.deepEqual(await c.issues(), [['ISS-1', how.startsWith('with ') ? 'Summarise this' : '']])
})

test('a file without words that Telegram can hand over starts work with the file', async t => {
  const c = await writing(t)
  await c.post(file('plans.pdf', 19))
  await c.said()
  assert.deepEqual((await c.computer.claim()).map(run => run.inputs.length), [1])
})

test('an album with files that are too large starts nothing and names them, and the next request starts with the others', async t => {
  const c = await writing(t)
  for (const [i, one] of [file('plans.pdf'), file('prices.csv', 19), file('photos.zip')].entries()) await c.post({ ...one, media_group_id: 'album', ...(i === 0 && { caption: 'Compare these' }) }, i ? 0 : 60)
  assert.deepEqual(await c.said(), ['plans.pdf and photos.zip are over 20 MB, which Telegram does not let bots download. Nothing has started. Upload them in Legan instead (up to 50 MB each), or send your request again without them.'])
  assert.deepEqual(await c.computer.claim(), [])
  await c.post({ text: 'Read only the prices' })
  await c.said()
  const [run, ...more] = await c.computer.claim()
  assert.deepEqual(more, [])
  assert.match(run?.prompt ?? '', /Read only the prices/)
  assert.deepEqual(run?.inputs.map(input => input.path), ['inputs/prices.csv'])
})

test('a message with a file that is too large starts nothing new while its issue is being worked on, nor when that work ends', async t => {
  const c = await writing(t)
  await c.post({ text: 'Write a memo' })
  await c.said()
  const [memo] = await c.computer.claim()
  assert.ok(memo)
  await c.post({ ...file('plans.pdf'), caption: 'Use this' })
  assert.deepEqual(await c.said(), [NOTHING.replace('Nothing has', 'Nothing new has')])
  await c.computer.finish(memo, 'Done.')
  await c.said()
  assert.deepEqual(await c.computer.claim(), [])
})

test('the same request sent again without the file starts', async t => {
  const c = await writing(t)
  await c.post({ ...file('plans.pdf'), caption: 'Summarise this' })
  await c.said()
  await c.post({ text: 'Summarise this' })
  assert.match((await c.said()).join(), /Legan is working on it|^Got it\. Added to ISS-1/)
  assert.equal((await c.computer.claim()).length, 1)
})

test('when a comment beside a forwarded file starts work, the answer about the file says only where to upload it', async t => {
  const c = await writing(t)
  await c.post({ text: 'Summarise this' })
  await c.post({ ...file('plans.pdf'), ...FORWARDED }, 0)
  const said = await c.said()
  assert.equal((await c.computer.claim()).length, 1)
  assert.deepEqual(said.filter(text => text.includes('plans.pdf')), ['plans.pdf is over 20 MB, which Telegram does not let bots download. Upload it in Legan instead (up to 50 MB).'])
})
