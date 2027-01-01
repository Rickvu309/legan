import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { RunSpec } from '../machines/index.ts'
import { addRead, checkFailsOnce, CHECKS_INSIDE, FORGETS_LINE, LOOKS_INSIDE, SAYS_INSIDE, setReach, turnsIn } from '../runs/testing/turns.ts'
import { oldChat, send } from './testing/asks.ts'
import { open } from './testing/messagesNow.ts'
import { CHAT } from './testing/ownLine.ts'
import { beside, deadlocksIn, meetAtEvery, meetAtQuery, meetAtWrite, settle } from './testing/sideBySide.ts'

const TEXT = 'In euros'
const KINDS = { documents: { body: 'x' }, issues: { description: 'x', project: null } } as const
type Kind = keyof typeof KINDS

async function scene(kind: Kind, isFound: boolean) {
  const s = await open()
  const put = (outside: boolean) => s.write(kind, 'NEW', { title: 'New', ...KINDS[kind], ...(outside && { outside: true }) })
  await put(false)
  await oldChat(s, 'ses-budget00', [['How much?', 'The budget is 700.']], { sources: ['NEW'] })
  const spec = await s.main({ sessionId: CHAT, message: 'Go', ...(!isFound && { sources: ['NEW'] }) })
  await s.says(spec, { type: 'started', sessionId: 'agent-x', opens: true })
  if (isFound) assert.match((await send(s, spec, 'read_chat', { chat: 'chat-budget00' }).told()).text, /700/)
  const items = async () => (await s.line()).map(({ state, notNow }) => (notNow ? `${state}: ${notNow}` : state))
  const turns = async () => (await turnsIn(s.platform.db, s.me, CHAT)).map(({ message, state }) => `${message} ${state}`)
  const ends = async (by: RunSpec, messages: object = {}) => {
    await s.says(by, { type: 'done', text: 'So', messages: { read: [], unread: [], unclear: [], ...messages } })
    await s.drain()
  }
  return { ...s, spec, mark: () => put(true), items, turns, ends }
}

for (const kind of ['documents', 'issues'] as const) for (const isFound of [false, true]) {
  const what = `${kind === 'documents' ? 'a document' : 'an issue'} that the work ${isFound ? 'got through read_chat' : 'was given'}`

  test(`${what} is marked as from someone else: a message of the person waits, also when they press Send now, and the work goes on`, async () => {
    const s = await scene(kind, isFound)
    await s.mark()
    const { id, state, notNow } = await s.writes(TEXT)
    assert.deepEqual([state, notNow], ['waiting', 'agent'])
    assert.equal((await s.presses(id)).state, 'waiting')
    assert.deepEqual([await s.gets(s.spec), await s.items(), (await s.record(s.spec.id)).state], [[], ['waiting: agent'], 'running'])
    await s.ends(s.spec)
    assert.deepEqual(await s.turns(), ['Go done', `${TEXT} queued`])
  })

  test(`${what} is marked between the handing over and the giving out: the messages go back to their places and each starts once`, async () => {
    const s = await scene(kind, isFound)
    for (const message of [TEXT, 'In dollars']) assert.equal((await s.writes(message)).state, 'handed')
    await s.mark()
    await s.writes('In yen')
    for (let i = 0; i < 2; i++) assert.deepEqual([await s.gets(s.spec), await s.items()], [[], ['waiting: agent', 'waiting: agent', 'waiting: agent']])
    assert.deepEqual((await s.rows()).slice(0, 3), [`${TEXT} own_waiting`, 'In dollars own_waiting', 'In yen own_waiting'])
    await s.ends(s.spec)
    if (isFound) assert.deepEqual(await s.poll(s.desk), [], 'the next turn is judged again when its computer asks')
    for (let i = 0; i < 3; i++) {
      const next = await s.newest()
      assert.deepEqual([next.mode, next.web], ['outside', false])
      await s.ends(next)
    }
    assert.deepEqual([await s.turns(), await s.items()], [['Go done', `${TEXT} done`, 'In dollars done', 'In yen done'], []])
  })

  for (const isRead of [true, false]) test(`${what} is marked while the computer has not answered: the message is not said again, and ${isRead ? 'stays read' : 'starts once after the work'}`, async () => {
    const s = await scene(kind, isFound)
    const { id } = await s.writes(TEXT)
    assert.equal((await s.gets(s.spec)).length, 1)
    await s.mark()
    s.platform.clock.advance(10_000)
    assert.deepEqual([await s.gets(s.spec), await s.items()], [[], ['handed']])
    await s.ends(s.spec, { [isRead ? 'read' : 'unread']: [id] })
    assert.deepEqual([await s.turns(), await s.items()], [isRead ? ['Go done'] : ['Go done', `${TEXT} queued`], []])
  })

  test(`${what} and that is not marked lets the message in`, async () => {
    const s = await scene(kind, isFound)
    await s.writes(TEXT)
    assert.deepEqual([await s.gets(s.spec), await s.items()], [[`say ${TEXT}`], ['handed']])
  })
}

