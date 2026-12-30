import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { talking, type Turn } from './testing/talking.ts'

const KITCHEN = 'doc-kitchen1'
const WINDOW = 'doc-window1'
const YES = 'Yes, do exactly that.'
const NOTHING = 'Nothing has started yet, because I still have a question.'
const ASK_NOTHING = 'If your answer ends with a question, nothing starts. So ask nothing more in this answer.'
const ALSO = `Should I also cut Rule 2 from Kitchen rules (${KITCHEN})?`

async function withRules(t: TestContext) {
  const c = await talking(t)
  const document = async (id: string, title: string, text: string) => {
    const [result] = await c.records.mutate<string>(c.accountId, 'browser', [{ mutationId: id, op: 'put', collection: 'documents', id, data: { title, issue: null, owner: null, body: [{ id: 'b1', type: 'p', text }] } }])
    assert.equal(result?.status, 'applied')
  }
  await document(KITCHEN, 'Kitchen rules', 'Rule 2 says to wash the cups.')
  await document(WINDOW, 'Window rules', 'Rule 2 says to close the blinds.')
  const settle = async () => {
    const said = await c.settle()
    c.platform.clock.advance(1000)
    return said
  }
  const ask = async (text: string, question: string, read?: string) => {
    await c.write('Look at my rules and ask me')
    const turn = await c.turn()
    if (read) assert.doesNotMatch(await turn.use('read_work', { id: read }), /^REFUSED/)
    await turn.done(`${text}\nLEGAN_ASKS: ${question}`)
    await settle()
  }
  const say = async (text: string) => {
    await c.write(text)
    return c.turn()
  }
  const last = async () => (await c.entries()).findLast(entry => entry.author === 'legan')
  const start = async (text: string, item?: string) => {
    const turn = await say(text)
    assert.match(await turn.use(item ? 'continue_work' : 'start_work', { ...(item && { item }), messages: turn.ids.slice(-1) }), /^Noted/)
    await turn.done()
    await settle()
    for (const run of await c.work()) await c.computer.finish(run, 'Done.')
    await settle()
  }
  return { ...c, settle, ask, say, last, start }
}

type Rules = Awaited<ReturnType<typeof withRules>>

test('a yes that Legan answers with one more question starts nothing and says so, and the next yes starts what that question asks', async t => {
  const c = await withRules(t)
  await c.ask('Two rules say the same.', `Should I cut Rule 2 from Kitchen rules (${KITCHEN})?`, KITCHEN)
  await c.ask('This one is short too.', `Should I cut Rule 2 from Window rules (${WINDOW})?`, WINDOW)
  const yes = await c.say(YES)
  assert.match(await yes.use('start_work', { messages: yes.ids.slice(-1) }), /^Noted, and what you proposed goes with it\./)
  const took = 'Window rules: I took your yes as answering my latest question. It doesn’t cover Kitchen rules.'
  await yes.done(`${took}\nLEGAN_ASKS: ${ALSO}`)
  const answer = `${took}\n\n${NOTHING}\n\nShould I also cut Rule 2 from Kitchen rules?`
  assert.deepEqual(await c.settle(), [answer])
  assert.deepEqual([(await c.last())?.text, (await c.last())?.kind], [answer, 'question'])
  assert.deepEqual([await c.items(), await c.work()], [[], []])
  const next = await c.say(YES)
  assert.match(await next.use('start_work', { messages: next.ids.slice(-1) }), /^Noted, and what you proposed goes with it\./)
  await next.done()
  await c.settle()
  const [run, ...others] = await c.work()
  assert.ok(run)
  assert.equal(others.length, 0)
  assert.deepEqual((await c.items()).map(({ id, title }) => [id, title]), [['ISS-1', 'Also cut Rule 2 from Kitchen rules']])
  assert.deepEqual((await c.s.runs.get(c.accountId, run.id))?.sources, [KITCHEN])
  assert.match(run.prompt, /wash the cups/)
  assert.doesNotMatch(run.prompt, /close the blinds/)
})

const noted = (turn: Turn, item?: string) => turn.use(item ? 'continue_work' : 'start_work', { ...(item && { item }), messages: turn.ids.slice(-1) })

for (const [what, told, act] of [
  ['new work', /^Noted\. /, async c => noted(await c.say('Count the plates'))],
  ['an open item', /^Noted\. /, async c => {
    await c.start('Wash the cups')
    return noted(await c.say('Count the plates too'), 'ISS-1')
  }],
  ['new work with what Legan proposed', /^Noted, and what you proposed goes with it\./, async c => {
    await c.ask('It is short.', 'Should I write a longer one?')
    return noted(await c.say(YES))
  }],
  ['an open item with what Legan proposed', /^Noted in ISS-1: the yes answers your last question\./, async c => {
    await c.start('Wash the cups')
    await c.ask('It is late.', 'Should I go on with ISS-1?')
    return noted(await c.say(YES), 'ISS-1')
  }],
  ['new work without what Legan proposed', /^Noted, but what you proposed can’t go with it\./, async c => {
    await c.mailed()
    await c.ask('It is short.', 'Should I write a longer one?', 'ISS-1')
    return noted(await c.say('Write a longer letter.'))
  }],
  ['new work after someone else’s text was read', /^Noted\. /, async c => {
    await c.mailed()
    const turn = await c.say('Count the plates')
    assert.doesNotMatch(await turn.use('read_work', { id: 'ISS-1' }), /^REFUSED/)
    return noted(turn)
  }],
  ['an open item after someone else’s text was read', /^Noted\. /, async c => {
    await c.mailed()
    const turn = await c.say('Count the plates')
    assert.doesNotMatch(await turn.use('read_work', { id: 'ISS-1' }), /^REFUSED/)
    return noted(turn, 'ISS-1')
  }],
] satisfies [string, RegExp, (c: Rules) => Promise<string>][]) test(`an answer that ends with a question says that nothing has started: ${what}`, async t => {
  const c = await withRules(t)
  let turn: Turn | undefined
  const said = await act({ ...c, say: async text => (turn = await c.say(text)) })
  assert.match(said, told)
  assert.equal(said.includes(ASK_NOTHING), !said.includes('can’t go with it'))
  const before = [await c.items(), await c.work()]
  await turn?.done('I can do that.\nLEGAN_ASKS: For whom?')
  assert.deepEqual(await c.settle(), [`I can do that.\n\n${NOTHING}\n\nFor whom?`])
  assert.equal((await c.last())?.kind, 'question')
  assert.deepEqual([await c.items(), await c.work()], [before[0], []])
})

