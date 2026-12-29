import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { talking } from './testing/talking.ts'

const EDIT = 'In my document Shop rules, take out Rule 3 and leave the other rules as they are.'
const RULES = ['Rule 2. Count the cups.', 'Rule 3. Count the cups.', 'Rule 4. Close at six.']
const SHOP = 'doc-shop'

async function shop(t: TestContext, mail = false, link = 'issue') {
  const c = await talking(t)
  if (mail) await c.mailed()
  let writes = 0
  const put = async (collection: string, id: string, data: Record<string, unknown>, op: 'put' | 'patch' | 'delete' = 'put') => {
    const [result] = await c.records.mutate<string>(c.accountId, 'browser', [{ mutationId: `shop-${++writes}`, collection, id, op, ...(op !== 'delete' && { data }) }])
    assert.equal(result?.status, 'applied')
  }
  const doc = { title: 'Shop rules', issue: link === 'issue' ? 'SHOP-1' : null, owner: null, body: RULES.map((text, i) => ({ id: 'rule' + i, type: 'p', text })) }
  if (link !== 'loose') await put('issues', 'SHOP-1', { title: 'The shop', project: null, ...(link === 'primary' && { document: SHOP }) })
  await put('documents', SHOP, doc)
  const request = async (words = EDIT) => {
    await c.write(words)
    const turn = await c.turn()
    const use = (change?: string, item?: string) => turn.use(item ? 'continue_work' : 'start_work', { messages: turn.ids.slice(-1), change, item })
    return { ...turn, useStep: use }
  }
  const started = async () => {
    const runs = await c.work()
    assert.equal(runs.length, 1)
    const run = runs[0]!
    const view = await c.runs.get(c.accountId, run.id)
    assert.ok(view)
    return { run, view }
  }
  const edited = async (primary = false) => {
    const { run, view } = await started()
    if (!primary) assert.deepEqual([view.sources, view.chosen], [[SHOP], [SHOP]])
    const path = primary ? 'report.md' : 'documents/Shop rules.md'
    const text = await (await c.app.request(`/api/runner/runs/${run.id}/inputs/${run.inputs[0]!.fileId}`, { headers: { authorization: `Bearer ${c.computer.token}` } })).text()
    assert.deepEqual(run.inputs.map(file => file.path), [path])
    await c.computer.finish(run, 'Done.', [{ path, content: text.replace('Rule 3. Count the cups.', '') }])
    await c.settle()
    const saved = JSON.stringify((await c.records.get(c.accountId, 'documents', SHOP))?.data?.body)
    assert.ok(saved.includes(RULES[0]!) && saved.includes(RULES[2]!) && !saved.includes('Rule 3'))
    const { versions } = await (await c.app.request('/api/documents/doc-shop/versions', { headers: c.headers })).json() as { versions: { reason: string }[] }
    assert.deepEqual(versions.map(v => v.reason), ['agent', 'saved'])
  }
  const readingOff = async () => assert.equal((await c.app.request('/api/bot/notices', { method: 'PATCH', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ mayRead: false }) })).status, 200)
  const confirm = async () => {
    assert.match((await c.settle()).join(' '), /change “Shop rules”.*Answer yes or no/s)
    assert.equal((await c.work()).length, 0)
    c.platform.clock.advance(2000)
    await c.write('Yes')
    return c.settle()
  }
  return { ...c, readingOff, confirm, put, doc, request, started, edited }
}