test('a message that the person takes back is taken back at the computer, also when it is not said again', async () => {
  const s = await scene('documents', false)
  const { id } = await s.writes(TEXT)
  await s.gets(s.spec)
  await s.mark()
  s.platform.clock.advance(1000)
  await s.press('remove', id)
  assert.deepEqual(await s.gets(s.spec), ['unsay'])
  await s.ends(s.spec)
  assert.deepEqual([await s.turns(), await s.items()], [['Go done'], []])
})

test('a check that breaks keeps the message of the person for the next time and breaks nothing else', async () => {
  const s = await scene('documents', false)
  await s.writes(TEXT)
  const broke = checkFailsOnce(s.platform.db)
  assert.deepEqual([await s.gets(s.spec), broke(), await s.items()], [[], 1, ['handed']])
  assert.deepEqual(await s.gets(s.spec), [`say ${TEXT}`])
})

test('a message that names a chat with @ waits with the others, and no text of that chat reaches the work', async () => {
  const s = await scene('documents', false)
  const { state } = await s.writes('Use @chat-budget00')
  assert.equal(state, 'handed')
  await s.mark()
  assert.deepEqual([await s.gets(s.spec), await s.items()], [[], ['waiting: agent']])
})

test('work in mode outside with the web that read another chat takes no message of the person', async () => {
  for (const [hasRead, state] of [[true, 'waiting'], [false, 'handed']] as const) {
    const s = await scene('documents', false)
    await setReach(s.platform.db, s.spec.id, 'outside', true)
    if (hasRead) await addRead(s.platform.db, s.spec.id, 'run_own')
    assert.equal((await s.writes(TEXT)).state, state)
  }
})

const MEETS = { 'the deletion ended its messages': FORGETS_LINE, 'the poll puts the message back': /set run_id = null, handed_at = null/, 'the poll looks at the message': CHECKS_INSIDE, 'the poll has looked at every message': SAYS_INSIDE }
for (const [when, moment] of Object.entries(MEETS)) test(`the chat is deleted against the poll that puts a message back in the line, and nothing blocks when ${when}`, async t => {
  const s = await scene('documents', false)
  await s.writes(TEXT)
  await s.mark()
  const other = await beside(s)
  other.platform.config.messagesNow = true
  t.after(() => other.platform.close())
  const locks = deadlocksIn(s, other)
  const deletes = async (by: typeof s | typeof other) => {
    const [answer] = await by.records.mutate(s.me, 'browser', [{ mutationId: 'gone', collection: 'agentSessions', id: CHAT, op: 'delete' }])
    assert.equal(answer?.status, 'applied')
    await by.platform.outbox.drain()
  }
  const said = when.startsWith('the poll') ? (await meetAtWrite(s, moment, () => s.gets(s.spec), () => deletes(other)))[0] : (await meetAtWrite(s, moment, () => deletes(s), () => s.gets(s.spec, other)))[1]
  await settle(s, other)
  assert.deepEqual([locks, said.filter(text => text.includes(TEXT)), (await s.turns()).length], [[], [], 1])
})

test('a mark that is saved at any moment of giving a message out is seen, or comes after the message', async t => {
  const all = await meetAtEvery(async nth => {
    const s = await scene('documents', false)
    const other = await beside(s)
    await s.writes(TEXT)
    const { answer, isMet, wasFirst } = await meetAtQuery(s, [LOOKS_INSIDE, SAYS_INSIDE], nth, () => s.gets(s.spec), () => other.records.mutate(s.me, 'browser', [{ mutationId: 'mark', collection: 'documents', id: 'NEW', op: 'patch', data: { outside: true } }]))
    await Promise.all([s.platform.close(), other.platform.close()])
    return { isMet, wasFirst, said: answer.length }
  })
  t.diagnostic(`${all.length} moments, ${all.filter(({ wasFirst }) => wasFirst).length} with the mark first`)
  assert.ok(all.length > 5 && all.some(({ wasFirst }) => wasFirst) && all.some(({ wasFirst }) => !wasFirst), JSON.stringify(all))
  assert.deepEqual(all.filter(({ wasFirst, said }) => said !== (wasFirst ? 0 : 1)), [])
})

test('a poll with no message to say does not wait for the workspace, also when it only tells of a taking back', async () => {
  const s = await scene('documents', false)
  const { id } = await s.writes(TEXT)
  await s.gets(s.spec)
  await s.says(s.spec, s.about(id, 'taken'))
  const whileHeld = () => s.platform.db.tx(async tx => {
    await s.records.mutate(s.me, 'server:runs', [], { tx })
    return Promise.race([s.gets(s.spec), sleep(3000, 'waited', { ref: false })])
  })
  assert.deepEqual(await whileHeld(), [])
  s.platform.clock.advance(1000)
  await s.press('remove', id)
  assert.deepEqual(await whileHeld(), ['unsay'])
})
