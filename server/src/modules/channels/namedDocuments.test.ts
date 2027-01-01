import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { talking } from './testing/talking.ts'

const UNNAMED = 'I started the work without the document you named, so it stays as it is. To have it changed, send that request again on its own.'
const UNUSABLE = 'I started the work without the document you named, because I can’t use it now. It may be deleted, too long or not shared with Legan.'
const REPLACED = 'I started the work without the document you named, because its issue has another document now. The one you named stays as it is.'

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
    if (mail) assert.match(await turn.use('read_work', { id: 'ISS-1' }), /sends everything away/)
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
  const when = mail ? 'after Legan read client mail' : 'in a clean conversation'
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
      await yes.done('LEGAN_ASKS: Could you write the whole request in one sentence? Say what to do, and name the issue or document if there is one.')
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
  const read = reason === 'a longer title' ? ['doc-other'] : []
  assert.deepEqual([view.sources, view.chosen, run.inputs], [read, [], []])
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
  assert.ok(said.includes(why === 'renamed' ? UNNAMED : UNUSABLE), said)
  assert.equal(said.match(/without the document/g)?.length, 1)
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
  await turn.use('read_work', { id: 'ISS-1' })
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

for (const own of ['primary', 'session'] as const) for (const mail of [false, true]) test(`work on an item whose own ${own} document is gone says that it started without it${mail ? ', also after a yes' : ''}`, async t => {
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
  const turn = await c.request(own === 'primary' ? EDIT : EDIT.replace('Shop rules', 'Cup rules'))
  assert.match(await turn.useStep(id, item), /^Noted/)
  await turn.done()
  if (mail) {
    assert.match((await c.settle()).join(' '), /Answer yes or no/)
    c.platform.clock.advance(2000)
  }
  await c.put('documents', id, {}, 'delete')
  if (mail) await c.write('Yes')
  const said = (await c.settle()).join(' ')
  assert.ok(said.includes(UNUSABLE), said)
  assert.equal(said.match(/without the document/g)?.length, 1)
  assert.deepEqual((await c.work()).at(-1)?.inputs, [])
})

test('work on an item with another main document says that the named one stays as it is', async t => {
  const c = await shop(t)
  await c.put('documents', 'doc-other', { ...c.doc, title: 'Opening hours', issue: null })
  const before = await c.records.get(c.accountId, 'documents', SHOP)
  const turn = await c.request()
  assert.match(await turn.useStep(SHOP, 'SHOP-1'), /^Noted/)
  await turn.done()
  await c.put('issues', 'SHOP-1', { document: 'doc-other' }, 'patch')
  const said = (await c.settle()).join(' ')
  assert.ok(said.includes(REPLACED), said)
  const { view } = await c.started()
  assert.deepEqual([view.sources, view.chosen], [[], []])
  assert.deepEqual(await c.records.get(c.accountId, 'documents', SHOP), before)
})

test('a document can be changed with its item once the item’s earlier main document is deleted', async t => {
  const c = await shop(t)
  await c.put('documents', 'doc-other', { ...c.doc, title: 'Opening hours', issue: null })
  await c.put('issues', 'SHOP-1', { document: 'doc-other' }, 'patch')
  await c.put('documents', 'doc-other', {}, 'delete')
  const turn = await c.request()
  assert.match(await turn.useStep(SHOP, 'SHOP-1'), /^Noted/)
  await turn.done()
  assert.doesNotMatch((await c.settle()).join(' '), /without the document/)
  await c.edited()
})

