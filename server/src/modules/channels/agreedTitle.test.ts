import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { talking } from './testing/talking.ts'

type Said = { proposal?: string; question: string; yes: string }

const RULES = 'doc-run_1a2b'
const MOVES = 'Should I change the date of the letter to Friday?'

async function proposing(t: TestContext) {
  const c = await talking(t)
  const onPage = async (text: string) => {
    c.platform.clock.advance(100)
    const { status } = await c.app.request('/api/channels/app/messages', { method: 'POST', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ id: `message-${crypto.randomUUID()}`, text, files: [], seen: (await c.entries()).at(-1)?.id ?? null }) })
    assert.equal(status, 201)
  }
  const propose = async ({ proposal = 'The letter still has the old date.', question }: Omit<Said, 'yes'>, say = c.write, read?: string) => {
    await say('Look at the letter')
    const turn = await c.turn()
    if (read) assert.doesNotMatch(await turn.use('read_work', { id: read }), /^REFUSED/)
    await turn.done(`${proposal}\nLEGAN_ASKS: ${question}`)
    await c.settle()
    c.platform.clock.advance(1000)
  }
  const agree = async (yes: string, say = c.write, before?: () => Promise<unknown>) => {
    await say(yes)
    const turn = await c.turn()
    const told = await turn.use('start_work', { messages: turn.ids.slice(-1) })
    await turn.done()
    await before?.()
    await c.settle()
    return told
  }
  const last = async () => {
    const item = (await c.items()).at(-1)
    return [item?.title, item?.description]
  }
  return { ...c, onPage, propose, agree, last }
}

for (const place of ['on Telegram', 'on the page'] as const) test(`work that starts from a yes ${place} has the title of what Legan proposed, and the person’s words stay its text`, async t => {
  const c = await proposing(t)
  const say = place === 'on Telegram' ? c.write : c.onPage
  await c.propose({ question: MOVES }, say)
  assert.match(await c.agree('Yes, change it.', say), /goes with it/)
  assert.deepEqual(await c.last(), ['Change the date of the letter to Friday', 'Yes, change it.'])
})

test('a yes in Vietnamese gives the title of the Vietnamese proposal', async t => {
  const c = await proposing(t)
  await c.propose({ proposal: 'Thư vẫn ghi ngày cũ.', question: 'Bạn có muốn tôi đổi ngày trong thư sang thứ Sáu không?' })
  await c.agree('Có, sửa đi.')
  assert.deepEqual(await c.last(), ['Đổi ngày trong thư sang thứ Sáu', 'Có, sửa đi.'])
})

test('a person who says more than yes keeps their own words as the title', async t => {
  const c = await proposing(t)
  await c.propose({ question: MOVES })
  await c.agree('Yes, but change it to Monday.')
  assert.deepEqual(await c.last(), ['Yes, but change it to Monday', 'Yes, but change it to Monday.'])
})

test('a question that names nothing itself leaves the title to the first line of the proposal', async t => {
  const c = await proposing(t)
  await c.propose({ proposal: 'The date is old. I’d move the letter to Friday.', question: 'Is that fine?' })
  await c.agree('Yes, do that')
  assert.deepEqual(await c.last(), ['The date is old', 'Yes, do that'])
})

test('a long proposal gives a title of the usual length', async t => {
  const c = await proposing(t)
  await c.propose({ question: `Should I change ${'the date of the letter and '.repeat(8)}the name?` })
  await c.agree('Yes')
  const [title, text] = await c.last()
  assert.match(String(title), /^Change the date of the letter .*…$/)
  assert.ok(String(title).length <= 80)
  assert.equal(text, 'Yes')
})

test('a proposal that was made after text from someone else gives no title', async t => {
  const c = await proposing(t)
  await c.mailed()
  await c.propose({ question: MOVES }, c.write, 'ISS-1')
  assert.match(await c.agree('Yes, change it.'), /can’t go with it/)
  await c.write('yes')
  await c.settle()
  assert.deepEqual((await c.items()).filter(item => item.description === 'Yes, change it.').map(item => item.title), ['Yes, change it'])
})