for (const mail of [false, true]) {
  const when = mail ? 'after client mail' : 'in a clean conversation'
  for (const how of ['new work', 'continued work', 'a document without an item', 'an id', 'an opened document', 'a primary document']) test(`${how} changes only the named document ${when}`, async t => {
    const primary = how === 'a primary document'
    const c = await shop(t, mail, primary ? 'primary' : how === 'a document without an item' ? 'loose' : 'issue')
    const turn = await c.request(how === 'an id' ? EDIT.replace('Shop rules', SHOP) : EDIT)
    if (how === 'an opened document') assert.match(await turn.use('read_work', { id: SHOP }), /Count the cups/)
    assert.match(await turn.useStep(SHOP, primary || how === 'continued work' ? 'SHOP-1' : undefined), /^Noted/)
    await turn.done()
    const said = await (mail ? c.confirm() : c.settle())
    assert.doesNotMatch(said.join(' '), /without the document/)
    await c.edited(primary)
  })

  test(`a yes to cutting Rule 3 ${when} ${mail ? 'waits for the full request' : 'carries the proposal'}`, async t => {
    const c = await shop(t, mail)
    const ask = await c.request('Look at my document Shop rules. Say what you would cut and ask me.')
    assert.match(await ask.use('read_work', { id: SHOP }), /Count the cups/)
    await ask.done('LEGAN_ASKS: Shall I cut Rule 3 from Shop rules?')
    await c.settle()
    c.platform.clock.advance(2000)
    const yes = await c.request('Yes, do exactly that.')
    if (mail) {
      assert.match(await yes.useStep(SHOP), /^REFUSED: The person’s short answer/)
      await yes.done('LEGAN_ASKS: Please write the whole request in one sentence?')
      await c.settle()
      assert.equal((await c.work()).length, 0)
      c.platform.clock.advance(2000)
      const full = await c.request()
      assert.match(await full.useStep(SHOP), /^Noted\./)
      await full.done()
    } else {
      assert.match(await yes.useStep(SHOP), /goes with it/)
      await yes.done()
    }
    if (mail) await c.confirm()
    else await c.settle()
    await c.edited()
  })
}

test('a memo request makes a new document beside the one called Memo', async t => {
  const c = await shop(t)
  await c.put('documents', SHOP, { title: 'Memo' }, 'patch')
  const before = await c.records.get(c.accountId, 'documents', SHOP)
  const turn = await c.request('Write a one-page memo about planting trees in a schoolyard as a document.')
  assert.match(await turn.useStep(SHOP), /^Noted\. .* can’t go along\./)
  assert.match(await turn.useStep(), /^Noted already\./)
  await turn.done()
  await c.settle()
  const { run, view } = await c.started()
  assert.deepEqual([view.sources, view.chosen], [[], []])
  await c.computer.finish(run, 'Done.', [{ path: 'report.md', content: '# Memo\n\nPlant trees.\n' }])
  await c.settle()
  assert.deepEqual(await c.records.get(c.accountId, 'documents', SHOP), before)
})

for (const [i, [reason, words]] of ([
  ['no name', 'Change the rules'],
  ['a name as part of a word', 'Edit Workshop rules'],
  ['a longer title', 'Edit Shop rules appendix'],
  ['quoted words', 'They said “Edit Shop rules”'],
  ['two documents with one title', EDIT],
  ['two names', 'Change Shop rules and Delivery terms'],
  ['a document from someone else', EDIT],
  ['a sample', EDIT],
  ['reading off', EDIT],
  ['a private issue', EDIT],
  ['a private document of another person', EDIT],
  ['a deck', EDIT],
  ['an unlisted document', EDIT],
  ['an empty title', 'Change “” and ""'],
] as const).entries()) test(`work takes along only a document that Legan may change (${i + 1})`, async t => {
  const c = await shop(t)
  if (reason === 'two documents with one title') await c.put('documents', 'doc-other', c.doc)
  if (reason === 'a longer title') await c.put('documents', 'doc-other', { ...c.doc, title: 'Shop rules appendix' })
  if (reason === 'two names') await c.put('documents', 'doc-other', { ...c.doc, title: 'Delivery terms' })
  if (reason === 'a private document of another person') await c.put('documents', SHOP, { draft: true, visibility: 'Only you', owner: 'acc-other' }, 'patch')
  if (reason === 'a deck') await c.put('documents', SHOP, { kind: 'deck' }, 'patch')
  if (reason === 'an unlisted document') await c.put('documents', SHOP, { unlisted: true }, 'patch')
  if (reason === 'an empty title') await c.put('documents', SHOP, { title: '' }, 'patch')
  if (reason === 'a document from someone else') await c.put('documents', SHOP, { outside: true }, 'patch')
  if (reason === 'a sample') {
    const [made] = await c.records.mutate(c.accountId, 'server:documents', [{ mutationId: 'documents:sample', op: 'patch', collection: 'documents', id: SHOP, data: { sample: true } }])
    assert.equal(made?.status, 'applied')
  }
  if (reason === 'a private issue') await c.put('issues', 'SHOP-1', { importedPrivate: true }, 'patch')
  if (reason === 'reading off') await c.readingOff()
  const before = await c.records.get(c.accountId, 'documents', SHOP)
  const turn = await c.request(words)
  assert.match(await turn.useStep(SHOP), /^Noted\. .* can’t go along\./)
  await turn.done()
  await c.settle()
  const { run, view } = await c.started()
  assert.deepEqual([view.sources, view.chosen, run.inputs], [[], [], []])
  await c.computer.finish(run, 'Done.', [{ path: 'report.md', content: '# New rules\n\nOpen at eight.\n' }])
  await c.settle()
  assert.deepEqual(await c.records.get(c.accountId, 'documents', SHOP), before)
})