test('work that waits for an item says that the named document stays as it is once the item has another document', async t => {
  const c = await shop(t, false, 'loose')
  await c.write('/new Look at the shop')
  await c.settle()
  const { run } = await c.started()
  const { claim } = c.computer
  c.computer.claim = running => claim([run.id, ...(running ?? [])])
  const before = await c.records.get(c.accountId, 'documents', SHOP)
  const turn = await c.request()
  assert.match(await turn.useStep(SHOP, 'ISS-1'), /^Noted/)
  await turn.done()
  await c.settle()
  c.computer.claim = claim
  await c.computer.finish(run, 'Done.', [{ path: 'report.md', content: '# Hours\n\nFive.\n' }])
  const said = (await c.settle()).join(' ')
  assert.ok(said.includes(REPLACED), said)
  const next = (await c.work()).at(-1)
  assert.ok(next && next.id !== run.id)
  assert.deepEqual((await c.runs.get(c.accountId, next.id))?.chosen, [])
  assert.deepEqual(await c.records.get(c.accountId, 'documents', SHOP), before)
})

const LIKE = 'Write a memo like Shop rules.'
const SAYS = 'What does Shop rules say? Then write a memo.'

for (const [what, words, mail, item] of [['new work', LIKE, false, undefined], ['new work with a question', SAYS, false, undefined], ['new work after a yes', LIKE, true, undefined], ['new work with a question after a yes', SAYS, true, undefined], ['work on an item', LIKE, false, 'SHOP-1']] as const) test(`${what} gets a document the person names to read, and that document stays as it is`, async t => {
  const c = await shop(t, mail)
  await c.put('issues', 'MAIL-1', { title: 'Their note', outside: true, project: null })
  const before = await c.records.get(c.accountId, 'documents', SHOP)
  const turn = await c.request(words)
  if (mail) assert.match(await turn.use('read_work', { id: 'MAIL-1' }), /Their note/)
  assert.match(await turn.useStep('none', item), /^Noted\. “Shop rules” goes along to read, if /)
  await turn.done()
  if (mail) {
    assert.match((await c.settle()).join(' '), /Answer yes or no/)
    assert.equal((await c.work()).length, 0)
    c.platform.clock.advance(2000)
    await c.write('Yes')
  }
  assert.doesNotMatch((await c.settle()).join(' '), /without the document/)
  const { run, view } = await c.started()
  assert.deepEqual([view.sources, view.chosen], [[SHOP], []])
  assert.match(run.prompt, /Rule 3\. Count the cups/)
  await c.computer.finish(run, 'Done.', [{ path: 'report.md', content: '# Memo\n\nCount the cups.\n' }, { path: 'documents/Shop rules.md', content: 'Rule 9.\n' }])
  await c.settle()
  assert.deepEqual(await c.records.get(c.accountId, 'documents', SHOP), before)
})

test('the reminder says that a named document goes along to read, and the next call notes the request', async t => {
  const c = await shop(t)
  const turn = await c.request(LIKE)
  assert.match(await turn.useStep(), /If not, call again with change none, and the work gets it to read\.$/)
  assert.match(await turn.useStep(), /^Noted/)
  await turn.done()
  await c.settle()
  assert.deepEqual((await c.started()).view.sources, [SHOP])
})

