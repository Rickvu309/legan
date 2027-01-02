import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SubagentsWishKind } from '../../../../shared/index.ts'
import { oldChat } from './testing/asks.ts'
import { agreeing, SAYS } from './testing/consent.ts'
import { PRICES, takeBack, TO } from './testing/work.ts'

const KINDS: readonly SubagentsWishKind[] = ['read', 'ask', 'work']
const SECRET = /It costs 700|How much is it/

for (const kind of KINDS) {
  test(`${kind} waits for the person, once, and gives and sends nothing before`, async () => {
    const t = await agreeing()
    const first = await t.use(t.main, kind)
    assert.match(first.text, /The person has to agree first/)
    assert.ok(!first.isError)
    assert.doesNotMatch(first.text, SECRET)
    assert.equal((await t.use(t.main, kind)).text, first.text)
    assert.deepEqual(await t.states(), [`${kind} open`])
    assert.deepEqual((await t.open()).map(wish => [wish.chat, wish.kind, wish.text]), [[TO, kind, kind === 'read' ? '' : SAYS[kind]]])
    assert.deepEqual([await t.copies(), await t.there()], [0, ['How much is it?']])
  })

  test(`a no to ${kind} counts until the person writes again`, async () => {
    const t = await agreeing()
    await t.use(t.main, kind)
    assert.deepEqual(await t.press('no'), { state: 'no' })
    for (const again of KINDS) {
      const { text, isError } = await t.use(t.main, again)
      assert.ok(isError)
      assert.match(text, /said no[^]*until the person writes a new message/)
      assert.doesNotMatch(text, SECRET)
    }
    await t.s.done(t.main)
    const [wake] = await t.woken()
    assert.ok(wake)
    assert.match(wake.prompt, /chat-prices00[^]*said no/)
    await t.s.report(wake, [])
    assert.ok((await t.use(wake, kind)).isError, 'the turn with the news belongs to the same request')
    await t.s.done(wake)
    assert.equal((await t.woken()).length, 1)
    const next = await t.s.main({ sessionId: t.main.sessionId, message: 'Go on' })
    await t.s.report(next, [])
    assert.match((await t.use(next, kind)).text, /has to agree first/)
    assert.deepEqual([await t.copies(), await t.there()], [0, ['How much is it?']])
  })
}

test('a yes to less than what is asked opens a new request, and a yes to more is enough', async () => {
  for (const [given, more] of [['read', 'ask'], ['read', 'work'], ['ask', 'work']] as const) {
    const t = await agreeing()
    await t.use(t.main, given)
    assert.deepEqual(await t.press('yes'), { state: 'sent' })
    if (given === 'ask') await t.s.done(await t.copy(), { text: 'It is 700.' })
    assert.match((await t.use(t.main, more)).text, /has to agree first/, `${given} then ${more}`)
    assert.deepEqual(await t.states(), [`${given} sent`, `${more} open`])
    assert.deepEqual(await t.there(), ['How much is it?'])
    assert.match((await t.read(t.main)).text, /It costs 700/)
  }
})

test('find_chats searches and shows only titles and times until the person agrees', async () => {
  const t = await agreeing()
  await t.s.write('agentSessions', TO, { ...(await t.s.records.get(t.s.me, 'agentSessions', TO))!.data, title: 'Offer for March' })
  const find = async (words: string) => (await t.tell(t.main, 'find_chats', { words })).text
  assert.match(await find('700'), /No chat has these words/)
  for (const words of ['march', '', PRICES]) {
    const text = await find(words)
    assert.match(text, /chat-prices00 · [^\n]*Offer for March/, words)
    assert.doesNotMatch(text, SECRET, words)
    assert.match(text, /The person agrees first/)
  }
  assert.deepEqual(await t.states(), [], 'a search asks the person nothing')
  await t.read(t.main)
  await t.press('yes')
  assert.match(await find('700'), /It costs 700/)
})

test('stop_subagent takes back a request that waits, and says nothing about a chat without one', async () => {
  const t = await agreeing()
  await t.write(t.main, 'work')
  const { text, isError } = await takeBack(t.s, t.main)
  assert.ok(!isError, text)
  assert.match(text, /taken back/)
  assert.deepEqual([await t.rows(), await t.open()], [[{ kind: 'work', state: 'gone', reason: 'withdrawn', message: '' }], []])
  await t.s.done(t.main)
  assert.deepEqual(await t.woken(), [], 'the agent knows it already')
  assert.deepEqual(await t.there(), ['How much is it?'])
})