test('a turn gives one reminder, and every request in it starts', async t => {
  const c = await shop(t)
  await c.write(EDIT)
  await c.write('Read Shop rules and explain them')
  const turn = await c.turn()
  assert.equal(turn.ids.length, 2)
  const use = (i: number, change?: string) => turn.use('start_work', { messages: [turn.ids[i]], change })
  assert.match(await use(0), /^The person names/)
  assert.match(await use(0, SHOP), /^Noted/)
  assert.match(await use(1), /^Noted/)
  await turn.done()
  await c.settle()
  const views = await Promise.all((await c.work()).map(run => c.runs.get(c.accountId, run.id)))
  assert.deepEqual(views.map(v => v?.chosen.length).toSorted(), [0, 1])
})

test('after a note from someone else Legan asks first and names the document to change', async t => {
  const c = await shop(t)
  await c.put('issues', 'MAIL-1', { title: 'Their note', outside: true, project: null })
  const turn = await c.request()
  assert.match(await turn.use('read_work', { id: 'MAIL-1' }), /Their note/)
  assert.match(await turn.useStep(SHOP), /^Noted/)
  await turn.done()
  const said = (await c.settle()).join(' ')
  assert.match(said, /Shop rules.*Answer yes or no/s)
  assert.equal((await c.work()).length, 0)
  c.platform.clock.advance(2000)
  await c.write('Yes')
  await c.settle()
  await c.edited()
})

for (const [i, why] of ['renamed', 'deleted', 'private', 'from someone else', 'reading off'].entries()) test(`work starts with the documents that Legan may use (${i + 1})`, async t => {
  const c = await shop(t)
  const turn = await c.request()
  assert.match(await turn.useStep(SHOP), /^Noted/)
  await turn.done()
  if (why === 'renamed') {
    await c.put('documents', SHOP, { title: 'A different title' }, 'patch')
    await c.put('documents', 'doc-other', c.doc)
  }
  if (why === 'deleted') await c.put('documents', SHOP, {}, 'delete')
  if (why === 'reading off') await c.readingOff()
  if (why === 'private') await c.put('issues', 'SHOP-1', { importedPrivate: true }, 'patch')
  if (why === 'from someone else') await c.put('documents', SHOP, { outside: true }, 'patch')
  const said = (await c.settle()).join(' ')
  assert.match(said, /I started the work without the document you named, so it stays as it is\. To have it changed, send that request again on its own\./)
  const { run, view } = await c.started()
  assert.deepEqual([view.sources, view.chosen, run.inputs], [[], [], []])
  assert.doesNotMatch(run.prompt, /Count the cups/)
})

for (const words of ['Edit “Memo”', 'Change the document Memo', 'Sửa tài liệu Memo', 'Change Memo doc']) test(`one word can name a document in ${words}`, async t => {
  const c = await shop(t)
  await c.put('documents', SHOP, { title: 'Memo' }, 'patch')
  const turn = await c.request(words)
  assert.match(await turn.useStep(), /^The person names “Memo”/)
  assert.match(await turn.useStep(), /^Noted/)
})

test('a noted request keeps its first answer about the document', async t => {
  const c = await shop(t)
  const turn = await c.request()
  assert.match(await turn.useStep('none'), /^Noted\./)
  assert.match(await turn.useStep(SHOP), /^REFUSED: A message can be used for one step only/)
  assert.match(await turn.useStep(), /^Noted already/)
  await turn.done()
  await c.settle()
  assert.deepEqual((await c.started()).view.chosen, [])
})

