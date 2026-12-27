import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { settleAll } from './testing/chatting.ts'
import { sendEmail } from './testing/support.ts'
import { MAIL, talking } from './testing/talking.ts'

const RULES = 'doc-adss7zcu88o0n4'
const SHUT = 'doc-shut7zcu88o0n4'
const GONE = 'doc-gone7zcu88o0n4'
const WRITTEN = `In your document Office rules (${RULES}), I would cut Rule 3. ${SHUT} and ${GONE} say it too, and ISS-1.\nLEGAN_ASKS: Shall I change ${RULES}?`
const SHOWN = 'In your document Office rules, I would cut Rule 3. A document and a document say it too, and ISS-1.\n\nShall I change Office rules?'
const ID = /(?:doc|deck)-\w/

const rules = (title: string, issue: string | null = null) => ({ title, issue, owner: null, body: [{ type: 'p', text: 'Rule 3 says to open at eight.' }] })

async function withRules(t: TestContext) {
  const c = await talking(t)
  let writes = 0
  const put = async (collection: string, id: string, data: Record<string, unknown> | null) => {
    const [result] = await c.records.mutate<string>(c.accountId, 'browser', [{ mutationId: `w-${++writes}`, collection, id, ...(data ? { op: 'put' as const, data } : { op: 'delete' as const }) }])
    assert.equal(result?.status, 'applied')
  }
  await put('issues', 'SHUT-1', { title: 'Salary', importedPrivate: true, project: null })
  await put('documents', RULES, rules('Office rules'))
  await put('documents', SHUT, rules('Salary of An', 'SHUT-1'))
  await put('documents', GONE, rules('Old rules'))
  await put('documents', GONE, null)
  const read = async (path: string, init: RequestInit = {}) => (await c.app.request(`/api${path}`, { ...init, headers: { ...c.headers, 'content-type': 'application/json' } })).text()
  const search = async (words: string) => (JSON.parse(await read('/bot/search', { method: 'POST', body: JSON.stringify({ words }) })) as { hits: { text: string }[] }).hits.map(hit => hit.text)
  const drawn = () => JSON.stringify(c.s.telegramCalls.map(({ body }) => body))
  return { ...c, put, read, search, drawn }
}

test('a line shows titles in place of document ids on Telegram, in the history, the search and the export, and the next answer still reads the ids', async t => {
  const c = await withRules(t)
  await c.write('Look at my rules')
  const turn = await c.turn()
  await turn.done(WRITTEN)
  c.platform.clock.advance(2100)
  await settleAll(c.s)
  assert.doesNotMatch(c.drawn(), ID)
  assert.match(c.drawn(), /In your document Office rules, I would cut Rule 3/)
  await c.settle()
  assert.equal((await c.entries()).findLast(entry => entry.author === 'legan')?.text, SHOWN)
  const exported = await c.read('/bot/export')
  assert.doesNotMatch(exported, ID)
  assert.match(exported, /Shall I change Office rules\?/)
  assert.deepEqual([await c.search('adss7zcu88o0n4'), await c.search('SHALL office rules')], [[], ['…Rule 3. A document and a document say it too, and ISS-1. Shall I change Office rules?']])
  c.platform.clock.advance(1000)
  await c.write('And Rule 4?')
  await (await c.turn()).done(`I would cut it too.\nLEGAN_ASKS: Shall I change ${RULES}?`)
  assert.deepEqual(await c.settle(), ['I would cut it too.\n\nShall I change Office rules?'])
  c.platform.clock.advance(1000)
  await c.write('Yes, change it.')
  const next = await c.turn()
  assert.match(next.run.prompt, new RegExp(`Shall I change ${RULES}`))
  assert.match(await next.use('start_work', { messages: next.ids.slice(-1) }), /^Noted/)
})

test('a line stored before shows no id, and its title follows the document', async t => {
  const c = await withRules(t)
  const old = (key: string, text: string, by: { author: 'legan'; origin: 'legan' } | { author: 'person'; origin: 'own' }) => c.conversation.record(c.platform.db, c.accountId, { ...by, key, kind: 'message', channel: 'app', text, content: { files: [] }, at: c.platform.clock.now() })
  await old('old', `Cut Rule 3 in ${RULES}?`, { author: 'legan', origin: 'legan' })
  await old('mine', `Use ${RULES}`, { author: 'person', origin: 'own' })
  const seen = async () => (await c.entries()).map(entry => entry.text).filter(text => !text?.startsWith('Linked.'))
  assert.deepEqual((await seen()).toSorted(), ['Cut Rule 3 in Office rules?', `Use ${RULES}`])
  await c.put('documents', RULES, rules('House rules'))
  assert.ok((await seen()).includes('Cut Rule 3 in House rules?'))
  await c.put('documents', RULES, rules('House rules', 'SHUT-1'))
  assert.ok((await seen()).includes('Cut Rule 3 in a document?'))
})

test('an open page sees no id, neither while an answer is written nor when it is there', async t => {
  const c = await withRules(t)
  await c.write('Look at my rules')
  const { run } = await c.turn()
  const events: { seq: number; type: string; text?: string }[] = [{ seq: 1, type: 'started' }]
  const pieces = WRITTEN.match(/[^]{1,7}/g) ?? []
  for (const text of pieces) {
    events.push({ seq: events.length + 1, type: 'textDelta', text })
    await c.computer.events(run, events.length === 2 ? events : events.slice(-1))
    const page = await c.read(`/runs/${run.id}/events`)
    assert.doesNotMatch(page, ID)
  }
  assert.match(await c.read(`/runs/${run.id}/events`), /In your document Office rules, I would cut Rule 3\. A document and a document say it too, and ISS-1\./)
})

test('the result of work shows no document id by mail', async t => {
  const c = await withRules(t)
  await sendEmail(c.s, MAIL)
  await settleAll(c.s)
  const [run] = await c.work()
  assert.ok(run)
  c.platform.mail.sent.length = 0
  await c.computer.finish(run, `I changed Office rules (${RULES}).`)
  await c.settle()
  assert.ok(c.platform.mail.sent.length)
  assert.doesNotMatch(JSON.stringify(c.platform.mail.sent), ID)
  assert.match(JSON.stringify(c.platform.mail.sent), /I changed Office rules\./)
})

test('the result of work shows no document id on Telegram', async t => {
  const c = await withRules(t)
  await c.asked('Cut Rule 4')
  await c.settle()
  const [cut] = await c.work()
  assert.ok(cut)
  await c.computer.finish(cut, `I changed Office rules (${RULES}).`)
  assert.match((await c.settle()).join('\n'), /^I changed Office rules\./)
  assert.doesNotMatch(JSON.stringify(await c.entries()), ID)
})
