import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { asker, office, oldChat, send } from './testing/asks.ts'
import type { Bench } from './testing/bench.ts'
import { calm, give, newsTurn, PRICES, TO, turnsOf, working } from './testing/work.ts'

const OTHER = 'chat-other000'
const TASK = `Read @${PRICES}`

const reads = async (s: Bench, spec: RunSpec, chat = PRICES) => !(await send(s, spec, 'read_chat', { chat }).told()).isError
const finds = async (s: Bench, spec: RunSpec) => (await send(s, spec, 'find_chats', { words: 'much' }).told()).text.includes('700')

async function newest(s: Bench, session: string): Promise<RunSpec> {
  await calm(s)
  const spec = await s.works((await turnsOf(s, session)).at(-1)!.id)
  await s.report(spec, [])
  return spec
}

async function chats(otherChats: 'ask' | 'named') {
  const s = await office()
  await oldChat(s, TO)
  await oldChat(s, 'ses-other000')
  await s.settings({}, { otherChats })
  return s
}

for (const reach of ['ask', 'named'] as const) {
  test(`${reach}: a chat that the person names counts for the sub-agents of that request, and no other chat does`, async () => {
    const s = await chats(reach)
    const main = await asker(s, { message: `Let a sub-agent read @${PRICES}` })
    const { session } = await s.started(main.id, { task: `Read @${PRICES} and @${OTHER}` })
    const its = await newest(s, session)
    assert.deepEqual([await reads(s, its), await finds(s, its), await reads(s, its, OTHER)], [true, true, false])
    await s.report(its, [{ type: 'failed', error: 'It ended.' }])
    await s.runs.rerun(s.me, its.id as RunId, { requestId: 'again', startedBy: s.me })
    const again = await newest(s, session)
    assert.deepEqual([again.id === its.id, await reads(s, again), await reads(s, again, OTHER)], [false, true, false])
  })

  test(`${reach}: a name that only an agent wrote does not count`, async () => {
    const s = await chats(reach)
    const main = await asker(s, { message: 'Let a sub-agent read the prices' })
    const { session } = await s.started(main.id, { task: TASK })
    const its = await newest(s, session)
    assert.deepEqual([await reads(s, its), await finds(s, its)], [false, false])
    const { text } = await send(s, its, 'find_chats', { words: 'much' }).told()
    assert.match(text, /name (it )?with @ in the request you work on/)
    assert.doesNotMatch(text, /in this chat/)
  })

  test(`${reach}: a name counts for the next task of the same request, and not for a later request`, async () => {
    const s = await chats(reach)
    const main = await asker(s, { sessionId: 'main-named', message: `Let a sub-agent read @${PRICES}` })
    const { session } = await s.started(main.id, { task: 'Wait' })
    await s.done(await newest(s, session))
    const next = (spec: RunSpec, message: string) => send(s, spec, 'message_chat', { messages: [{ chat: 'A1', message }] }).told()
    assert.ok(!(await next(main, TASK)).isError)
    const second = await newest(s, session)
    assert.equal(await reads(s, second), true)
    await s.done(second)
    await s.done(main)
    const later = await asker(s, { sessionId: 'main-named', message: 'And now the other part' })
    assert.ok(!(await next(later, `${TASK} again`)).isError)
    const third = await newest(s, session)
    assert.deepEqual([third.id === second.id, await reads(s, third)], [false, false])
    const fresh = await s.started(later.id, { task: TASK })
    assert.equal(await reads(s, await newest(s, fresh.session)), false)
  })
}

test('a name counts for a sub-agent that the chat starts when it goes on by itself with the request', async () => {
  const s = await chats('named')
  const main = await asker(s, { message: `Let sub-agents read @${PRICES}` })
  const { session } = await s.started(main.id, { task: 'Wait' })
  await s.done(main)
  await s.done(await newest(s, session))
  const wake = await newsTurn(s, main)
  const second = await s.started(wake.id, { task: TASK })
  assert.equal(await reads(s, await newest(s, second.session)), true)
})

test('a name does not count in a chat that only got work', async () => {
  const s = await chats('named')
  const main = await asker(s, { message: `Give @${PRICES} the offer, and look at @${OTHER}` })
  await give(s, main)
  const its = await working(s)
  await s.report(its, [])
  assert.deepEqual([await reads(s, main, OTHER), await reads(s, its, OTHER)], [true, false])
})