test('a name counts when it fits one document', async t => {
  const c = await shop(t)
  await c.put('documents', 'doc-other', { ...c.doc, issue: null })
  await c.put('issues', 'SHOP-1', { importedPrivate: true }, 'patch')
  const turn = await c.request()
  assert.match(await turn.useStep('doc-other'), /^Noted\. .* can’t go along\./)
  assert.match(await turn.useStep(), /^Noted already\./)
})

test('an id names the same document after a rename', async t => {
  const c = await shop(t)
  const turn = await c.request(EDIT.replace('Shop rules', SHOP))
  assert.match(await turn.useStep(SHOP), /^Noted/)
  await turn.done()
  await c.put('documents', SHOP, { title: 'Shop hours' }, 'patch')
  await c.settle()
  assert.deepEqual((await c.started()).view.chosen, [SHOP])
})

for (const target of ['primary', 'session']) test(`the item’s own ${target} document stays as it is when the change starts as new work`, async t => {
  const c = await shop(t)
  let item = 'SHOP-1'
  let other = 'doc-other'
  if (target === 'primary') {
    await c.put('documents', other, { ...c.doc, title: 'Hours', issue: null })
    await c.put('issues', item, { document: other }, 'patch')
  } else {
    await c.write('/new Make hours')
    await c.settle()
    const { run } = await c.started()
    await c.computer.finish(run, 'Done.', [{ path: 'report.md', content: '# Hours\n\nFive.\n' }])
    await c.settle()
    other = 'doc-' + run.id
    item = 'ISS-1'
  }
  const before = await c.records.get(c.accountId, 'documents', other)
  assert.ok(before)
  const turn = await c.request()
  assert.match(await turn.useStep(SHOP, item), /^REFUSED: .*new work/)
  assert.match(await turn.useStep(SHOP), /^Noted/)
  await turn.done()
  await c.settle()
  await c.edited()
  assert.deepEqual(await c.records.get(c.accountId, 'documents', other), before)
})

test('a message gets one reminder over two turns', async t => {
  const c = await shop(t)
  const ask = await c.request()
  assert.match(await ask.useStep(), /^The person names/)
  await ask.end({ type: 'question', text: 'Which rule?' })
  const answer = await c.request('Rule 3')
  assert.ok(answer.ids.includes(ask.ids[0]!))
  assert.match(await answer.use('start_work', { messages: answer.ids }), /^Noted/)
})

test('a yes starts the work with the documents that Legan may use', async t => {
  const c = await shop(t, true)
  const turn = await c.request()
  assert.match(await turn.useStep(SHOP), /^Noted/)
  await turn.done()
  assert.match((await c.settle()).join(' '), /change “Shop rules”/)
  await c.put('issues', 'SHOP-1', { importedPrivate: true }, 'patch')
  c.platform.clock.advance(2000)
  await c.write('Yes')
  const said = (await c.settle()).join(' ')
  assert.equal(said.match(/without the document/g)?.length, 1)
  assert.deepEqual((await c.started()).view.chosen, [])
})

test('the person’s own words name the document to change', async t => {
  const c = await shop(t)
  await c.write('Look at my work')
  await (await c.turn()).done('Shop rules')
  await c.write('Forward Shop rules', { forward_origin: { type: 'user' }, forward_date: 1 })
  await c.write('File Shop rules', { document: { file_id: 'f1', file_unique_id: 'u1', file_name: 'a.docx', file_size: 10 } })
  await c.settle()
  const turn = await c.request('Cut Rule 3')
  for (const words of ['Shop rules', 'Forward Shop rules', 'File Shop rules']) {
    const entry = (await c.entries()).find(e => e.text === words)
    assert.ok(entry)
    assert.match(await turn.use('start_work', { messages: [...turn.ids, entry.id], change: SHOP }), /^REFUSED: ent_/)
  }
  assert.match(await turn.useStep(SHOP), /^Noted\. .* can’t go along\./)
})