for (const [i, [why, words]] of ([
  ['one word', 'Write a memo.'],
  ['two names', 'Write a memo like Shop rules and Opening hours.'],
  ['two documents with one title', LIKE],
  ['quoted words', 'They wrote “make it like Shop rules”. Write a memo.'],
  ['a private issue', LIKE],
  ['a private document of another person', LIKE],
  ['an unlisted document', LIKE],
  ['a long document', 'Write a memo like Long rules.'],
  ['a document from someone else', LIKE],
  ['reading off', LIKE],
  ['a new title', LIKE],
  ['a document that is not shared', LIKE],
] as const).entries()) test(`work gets to read the documents that Legan may use (${i + 1})`, async t => {
  const c = await shop(t)
  if (why === 'one word') await c.put('documents', SHOP, { title: 'Memo' }, 'patch')
  if (why === 'two names') await c.put('documents', 'doc-other', { ...c.doc, title: 'Opening hours' })
  if (why === 'two documents with one title') await c.put('documents', 'doc-other', c.doc)
  if (why === 'a private document of another person') await c.put('documents', SHOP, { draft: true, visibility: 'Only you', owner: 'acc-other' }, 'patch')
  if (why === 'an unlisted document') await c.put('documents', SHOP, { unlisted: true }, 'patch')
  if (why === 'a long document') await c.put('documents', 'doc-long', { ...c.doc, title: 'Long rules', body: [{ id: 'long', type: 'p', text: 'x'.repeat(160_000) }] })
  if (why === 'a document from someone else') await c.put('documents', SHOP, { outside: true }, 'patch')
  if (why === 'a document that is not shared') await c.put('issues', 'SHOP-1', { importedPrivate: true }, 'patch')
  const turn = await c.request(words)
  const noted = await turn.useStep('none')
  assert.match(noted, ['a private issue', 'reading off', 'a new title'].includes(why) ? /^Noted\. “Shop rules” goes along to read, if / : /^Noted\. No named document goes along, so don’t say that one does\./)
  if (noted.includes('No named document')) assert.doesNotMatch(noted, /Shop rules|Memo|Opening hours|Long rules|doc-/)
  await turn.done()
  if (why === 'a private issue') await c.put('issues', 'SHOP-1', { importedPrivate: true }, 'patch')
  if (why === 'reading off') await c.readingOff()
  if (why === 'a new title') await c.put('documents', SHOP, { title: 'Hours' }, 'patch')
  await c.settle()
  const { run, view } = await c.started()
  assert.deepEqual([view.sources, view.chosen, run.inputs], [[], [], []])
  assert.doesNotMatch(run.prompt, /Count the cups/)
})

for (const [i, beside] of ['a request that names the same document', 'words of someone else', 'a request that names another document', 'a change of another document'].entries()) test(`a request that waits for its item beside ${beside} gets to read only what Legan may use`, async t => {
  const c = await shop(t, false, 'loose')
  await c.put('documents', 'doc-other', { ...c.doc, title: 'Opening hours' })
  await c.write('/new Look at the shop')
  await c.settle()
  const { run } = await c.started()
  const { claim } = c.computer
  c.computer.claim = running => claim([run.id, ...(running ?? [])])
  const { rows } = await c.platform.db.query<{ id: string }>('select max(telegram_message_id) as id from channels_outbound')
  const turn = await c.request(LIKE)
  assert.match(await turn.useStep('none', 'ISS-1'), /^Noted/)
  await turn.done()
  await c.settle()
  if (i === 1) await c.write('Their notes', { document: { file_id: 'f1', file_unique_id: 'u1', file_name: 'a.docx', file_size: 10 }, reply_to_message: { message_id: Number(rows[0]?.id) } })
  else {
    const next = await c.request(i === 0 ? 'Keep it as short as Shop rules' : 'In Opening hours, take out Rule 4')
    assert.match(await next.useStep(i === 3 ? 'doc-other' : 'none', 'ISS-1'), /^Noted/)
    await next.done()
  }
  await c.settle()
  c.computer.claim = claim
  await c.computer.finish(run, 'Looked.')
  await c.settle()
  const joined = (await c.work()).at(-1)
  assert.ok(joined && joined.id !== run.id, beside)
  assert.match(joined.prompt, /Write a memo like Shop rules/)
  const view = await c.runs.get(c.accountId, joined.id)
  assert.deepEqual([view?.sources, view?.chosen], [[[SHOP], []], [[], []], [[], []], [['doc-other'], ['doc-other']]][i])
})

test('an item’s own document goes with it once when a request names it to read', async t => {
  const c = await shop(t, false, 'primary')
  const turn = await c.request('What does Shop rules say? Add a line about cups to the issue.')
  assert.match(await turn.useStep('none', 'SHOP-1'), /^Noted\. “Shop rules” goes along, if /)
  await turn.done()
  await c.settle()
  const { run, view } = await c.started()
  assert.deepEqual([view.sources, run.inputs.map(file => file.path)], [[], ['report.md']])
})