test('a chat that the person names with @ and an own sub-agent need no yes', async () => {
  const t = await agreeing(`Use @${PRICES}`)
  assert.match((await t.read(t.main)).text, /It costs 700/)
  assert.match((await t.tell(t.main, 'find_chats', { words: '700' })).text, /It costs 700/)
  const sent = await t.write(t.main, 'work')
  assert.ok(!sent.isError, sent.text)
  assert.deepEqual([await t.states(), await t.there()], [[], ['How much is it?', SAYS.work]])
  await t.s.started(t.main.id)
  assert.doesNotMatch((await t.tell(t.main, 'read_chat', { chat: 'A1' })).text, /agree|isn’t|no chat/i)
  assert.deepEqual(await t.states(), [])
})

test('a yes counts for one chat only', async () => {
  const t = await agreeing()
  await oldChat(t.s, 'ses-other000', [['And the other?', 'Eleven.']])
  await t.read(t.main)
  await t.press('yes')
  const other = await t.read(t.main, 'chat-other000')
  assert.match(other.text, /has to agree first/)
  assert.doesNotMatch(other.text, /Eleven/)
})

test('a chat that is not there, or a message that is too long, is refused before the person is asked', async () => {
  const t = await agreeing()
  for (const answer of [await t.read(t.main, 'chat-neverwas'), await t.write(t.main, 'ask', 'Why?', 'chat-neverwas'), await t.write(t.main, 'work', 'x'.repeat(t.s.runs.chats.messageLimit + 1))]) assert.ok(answer.isError, answer.text)
  assert.deepEqual(await t.states(), [])
})

test('an agent whose person has sub-agents off asks for the chat with @ instead', async () => {
  const t = await agreeing()
  await t.s.write('settings', 'computer', { agent: 'claude', models: {}, otherChats: 'ask' })
  for (const kind of KINDS) {
    const { text, isError } = await t.use(t.main, kind)
    assert.ok(isError, text)
    assert.doesNotMatch(text, SECRET)
  }
  assert.deepEqual([await t.states(), await t.there()], [[], ['How much is it?']])
})

test('one call to several chats sends what needs no yes, and asks the person once for each of the others', async () => {
  const t = await agreeing(`Use @${PRICES}`)
  for (const name of ['other000', 'third000']) await oldChat(t.s, `ses-${name}`, [['And here?', 'Eleven.']])
  const messages = [{ chat: PRICES, message: SAYS.work, kind: 'work' }, { chat: 'chat-other000', message: SAYS.ask, kind: 'ask' }, { chat: 'chat-third000', message: 'Why eleven?', kind: 'ask' }]
  const { text, isError } = await t.tell(t.main, 'message_chat', { messages })
  assert.ok(!isError, text)
  assert.equal(text.match(/has to agree first/g)?.length, 2)
  assert.deepEqual((await t.open()).map(({ chat, text: shown }) => [chat, shown]).toSorted(), [['ses-other000', SAYS.ask], ['ses-third000', 'Why eleven?']])
  assert.deepEqual([await t.there(), await t.copies()], [['How much is it?', SAYS.work], 1])
})

test('many chats that need no yes leave room for the titles of others', async () => {
  const names = Array.from({ length: 11 }, (_, i) => `named${String(i).padStart(3, '0')}`)
  const t = await agreeing(names.map(name => `@chat-${name}`).join(' '))
  const others = ['other000', 'third000', 'fourth00', 'fifth000']
  for (const name of [...others, ...names]) {
    await oldChat(t.s, `ses-${name}`, [['Zebra', 'Eleven.']])
    await t.s.write('agentSessions', `ses-${name}`, { ...(await t.s.records.get(t.s.me, 'agentSessions', `ses-${name}`))!.data, title: `Zebra ${name}` })
  }
  for (const words of ['zebra', '']) {
    const { text } = await t.tell(t.main, 'find_chats', { words })
    const shown = [...text.matchAll(/^(chat-\w+) · /gm)].map(([, name]) => name!)
    assert.equal(shown.length, 10, text)
    assert.equal(shown.filter(name => others.includes(name.slice(5)) || name === PRICES).length, 3, text)
    assert.match(text, /and there are more/)
  }
})