test('a yes to a proposal takes along the document of that proposal', async t => {
  const c = await shop(t)
  await c.put('documents', 'doc-other', { ...c.doc, title: 'Hours' })
  const ask = await c.request('Look at Shop rules.')
  assert.match(await ask.use('read_work', { id: SHOP }), /Count the cups/)
  await ask.done('LEGAN_ASKS: Shall I cut Rule 3 from Shop rules?')
  await c.settle()
  c.platform.clock.advance(2000)
  const yes = await c.request('Yes')
  assert.match(await yes.useStep('doc-other'), /goes with it/)
  assert.match(await yes.useStep(), /^Noted already/)
  await yes.done()
  await c.settle()
  await c.edited()
})

test('a document in a project changes in place', async t => {
  const c = await shop(t, false, 'loose')
  await c.put('projects', 'p-1', { name: 'Office' })
  await c.put('documents', SHOP, { project: 'p-1' }, 'patch')
  const turn = await c.request()
  assert.match(await turn.useStep(SHOP), /^Noted/)
  await turn.done()
  await c.settle()
  await c.edited()
})

test('work takes along a document within the size limit', async t => {
  const c = await shop(t)
  await c.put('documents', 'doc-long', { title: 'Long rules', issue: null, owner: null, body: [{ id: 'long', type: 'p', text: 'x'.repeat(160_000) }] })
  const turn = await c.request('Shorten Long rules')
  assert.match(await turn.useStep('doc-long'), /^Noted\. .* can’t go along\./)
  assert.match(await turn.useStep(), /^Noted already\./)
  await turn.done()
  await c.settle()
  const { run, view } = await c.started()
  assert.deepEqual([view.sources, view.chosen, run.inputs], [[], [], []])
})

test('a yes covers what its card named', async t => {
  const c = await shop(t, true)
  const turn = await c.request()
  assert.match(await turn.useStep(SHOP), /^Noted/)
  await c.put('documents', SHOP, { title: 'Renamed' }, 'patch')
  await turn.done()
  const said = (await c.settle()).join(' ')
  assert.match(said, /Start your request without the document\? I can’t use it any more\.\n\nI ask because/)
  assert.doesNotMatch(said, /Shop rules|Renamed/)
  await c.put('documents', SHOP, { title: 'Shop rules' }, 'patch')
  c.platform.clock.advance(2000)
  await c.write('Yes')
  await c.settle()
  assert.deepEqual((await c.started()).view.chosen, [])
})

test('a list of requests says once that a document can’t be used, below the list', async t => {
  const c = await shop(t, true)
  await c.write(EDIT)
  await c.write('In Shop rules, cut Rule 4')
  const turn = await c.turn()
  assert.match(await turn.use('start_work', { messages: [turn.ids[0]], change: SHOP }), /^Noted/)
  c.platform.clock.advance(1)
  assert.match(await turn.use('continue_work', { item: 'SHOP-1', messages: [turn.ids[1]], change: SHOP }), /^Noted/)
  await c.put('documents', SHOP, { title: 'Renamed' }, 'patch')
  await turn.done()
  assert.match((await c.settle()).join(' '), /Do this\?\n• Start your request without the document\n• Add your request to SHOP-1 The shop without the document\nI can’t use it any more\.\n\nI ask because/)
})

for (const i of [0, 1, 2]) test(`requests that wait for the same item start with the documents that Legan may use (${i + 1})`, async t => {
  const c = await shop(t, false, 'loose')
  await c.put('documents', 'doc-other', { ...c.doc, title: 'Opening hours' })
  await c.write('/new Look at the shop')
  await c.settle()
  const { run } = await c.started()
  const { claim } = c.computer
  c.computer.claim = running => claim([run.id, ...(running ?? [])])
  const { rows } = await c.platform.db.query<{ id: string }>('select max(telegram_message_id) as id from channels_outbound')
  const turn = await c.request()
  assert.match(await turn.useStep(SHOP, 'ISS-1'), /^Noted/)
  await turn.done()
  await c.settle()
  if (i === 1) await c.write('Their notes', { document: { file_id: 'f1', file_unique_id: 'u1', file_name: 'a.docx', file_size: 10 }, reply_to_message: { message_id: Number(rows[0]?.id) } })
  else {
    const next = await c.request(i ? 'In Opening hours, take out Rule 4' : 'In Shop rules, take out Rule 4')
    assert.match(await next.useStep(i ? 'doc-other' : SHOP, 'ISS-1'), /^Noted/)
    await next.done()
  }
  await c.settle()
  c.computer.claim = claim
  await c.computer.finish(run, 'Looked.')
  await c.settle()
  const joined = (await c.work()).at(-1)
  assert.ok(joined && joined.id !== run.id)
  assert.match(joined.prompt, i === 1 ? /Their notes/ : /Rule 4/)
  assert.match(joined.prompt, /take out Rule 3/)
  const view = await c.runs.get(c.accountId, joined.id)
  assert.deepEqual([view?.sources, view?.chosen], i ? [[], []] : [[SHOP], [SHOP]])
})