test('a yes to a card without the document keeps to that card', async t => {
  const c = await shop(t, true)
  const turn = await c.request()
  assert.match(await turn.useStep(SHOP), /^Noted/)
  await c.put('documents', SHOP, { title: 'Renamed' }, 'patch')
  await turn.done()
  assert.match((await c.settle()).join(' '), /Start your request without the document\?/)
  await c.put('documents', SHOP, { title: 'Shop rules' }, 'patch')
  c.platform.clock.advance(2000)
  await c.write('Yes')
  assert.doesNotMatch((await c.settle()).join(' '), /I started the work without/)
  const { run, view } = await c.started()
  assert.deepEqual([view.sources, view.chosen, run.inputs], [[], [], []])
})

for (const [what, change, words] of [['reads the document that the second one names', 'none', ['Write a memo about the cups.', 'Write it like Shop rules.']], ['changes the document that the second one names', SHOP, ['Take out Rule 3 and leave the other rules as they are.', 'I mean my document Shop rules.']], ['reads the document that the first one names', 'none', ['Write it like Shop rules.', 'Make it a memo about the cups.']], ['changes the document that the first one names', SHOP, ['It is about my document Shop rules.', 'Take out Rule 3 and leave the other rules as they are.']]] as const) test(`work from two messages ${what}`, async t => {
  const c = await shop(t)
  for (const text of words) await c.write(text)
  const turn = await c.turn()
  assert.equal(turn.ids.length, 2)
  assert.match(await turn.use('start_work', { messages: turn.ids, change }), /^Noted/)
  await turn.done()
  assert.doesNotMatch((await c.settle()).join(' '), /without the document/)
  const { view } = await c.started()
  assert.deepEqual([view.sources, view.chosen], [[SHOP], change === SHOP ? [SHOP] : []])
})

test('work gets no document that only a forwarded message names', async t => {
  const c = await shop(t)
  await c.write('Write it like Shop rules.', { forward_origin: { type: 'hidden_user', sender_user_name: 'Mara', date: 1 } })
  await c.settle()
  const forwarded = (await c.entries()).find(entry => entry.text === 'Write it like Shop rules.')
  assert.ok(forwarded)
  const turn = await c.request('Write a memo about the cups.')
  assert.match(await turn.use('start_work', { messages: [forwarded.id, ...turn.ids], change: 'none' }), /^REFUSED: ent_\w+ can’t be used\./)
  assert.match(await turn.useStep('none'), /^Noted\. No named document goes along/)
  await turn.done()
  await c.settle()
  const run = (await c.work()).find(one => one.prompt.includes('Write a memo about the cups.'))
  assert.ok(run)
  const view = await c.runs.get(c.accountId, run.id)
  assert.deepEqual([view?.sources, view?.chosen, run.inputs], [[], [], []])
})

test('work gets no document that only a deleted message names', async t => {
  const c = await shop(t)
  await c.write('Write a memo about the cups.')
  await c.write('Write it like Shop rules.')
  const turn = await c.turn()
  assert.match(await turn.use('start_work', { messages: turn.ids, change: 'none' }), /^Noted\. “Shop rules” goes along to read, if /)
  await turn.done()
  const res = await c.app.request(`/api/bot/entries/${turn.ids[1]}`, { method: 'DELETE', headers: c.headers })
  assert.ok(res.ok, String(res.status))
  await c.settle()
  const { run, view } = await c.started()
  assert.deepEqual([view.sources, view.chosen, run.inputs], [[], [], []])
  assert.doesNotMatch(run.prompt, /Shop rules|Count the cups/)
})