test('a proposal about an issue that is closed to Legan before the work begins gives no title', async t => {
  const c = await proposing(t)
  await c.write('/new Write the letter')
  await c.settle()
  await c.propose({ question: 'Should I change the date in ISS-1 to Friday?' }, c.write, 'ISS-1')
  const change = (data: object) => c.records.mutate(c.accountId, 'browser', [{ mutationId: crypto.randomUUID(), collection: 'issues', id: 'ISS-1', op: 'patch', data }])
  await change({ importedPrivate: true, project: 'p-1' })
  assert.match(await c.agree('Yes, change it.', c.write, () => change({ project: null })), /goes with it/)
  assert.deepEqual((await c.items()).filter(item => item.description === 'Yes, change it.').map(item => item.title), ['Yes, change it'])
})

test('a proposal that is deleted before the work begins gives no title', async t => {
  const c = await proposing(t)
  await c.propose({ question: MOVES })
  const asked = (await c.entries()).findLast(entry => entry.kind === 'question')
  assert.ok(asked)
  const told = await c.agree('Yes, change it.', c.write, async () => {
    const { status } = await c.app.request(`/api/bot/entries/${asked.id}`, { method: 'DELETE', headers: c.headers })
    assert.equal(status, 200)
  })
  assert.match(told, /goes with it/)
  assert.deepEqual((await c.items()).filter(item => item.description === 'Yes, change it.').map(item => item.title), ['Yes, change it'])
})

async function withRules(t: TestContext) {
  const c = await proposing(t)
  const put = async (collection: string, id: string, data: object, op: 'put' | 'patch' = 'put') => {
    const [result] = await c.records.mutate<string>(c.accountId, 'browser', [{ mutationId: crypto.randomUUID(), op, collection, id, data: { ...data } }])
    assert.equal(result?.status, 'applied')
  }
  await put('documents', RULES, { title: 'Office rules', issue: null, owner: null, body: [{ id: 'b1', type: 'p', text: 'We open at eight.' }] })
  const asked = async () => (await c.entries()).findLast(entry => entry.kind === 'question')?.text?.split('\n').at(-1)
  return { ...c, put, asked }
}

for (const [question, title] of [
  [`Should I remove Rule 2 from Office rules (${RULES})?`, 'Remove Rule 2 from Office rules'],
  [`Should I remove Rule 2 from “Office rules” (id ${RULES})?`, 'Remove Rule 2 from “Office rules”'],
  [`Should I remove Rule 2 from ${RULES}?`, 'Remove Rule 2 from Office rules'],
  [`Should I remove Rule 2 from ${RULES} ("Office rules")?`, 'Remove Rule 2 from Office rules'],
  [`Shall I change it? It is in ${RULES}.`, 'Office rules'],
] as const) test(`a title has the name of a document, never its id: ${question}`, async t => {
  const c = await withRules(t)
  await c.propose({ question })
  assert.match(await c.agree('Yes, do that.'), /goes with it/)
  assert.deepEqual(await c.last(), [title, 'Yes, do that.'])
})

test('two works on one document are named after what each of them does', async t => {
  const c = await withRules(t)
  for (const question of [`Should I remove Rule 2 from Office rules (${RULES})?`, `Bạn có muốn tôi thêm giờ nghỉ trưa vào Office rules (${RULES}) không?`]) {
    await c.propose({ question })
    await c.agree('Yes, do that.')
  }
  assert.deepEqual((await c.items()).map(item => item.title), ['Remove Rule 2 from Office rules', 'Thêm giờ nghỉ trưa vào Office rules'])
})

test('a question about a document gives no title once the document is closed to Legan', async t => {
  const c = await withRules(t)
  await c.put('issues', 'SHUT-1', { title: 'Salary', importedPrivate: true, project: null })
  await c.propose({ question: `Should I remove Rule 2 from Office rules (${RULES})?` })
  assert.equal(await c.asked(), 'Should I remove Rule 2 from Office rules?')
  assert.match(await c.agree('Yes, do that.', c.write, () => c.put('documents', RULES, { issue: 'SHUT-1' }, 'patch')), /goes with it/)
  assert.deepEqual((await c.items()).filter(item => item.description === 'Yes, do that.').map(item => item.title), ['Yes, do that'])
})

test('a proposal made from reading that is switched off before the work begins gives no title', async t => {
  const c = await proposing(t)
  await c.write('/new Write the letter')
  await c.settle()
  await c.propose({ question: MOVES }, c.write, 'ISS-1')
  const off = async () => c.app.request('/api/bot/notices', { method: 'PATCH', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ mayRead: false }) })
  assert.match(await c.agree('Yes, change it.', c.write, off), /goes with it/)
  assert.deepEqual((await c.items()).filter(item => item.description === 'Yes, change it.').map(item => item.title), ['Yes, change it'])
})