for (const own of ['primary', 'session'] as const) for (const [i, [mail, what, when]] of ([
  [false, 'new title', 'before the turn ends'],
  [false, 'new title', 'before the work starts'],
  [false, 'second document', 'before the turn ends'],
  [false, 'second document', 'before the work starts'],
  [true, 'new title', 'before the turn ends'],
  [true, 'new title', 'before the work starts'],
  [true, 'second document', 'before the turn ends'],
  [true, 'second document', 'before the work starts'],
] as const).entries()) test(`an item’s own ${own} document changes with its item (${i + 1})`, async t => {
  const c = await shop(t, mail, own === 'primary' ? 'primary' : 'loose')
  let item = 'SHOP-1'
  let id = SHOP
  if (own === 'session') {
    await c.write('/new Write the rules')
    await c.settle()
    const run = (await c.work()).at(-1)
    assert.ok(run)
    await c.computer.finish(run, 'Done.', [{ path: 'report.md', content: `# Cup rules\n\n${RULES.join('\n\n')}\n` }])
    await c.settle()
    id = `doc-${run.id}`
    item = String((await c.runs.get(c.accountId, run.id))?.issueId)
    await c.put('documents', id, { title: 'Cup rules' }, 'patch')
  }
  const title = own === 'primary' ? 'Shop rules' : 'Cup rules'
  const alter = async () => {
    if (what === 'new title') await c.put('documents', id, { title: 'New rules' }, 'patch')
    else await c.put('documents', 'doc-other', { ...c.doc, issue: null, title })
  }
  const turn = await c.request(EDIT.replace('Shop rules', title))
  assert.match(await turn.useStep(id, item), /^Noted/)
  if (when === 'before the turn ends') await alter()
  await turn.done()
  let said = ''
  if (mail) {
    said = (await c.settle()).join(' ')
    assert.match(said, new RegExp(`change “${what === 'new title' && when === 'before the turn ends' ? 'New rules' : title}”`))
    if (when === 'before the work starts') await alter()
    c.platform.clock.advance(2000)
    await c.write('Yes')
  } else if (when === 'before the work starts') await alter()
  said += (await c.settle()).join(' ')
  assert.doesNotMatch(said, /without the document/)
  const run = (await c.work()).at(-1)
  assert.ok(run)
  assert.deepEqual(run.inputs.map(file => file.path), ['report.md'])
  const text = await (await c.app.request(`/api/runner/runs/${run.id}/inputs/${run.inputs[0]!.fileId}`, { headers: { authorization: `Bearer ${c.computer.token}` } })).text()
  await c.computer.finish(run, 'Done.', [{ path: 'report.md', content: text.replace('Rule 3. Count the cups.', '') }])
  await c.settle()
  const saved = JSON.stringify((await c.records.get(c.accountId, 'documents', id))?.data?.body)
  assert.ok(saved.includes(RULES[0]!) && !saved.includes('Rule 3'))
})

test('the question about an item’s own document asks as for any other request', async t => {
  const c = await shop(t, true, 'primary')
  await c.put('issues', 'SHUT-1', { title: 'Salary', importedPrivate: true, project: null })
  const turn = await c.request()
  assert.match(await turn.useStep(SHOP, 'SHOP-1'), /^Noted/)
  await c.put('documents', SHOP, { issue: 'SHUT-1' }, 'patch')
  await turn.done()
  const said = (await c.settle()).join(' ')
  assert.match(said, /Add “.*” to SHOP-1 The shop\?\n\nI ask because/)
  assert.doesNotMatch(said, /change “|without the document/)
})