test('an answer that is only a question has the sentence above it, and the sentence never names the work', async t => {
  const c = await withRules(t)
  const turn = await c.say('Count the plates')
  assert.match(await noted(turn), /^Noted\. /)
  await turn.done('LEGAN_ASKS: Shall I do it?')
  assert.deepEqual(await c.settle(), [`${NOTHING}\n\nShall I do it?`])
  await c.start(YES)
  assert.deepEqual((await c.items()).map(({ title }) => title), ['Yes, do exactly that'])
})

for (const [what, own] of [['', ''], [', once when Legan wrote the sentence itself', `\n\n${NOTHING}\n`]] as const) test(`the sentence and the question end a long answer that goes out in parts${what}`, async t => {
  const c = await withRules(t)
  c.s.telegramAnswer.next = call => (call.method === 'sendRichMessage' ? { status: 400, body: { ok: false, error_code: 400, description: 'Bad Request' } } : null)
  const turn = await c.say('Count the plates')
  assert.match(await noted(turn), /^Noted\. /)
  await turn.done(`${'More of it. '.repeat(700)}${own}\nLEGAN_ASKS: For whom?`)
  const parts = await c.settle()
  assert.ok(parts.length > 1, String(parts.length))
  assert.ok(parts.at(-1)?.endsWith(`\n\n${NOTHING}\n\nFor whom?`), parts.at(-1)?.slice(-200))
  assert.equal(parts.join('').split(NOTHING).length, 2)
})

for (const isNoted of [true, false]) test(`the page ends an answer as it is kept, ${isNoted ? 'with the sentence once the question is there' : 'without the sentence when nothing was noted'}`, async t => {
  const c = await withRules(t)
  const turn = await c.say('Count the plates')
  if (isNoted) assert.match(await noted(turn), /^Noted\. /)
  const answer = `I can do that.\nLEGAN_ASKS: ${ALSO}`
  const above = answer.indexOf('Should')
  let seq = 1
  let shown = ''
  let end = 0
  for (const text of answer.match(/[^]{1,7}/g) ?? []) {
    assert.equal((await c.computer.events(turn.run, [...(seq === 1 ? [{ seq, type: 'started' }] : []), { seq: ++seq, type: 'textDelta', text }])).status, 200)
    const { events } = (await (await c.app.request(`/api/runs/${turn.run.id}/events`, { headers: c.headers })).json()) as { events: { type: string; text?: string }[] }
    shown = events.findLast(event => event.type === 'text')?.text ?? ''
    end += text.length
    assert.equal(shown.includes(NOTHING), isNoted && end > above, shown)
  }
  assert.equal((await c.computer.events(turn.run, [{ seq: ++seq, type: 'text', text: answer }])).status, 200)
  const { events } = (await (await c.app.request(`/api/runs/${turn.run.id}/events`, { headers: c.headers })).json()) as { events: { type: string; text?: string }[] }
  shown = events.findLast(event => event.type === 'text')?.text ?? ''
  assert.equal((await c.computer.events(turn.run, [{ seq: ++seq, type: 'done', text: answer, files: [] }])).status, 200)
  await c.settle()
  const kept = (await c.last())?.text ?? ''
  assert.deepEqual(shown.replace('LEGAN_ASKS: ', '').split(/\n+/), kept.split(/\n+/))
  assert.equal(kept.includes(NOTHING), isNoted)
})

for (const answer of ['I’ll count them.', 'I’ll count them.\nLEGAN_ASKS:', 'Shall I count them? Yes.']) test(`an answer that ends without a question starts the work and has no such sentence: ${answer.replaceAll('\n', ' / ')}`, async t => {
  const c = await withRules(t)
  const turn = await c.say('Count the plates')
  assert.match(await noted(turn), /^Noted\. /)
  await turn.done(answer)
  assert.doesNotMatch((await c.settle()).join('\n'), /Nothing has started/)
  assert.deepEqual((await c.items()).map(({ title }) => title), ['Count the plates'])
  assert.equal((await c.work()).length, 1)
})

for (const [where, answer, expected] of [
  ['before the proposal', `${NOTHING}\n\nCount the plates.\nLEGAN_ASKS: Shall I do it?`, `${NOTHING}\n\nCount the plates.\n\nShall I do it?`],
  ['on the question line', `Count the plates.\nLEGAN_ASKS: ${NOTHING} Shall I do it?`, `Count the plates.\n\n${NOTHING} Shall I do it?`],
] as const) test(`an answer with the notice ${where} says it once and the proposal names the work`, async t => {
  const c = await withRules(t)
  const turn = await c.say('Count the plates')
  assert.match(await noted(turn), /^Noted\. /)
  await turn.done(answer)
  assert.deepEqual(await c.settle(), [expected])
  assert.equal((await c.last())?.text, expected)
  assert.deepEqual(await c.work(), [])
  await c.start(YES)
  assert.deepEqual((await c.items()).map(({ title }) => title), ['Count the plates'])
})