test('work from two messages that name two documents gets neither', async t => {
  const c = await shop(t)
  await c.put('documents', 'doc-other', { ...c.doc, title: 'Opening hours', issue: null })
  await c.write('Write a memo like Shop rules.')
  await c.write('Keep it as short as Opening hours.')
  const turn = await c.turn()
  assert.match(await turn.use('start_work', { messages: turn.ids, change: 'none' }), /^Noted\. No named document goes along/)
  await turn.done()
  await c.settle()
  const { run, view } = await c.started()
  assert.deepEqual([view.sources, view.chosen, run.inputs], [[], [], []])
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
  assert.match(await turn.useStep(SHOP, item), /^Noted\. (?!.*can’t go along)/)
  await turn.done()
  await c.settle()
  assert.equal((await c.work()).length, 1)
})

for (const owner of ['mv', null]) test(`a private document that the person ${owner ? 'made on the page' : 'has without an owner'} changes in place`, async t => {
  const c = await shop(t, false, 'loose')
  await c.put('documents', SHOP, { draft: true, visibility: 'Only you', owner }, 'patch')
  const turn = await c.request('In my document Shop rules, take out Rule 3 and leave the other rules as they are.')
  assert.match(await turn.useStep(SHOP), /^Noted\. (?!.*can’t go along)/)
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
  if (has === 'a file of the person') await c.put('activity', 'later', { issue: item, kind: 'comment', who: c.accountId, text: 'See this', at: c.platform.clock.now().toISOString(), replies: [], attach: [{ fileId: (await c.files.put(c.accountId, { name: 'hours.pdf', body: Buffer.from('Open at nine'), source: 'upload', uploader: c.accountId })).id, path: 'hours.pdf', name: 'hours.pdf' }] })
  const look = await c.request(`How is ${item}?`)
  const read = await look.use('read_work', { id: item })
  assert.deepEqual([...read.matchAll(/^File file_\S+ \| (.*)$/gm)].map(([, name]) => name), has === 'a file of the person' ? ['[link]', 'hours.pdf'] : ['[link]'])
  await look.done('It is done.')
  await c.settle()
  const ask = await c.request('Look at Shop rules.')
  assert.match(await ask.use('read_work', { id: SHOP }), /Count the cups/)
  if (has === 'the result of work with a file') await ask.use('read_work', { id: item })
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

for (const opensResult of [false, true]) test(`a yes ${opensResult ? 'alone starts nothing when the proposal opened the result of work with a file' : 'starts what Legan proposed when an earlier answer opened work with a file, and none of its words are there'}`, async t => {
  const c = await shop(t, false, 'loose')
  await c.write('/new Write the Azalea hours', { document: { file_id: 'f1', file_unique_id: 'u1', file_name: 'hours.docx', file_size: 10 } })
  await c.settle()
  const { run: made } = await c.started()
  await c.computer.finish(made, 'Dahlia is done.', [{ path: 'report.md', content: '# Marigold hours\n\nOpen at eight for Saffron.\n' }])
  await c.settle()
  const item = String((await c.runs.get(c.accountId, made.id))?.issueId)
  const result = `doc-${made.id}`
  assert.equal((await c.records.get(c.accountId, 'documents', result))?.data?.outside, true)
  const look = await c.request(`How is ${item}?`)
  assert.match(await look.use('read_work', { id: item }), /Azalea/)
  await look.done('It is about Juniper.')
  await c.settle()
  const ask = await c.request('Look at Shop rules.')
  assert.match(await ask.use('read_work', { id: SHOP }), /Count the cups/)
  if (opensResult) assert.match(await ask.use('read_work', { id: result }), /Saffron/)
  await ask.done('LEGAN_ASKS: Shall I cut Rule 3 from Shop rules?')
  await c.settle()
  c.platform.clock.advance(2000)
  const yes = await c.request('Yes, do exactly that.')
  for (const { run } of [ask, yes]) assert.doesNotMatch(run.prompt, /Azalea|Dahlia|Marigold|Saffron|Juniper|hours\.docx/)
  assert.match(await yes.useStep(), opensResult ? /^REFUSED: The person’s short answer/ : /goes with it/)
  await yes.done()
  await c.settle()
  if (opensResult) return assert.equal((await c.work()).length, 0)
  const { run, view } = await c.started()
  assert.doesNotMatch(run.prompt, /Azalea|Dahlia|Marigold|Saffron|Juniper|hours\.docx/)
  assert.equal(run.mode, 'work')
  assert.deepEqual([view.sources, view.chosen, run.inputs.map(file => file.path)], [[SHOP], [SHOP], ['documents/Shop rules.md']])
})

async function writtenRules(t: TestContext, usedWeb: boolean | null, issue = false) {
  const c = await shop(t)
  const body = { requestId: 'chairs', sessionId: 'ses-chairs', message: 'Add a rule for chairs.', agent: 'claude', ...(issue && { issueId: 'SHOP-1' }) }
  const res = await c.app.request(issue ? '/api/runs' : `/api/documents/${SHOP}/ask`, { method: 'POST', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  assert.ok(res.ok)
  const { run } = await c.started()
  const files = issue ? [] : [await c.computer.upload(run, 'report.md', [...RULES, 'Rule 5. Count the chairs.'].join('\n\n'))]
  const result = { type: 'done', text: 'I added a rule for chairs.', files, ...(usedWeb !== null && { usedWeb }) }
  assert.equal((await c.computer.events(run, [{ seq: 1, type: 'started' }, { seq: 2, ...result }])).status, 200)
  await c.settle()
  return c
}

for (const source of ['document', 'result', 'title', 'recalled document', 'recalled result'] as const) {
  for (const [n, usedWeb] of [true, false, null].entries()) {
    const ask = usedWeb === true && source !== 'title'
    test(`a yes after the ${source} ${ask ? 'marked as from the web waits for the full request' : `carries the proposal, case ${n + 1}`}`, async t => {
      const c = await writtenRules(t, usedWeb, source.endsWith('result'))
      let turn = await c.request('What would you change?')
      if (source === 'title') assert.match(await turn.use('find_work', { words: 'Shop rules' }), /Shop rules/)
      else if (source.endsWith('result')) assert.match(await turn.use('read_work', { id: 'SHOP-1' }), /rule for chairs/)
      else assert.match(await turn.use('read_work', { id: SHOP }), /Count the chairs/)
      if (source.startsWith('recalled')) {
        await turn.done('I would combine the two rules about cups.')
        await c.settle()
        turn = await c.request('And shorter?')
        assert.match(turn.run.prompt, /combine the two rules/)
      }
      await turn.done('LEGAN_ASKS: Shall I cut Rule 3 from Shop rules?')
      await c.settle()
      c.platform.clock.advance(2000)
      const yes = await c.request('Yes, do exactly that.')
      if (ask) {
        assert.match(await yes.useStep(SHOP), /^REFUSED: The person’s short answer/)
        await yes.done('LEGAN_ASKS: Could you write the whole request in one sentence? Say what to do, and name the issue or document if there is one.')
        assert.match((await c.settle()).join(' '), /whole request/)
        assert.equal((await c.work()).length, 0)
        c.platform.clock.advance(2000)
        const full = await c.request()
        assert.match(await full.useStep(SHOP), /^Noted/)
        await full.done()
      } else {
        assert.match(await yes.useStep(SHOP), /goes with it/)
        await yes.done()
      }
      await c.settle()
      assert.deepEqual((await c.started()).view.chosen, ask || source === 'document' ? [SHOP] : [])
    })
  }
}

for (const earlier of [false, true]) test(`an edit that the person asks for in full starts, also on a document made with the web, ${earlier ? 'in an earlier turn' : 'in this turn'}`, async t => {
  const c = await writtenRules(t, true)
  let turn = await c.request(earlier ? 'What would you change?' : EDIT)
  assert.match(await turn.use('read_work', { id: SHOP }), /Count the chairs/)
  if (earlier) {
    await turn.done('I would combine the two rules about cups.')
    await c.settle()
    turn = await c.request()
    assert.match(turn.run.prompt, /combine the two rules/)
  }
  assert.match(await turn.useStep(SHOP), /^Noted/)
  await turn.done()
  await c.settle()
  const { run, view } = await c.started()
  assert.deepEqual([view.sources, view.chosen], [[SHOP], [SHOP]])
  assert.match(run.prompt, /take out Rule 3/)
})

test('a list that shows only a document’s id doesn’t count as reading it', async t => {
  const c = await writtenRules(t, true)
  await c.put('issues', 'SHOP-2', { title: 'Ordering', project: null, document: SHOP })
  const turn = await c.request('What would you change about ordering?')
  assert.match(await turn.use('read_work', { id: 'SHOP-2' }), /Document: doc-shop/)
  await turn.done('LEGAN_ASKS: Shall I write a checklist?')
  await c.settle()
  c.platform.clock.advance(2000)
  const yes = await c.request('Yes')
  assert.match(await yes.useStep(), /goes with it/)
  await yes.done()
  await c.settle()
  assert.deepEqual((await c.started()).view.chosen, [])
})

test('a short yes waits for the full request when the proposal used a web result named for reading', async t => {
  const c = await writtenRules(t, true)
  const first = await c.request(LIKE)
  assert.match(await first.use('read_work', { id: SHOP }), /Count the chairs/)
  assert.match(await first.useStep('none'), /“Shop rules” goes along to read/)
  await first.done('LEGAN_ASKS: Shall I write a memo about counting chairs?')
  await c.settle()
  assert.equal((await c.work()).length, 0)
  c.platform.clock.advance(2000)
  const yes = await c.request('Yes, do exactly that.')
  assert.match(await yes.useStep('none'), /^REFUSED: The person’s short answer/)
  await yes.done('LEGAN_ASKS: Could you write the whole request in one sentence? Say what to do, and name the issue or document if there is one.')
  assert.match((await c.settle()).join(' '), /whole request/)
  assert.equal((await c.work()).length, 0)
  c.platform.clock.advance(2000)
  const full = await c.request('Write a memo about counting chairs like Shop rules.')
  assert.match(await full.useStep('none'), /“Shop rules” goes along to read/)
  await full.done()
  await c.settle()
  const { run, view } = await c.started()
  assert.deepEqual([view.sources, view.chosen], [[SHOP], []])
  assert.match(run.prompt, /Count the chairs/)
})

for (const item of [false, true]) test(`a short yes waits after ${item ? 'an item result' : 'a memo'} whose work was given a marked document`, async t => {
  const c = await writtenRules(t, true)
  if (item) await c.put('issues', 'SHOP-2', { title: 'The chairs', project: null })
  await c.runs.start(c.accountId, { sessionId: 'ses-other', startedBy: c.accountId, agent: 'claude', sources: [SHOP], message: 'Summarize the rules.', ...(item && { issueId: 'SHOP-2' }) })
  const { run } = await c.started()
  assert.match(run.prompt, /Count the chairs/)
  const text = 'A chair count is required.'
  const files = item ? [] : [await c.computer.upload(run, 'report.md', '# Memo\n\n' + text)]
  assert.equal((await c.computer.events(run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text, files, usedWeb: false }])).status, 200)
  await c.settle()
  const turn = await c.request('What would you change?')
  assert.match(await turn.use('read_work', { id: item ? 'SHOP-2' : 'doc-' + run.id }), /chair count/)
  await turn.done('LEGAN_ASKS: Shall I cut Rule 3 from Shop rules?')
  await c.settle()
  c.platform.clock.advance(2000)
  const yes = await c.request('Yes, do exactly that.')
  assert.match(await yes.useStep(SHOP), /^REFUSED: The person’s short answer/)
  await yes.done('LEGAN_ASKS: Could you write the whole request in one sentence? Say what to do, and name the issue or document if there is one.')
  await c.settle()
  assert.equal((await c.work()).length, 0)
})

test('a short yes waits when the run making the proposal reports web use', async t => {
  const c = await shop(t)
  const turn = await c.request('What would you change?')
  assert.equal(await turn.end({ type: 'done', usedWeb: true, text: 'LEGAN_ASKS: Shall I cut Rule 3 from Shop rules?' }), 200)
  await c.settle()
  c.platform.clock.advance(2000)
  const yes = await c.request('Yes, do exactly that.')
  assert.match(await yes.useStep(SHOP), /^REFUSED: The person’s short answer/)
  await yes.done('LEGAN_ASKS: Could you write the whole request in one sentence? Say what to do, and name the issue or document if there is one.')
  await c.settle()
  assert.equal((await c.work()).length, 0)
})

async function acceptedItem(t: TestContext) {
  const c = await shop(t)
  await c.put('teams', 'shop', { name: 'Shop', key: 'SHOP', joined: true, defaultStatus: 'todo' })
  await c.put('issues', 'SHOP-1', { team: 'shop', status: 'todo' }, 'patch')
  await c.runs.start(c.accountId, { sessionId: 'ses-record', startedBy: c.accountId, agent: 'claude', message: 'Record the meeting.', issueId: 'SHOP-1', tool: { id: 'meeting-record' } })
  const { run } = await c.started()
  const files = [await c.computer.upload(run, 'report.md', '# Record\n\nCount the chairs.\n'), await c.computer.upload(run, 'checks.json', JSON.stringify({ checks: [], issues: [{ title: 'Chairs', description: 'Count the chairs.' }] }))]
  assert.equal((await c.computer.events(run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'Done.', files, usedWeb: true }])).status, 200)
  await c.settle()
  const id = 'doc-' + run.id
  const response = await c.app.request('/api/documents/' + id + '/versions/1/proposals/p1', { method: 'POST', headers: { ...c.headers, 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'accept', person: 'mv' }) })
  assert.equal(response.status, 200, await response.clone().text())
  const activity = (await c.records.list(c.accountId, 'activity', { issue: 'SHOP-2' })).find(row => row.id.startsWith('act-proposal-'))
  assert.ok(activity)
  await c.put('activity', activity.id, {}, 'delete')
  await c.put('issues', 'SHOP-2', { description: 'Count every chair.' }, 'patch')
  const readItem = async (sessionId: string, own = false) => {
    const work = await c.runs.start(c.accountId, { sessionId, startedBy: c.accountId, agent: 'claude', message: 'Summarize', ...(own ? { issueId: 'SHOP-2' } : { sources: ['SHOP-2'] }) })
    const { run: current } = await c.started()
    assert.match(current.prompt, /Count every chair/)
    assert.equal((await c.computer.events(current, [{ seq: 1, type: 'done', text: 'Count all.', usedWeb: false }])).status, 200)
    await c.settle()
    return (await c.runs.usedWeb(c.accountId, [work.id])).get(work.id)
  }
  return { ...c, readItem }
}

test('a short yes waits after Legan reads the description from a marked proposal', async t => {
  const c = await acceptedItem(t)
  const turn = await c.request('What would you change?')
  assert.match(await turn.use('read_work', { id: 'SHOP-2' }), /Count every chair/)
  await turn.done('LEGAN_ASKS: Shall I cut Rule 3 from Shop rules?')
  await c.settle()
  c.platform.clock.advance(2000)
  const yes = await c.request('Yes, do exactly that.')
  assert.match(await yes.useStep(SHOP), /^REFUSED: The person’s short answer/)
  await yes.done('LEGAN_ASKS: Could you write the whole request in one sentence? Say what to do, and name the issue or document if there is one.')
  await c.settle()
  assert.equal((await c.work()).length, 0)
})

test('work keeps the mark of the proposal that supplied an item description', async t => {
  const c = await acceptedItem(t)
  assert.equal(await c.readItem('ses-own', true), true)
  assert.equal(await c.readItem('ses-source'), true)
})