test('the line about a document that stays as it is comes once', async t => {
  const c = await shop(t)
  const turn = await c.request()
  assert.match(await turn.useStep(SHOP), /^Noted/)
  await turn.done()
  await c.put('documents', SHOP, { title: 'A different title' }, 'patch')
  const { documentsForWork } = c.conversation
  let stops = 0
  t.mock.method(c.conversation, 'documentsForWork', async (...args: Parameters<typeof documentsForWork>) => {
    const found = await documentsForWork(...args)
    return { ...found, missing: async (...given: Parameters<NonNullable<typeof found.missing>>) => {
      await found.missing?.(...given)
      if (!stops++) throw new Error('The server stopped.')
    } }
  })
  const first = (await c.settle()).join(' ')
  assert.equal(stops, 1)
  assert.doesNotMatch(first, /without the document/)
  c.platform.clock.advance(61 * 60_000)
  const said = (await c.settle()).join(' ')
  assert.equal(stops, 2)
  assert.equal(said.match(/without the document/g)?.length, 1)
  assert.equal((await c.records.list(c.accountId, 'agentRuns')).length, 1)
})

for (const own of ['primary', 'session'] as const) for (const given of ['its document', 'its id', 'none'] as const) test(`a request that names an issue changes the issue’s own ${own} document when the call gives ${given}`, async t => {
  const c = await shop(t, false, own === 'primary' ? 'primary' : 'loose')
  let item = 'SHOP-1'
  let id = SHOP
  if (own === 'session') {
    await c.write('/new Write the rules')
    await c.settle()
    const made = (await c.work()).at(-1)
    assert.ok(made)
    await c.computer.finish(made, 'Done.', [{ path: 'report.md', content: `# Cup rules\n\n${RULES.join('\n\n')}\n` }])
    await c.settle()
    id = `doc-${made.id}`
    item = String((await c.runs.get(c.accountId, made.id))?.issueId)
  }
  const turn = await c.request(`For ${item}, add this sentence at the end of the document: Rule 5. Lock the door.`)
  const change = given === 'its document' ? id : given === 'its id' ? item : given
  assert.match(await turn.useStep(change, item), /^Noted\. /)
  assert.match(await turn.useStep(change, item), /^Noted already\./)
  assert.match(await turn.useStep('none', item), /^Noted already\./)
  await turn.done()
  assert.doesNotMatch((await c.settle()).join(' '), /without the document/)
  const run = (await c.work()).at(-1)
  assert.ok(run)
  assert.deepEqual(run.inputs.map(file => file.path), ['report.md'])
  const text = await (await c.app.request(`/api/runner/runs/${run.id}/inputs/${run.inputs[0]!.fileId}`, { headers: { authorization: `Bearer ${c.computer.token}` } })).text()
  await c.computer.finish(run, 'Done.', [{ path: 'report.md', content: `${text}\n\nRule 5. Lock the door.\n` }])
  await c.settle()
  const saved = JSON.stringify((await c.records.get(c.accountId, 'documents', id))?.data?.body)
  assert.ok(RULES.every(rule => saved.includes(rule)) && saved.includes('Rule 5. Lock the door.'))
})

for (const why of ['the document is on another issue', 'the work is new']) test(`work starts without a document that the message doesn’t name when ${why}`, async t => {
  const c = await shop(t, false, 'primary')
  await c.put('issues', 'SHOP-2', { title: 'The other shop', project: null })
  await c.put('documents', 'doc-other', { ...c.doc, title: 'Delivery terms', issue: 'SHOP-2' })
  const given = why === 'the work is new' ? SHOP : 'doc-other'
  const before = await c.records.get(c.accountId, 'documents', given)
  const turn = await c.request('For SHOP-1, add this sentence at the end of the document: Rule 5. Lock the door.')
  assert.match(await turn.useStep(given, why === 'the work is new' ? undefined : 'SHOP-1'), /^Noted\. .* can’t go along\./)
  await turn.done()
  await c.settle()
  const { run } = await c.started()
  assert.deepEqual(run.inputs.map(file => file.path), why === 'the work is new' ? [] : ['report.md'])
  await c.computer.finish(run, 'Done.', [{ path: 'report.md', content: '# Rules\n\nRule 5. Lock the door.\n' }])
  await c.settle()
  assert.deepEqual(await c.records.get(c.accountId, 'documents', given), before)
})

test('an issue with two documents gets the request when the call gives one of them', async t => {
  const c = await shop(t, false, 'loose')
  await c.write('/new Write the opening hours')
  await c.settle()
  const { run: made } = await c.started()
  await c.computer.finish(made, 'Done.', [{ path: 'report.md', content: '# Opening hours\n\nOpen at eight.\n' }])
  await c.settle()
  const item = String((await c.runs.get(c.accountId, made.id))?.issueId)
  await c.put('issues', item, { document: SHOP }, 'patch')
  const turn = await c.request(`For ${item}, add this sentence at the end of the document: Rule 5. Lock the door.`)
  assert.match(await turn.useStep(SHOP, item), /^Noted\. Legan does it/)
  await turn.done()
  await c.settle()
  assert.equal((await c.work()).length, 1)
})

for (const owner of ['mv', null]) test(`a private document that the person ${owner ? 'made on the page' : 'has without an owner'} changes in place`, async t => {
  const c = await shop(t, false, 'loose')
  await c.put('documents', SHOP, { draft: true, visibility: 'Only you', owner }, 'patch')
  const turn = await c.request('In my document Shop rules, take out Rule 3 and leave the other rules as they are.')
  assert.match(await turn.useStep(SHOP), /^Noted\. Legan does it/)
  await turn.done()
  assert.doesNotMatch((await c.settle()).join(' '), /without the document/)
  await c.edited()
  const { draft, visibility, owner: still } = (await c.records.get(c.accountId, 'documents', SHOP))?.data ?? {}
  assert.deepEqual([draft, visibility, still], [true, 'Only you', owner])
})

for (const [has, isOwn] of [['its own result', true], ['a file of the person', false], ['the result of work with a file', false], ['its own result and read the text of its file', false]] as const) test(`a yes ${isOwn ? 'starts what Legan proposed' : 'alone starts nothing'} after Legan opened an issue with ${has}`, async t => {
  const c = await shop(t, false, 'loose')
  await c.write('/new Write the opening hours', has === 'the result of work with a file' ? { document: { file_id: 'f1', file_unique_id: 'u1', file_name: 'hours.docx', file_size: 10 } } : {})
  await c.settle()
  const { run: made } = await c.started()
  assert.equal(made.inputs.length, has === 'the result of work with a file' ? 1 : 0)
  await c.computer.finish(made, 'Done.', [{ path: 'report.md', content: '# Opening hours\n\nOpen at eight.\n' }])
  await c.settle()
  const item = String((await c.runs.get(c.accountId, made.id))?.issueId)
  if (has === 'a file of the person') await c.put('activity', 'later', { issue: item, kind: 'comment', who: c.accountId, text: 'See this', at: c.platform.clock.now().toISOString(), replies: [], attach: [{ fileId: 'file_1', path: 'hours.pdf', name: 'hours.pdf' }] })
  const look = await c.request(`How is ${item}?`)
  const read = await look.use('read_work', { id: item })
  assert.deepEqual([...read.matchAll(/^File file_\S+ \| (.*)$/gm)].map(([, name]) => name), has === 'a file of the person' ? ['[link]', 'hours.pdf'] : ['[link]'])
  await look.done('It is done.')
  await c.settle()
  const ask = await c.request('Look at Shop rules.')
  assert.match(await ask.use('read_work', { id: SHOP }), /Count the cups/)
  if (has === 'its own result and read the text of its file') {
    const [, file] = read.match(/^File (file_\S+)/m) ?? []
    assert.ok(file)
    assert.match(await ask.use('read_work', { id: item, file }), /Open at eight/)
  }
  await ask.done('LEGAN_ASKS: Shall I cut Rule 3 from Shop rules?')
  await c.settle()
  c.platform.clock.advance(2000)
  const yes = await c.request('Yes, do exactly that.')
  assert.match(await yes.useStep(SHOP), isOwn ? /goes with it/ : /^REFUSED: The person’s short answer/)
  await yes.done()
  await c.settle()
  assert.equal((await c.work()).length, isOwn ? 1 : 0)
})
