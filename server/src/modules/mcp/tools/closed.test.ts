import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MISSING } from '../scope.ts'
import { deskOf, factOf, issue, partsOf, readsOf } from '../testing/office.ts'

type Data = Record<string, unknown>

const NOWHERE = 'file_01KDVDNA0000000000000000AA'
const page = (title: string, more: Data = {}): Data => ({ title, owner: 'mv', visibility: 'Workspace', body: [], ...more })
const listed = (fileId: string, more: Data = {}) => ({ id: fileId, fileId, name: 'note.txt', kind: 'txt', size: 1, addedAt: '2026-12-01', addedBy: 'mv', usedByLegan: true, ...more })

test('a document does not name its project or its issue to someone who may not open them', async t => {
  const { c, owner, place, put, connect } = await deskOf(t)
  const member = await c.join(owner, await c.person('Workshop'))
  const { use } = await connect(member)
  await put(place, [
    ['issues', 'A-1', issue('Open')], ['issues', 'A-2', issue('Shut', { team: 'quiet' })],
    ['documents', 'd-1', page('One', { project: 'launch', issue: 'A-1' })],
    ['documents', 'd-2', page('Two', { project: 'hidden', issue: 'A-2', access: [{ person: member.person, role: 'Can view' }] })],
  ])
  const placesOf = async (who: typeof use) => readsOf(await who('read', { ids: ['d-1', 'd-2'] })).map(one => [one['title'], one['project'], one['issue']])
  assert.deepEqual(await placesOf((await connect(owner)).use), [['One', 'launch', 'A-1'], ['Two', 'hidden', 'A-2']])
  assert.deepEqual(await placesOf(use), [['One', 'launch', 'A-1'], ['Two', undefined, undefined]])
})

test('what belongs to a private issue stays out of the issue that got its number since', async t => {
  const { c, owner, place, put, drop, say, connect } = await deskOf(t)
  await put(place, [['issues', 'A-1', issue('Pay', { importedPrivate: true })], ['documents', 'before', page('Before', { issue: 'A-1' })]])
  await say(place, 'c-before', { issue: 'A-1', who: 'mv', text: 'Before' })
  c.clock.advance(1_000)
  await drop(place, 'issues', 'A-1')
  await put(place, [['issues', 'A-1', issue('Lunch')], ['documents', 'after', page('After', { issue: 'A-1' })]])
  await say(place, 'c-after', { issue: 'A-1', who: 'mv', text: 'After' })
  const sent = await (await connect(owner)).use('read', { ids: ['A-1'] })
  assert.deepEqual([...partsOf(sent, 'document'), ...partsOf(sent, 'comment')].map(({ id }) => id), ['after', 'c-after'])
  assert.doesNotMatch(JSON.stringify(sent), /[Bb]efore/)
})

test('a file is listed and read only where it is there and open to Legan, in comments and replies too', async t => {
  const { c, owner, place, put, upload, connect } = await deskOf(t)
  const [shown, shut, replied] = [await upload(place, 'note.txt', 'One'), await upload(place, 'note.txt', 'Two'), await upload(place, 'note.txt', 'Three')]
  await put(place, [
    ['projects', 'p-1', { name: 'Plan', status: 'active', team: 'crew', files: [listed(shown), listed(shut, { closed: true }), listed(NOWHERE)] }],
    ['issues', 'A-1', issue('Desk', { files: [{ fileId: NOWHERE, name: 'gone.txt' }] })],
    ['activity', 'c-1', { kind: 'comment', issue: 'A-1', who: 'mv', text: 'Here.', at: '2026-12-01', attach: [], replies: [{ id: 'r-1', who: 'mv', text: 'And here.', time: '', attach: [{ fileId: replied, name: 'note.txt' }, { fileId: NOWHERE, name: 'gone.txt' }] }] }],
  ])
  await c.join(owner, await c.person('Workshop'))
  const { use } = await connect(owner)
  const sent = await use('read', { ids: ['p-1', 'A-1'] })
  assert.deepEqual(partsOf(sent, 'file').map(({ id }) => id), [shown, replied])
  assert.deepEqual(partsOf(await use('read', { ids: [replied] }), 'text').map(({ text }) => text), ['Three'])
  assert.equal((await use('read', { ids: [shut] })).content[0].text, `${shut}: ${MISSING}\n`)
})

test('a comment that changed between two pages asks for a new start', async t => {
  const { owner, place, put, say, patch, connect } = await deskOf(t)
  await put(place, [['issues', 'A-1', issue('Desk')]])
  await say(place, 'c-1', { issue: 'A-1', who: 'mv', text: 'word '.repeat(12_000) })
  const { use } = await connect(owner)
  const from = readsOf(await use('read', { ids: ['A-1'] }))[0]?.from
  assert.ok(from)
  assert.ok(readsOf(await use('read', { ids: ['A-1', 'A-1'], from }))[0]?.parts.length)
  await patch(place, 'activity', 'c-1', { text: 'other '.repeat(12_000) })
  const again = await use('read', { ids: ['A-1'], from })
  assert.deepEqual([again.isError, again.content[0].text], [true, 'This has changed, or it has no such place. Read it again from the start.'])
})

const SLIDES = [
  { id: 'a', layout: 'chart', title: 'Sales', body: 'Up', notes: 'Slowly', source: 'The books', chart: { label: 'Revenue', unit: 'EUR', series: [{ label: 'Q1', value: 12 }, { label: 'Q2', value: 34.5 }] } },
  { id: 'b', layout: 'twoColumn', title: 'Two ways', body: '', notes: '', source: '', columns: [{ heading: 'Left', text: 'Buy' }, { heading: 'Right', text: 'Rent' }] },
  { id: 'c', layout: 'table', title: 'Prices', body: '', notes: '', source: '', table: { columns: ['What', 'Price'], rows: [['Desk', '90']] } },
  { id: 'd', layout: 'action', title: 'Next', body: 'Call', notes: '', source: '', chart: { label: 'Left over', unit: '', series: [{ label: 'Q1', value: 7 }] } },
  { id: 'e', layout: 'chart', title: 'Later', body: '', notes: '', source: '', chart: { label: 'Nothing yet', unit: '', series: [] } },
] as const

test('a slide gives its numbers, columns, table, source and notes, in an old deck and in a new one', async t => {
  const { owner, place, put, decks, connect } = await deskOf(t)
  const design = await decks.fromSlides(place, 'd-2', { name: 'Year', slides: SLIDES.slice(0, 3) } as unknown as Parameters<typeof decks.fromSlides>[2])
  assert.ok(design)
  await put(place, [['documents', 'd-1', page('Year', { kind: 'deck', slides: SLIDES })], ['documents', 'd-2', page('Year', { kind: 'deck', design })]])
  const { use } = await connect(owner)
  assert.deepEqual(partsOf(await use('read', { ids: ['d-1'] }), 'slide').map(({ text }) => text), [
    'Sales\n\nUp\n\nRevenue | EUR\nQ1 | 12\nQ2 | 34.5\n\nSource: The books\n\nNotes: Slowly',
    'Two ways\n\nLeft\nBuy\n\nRight\nRent',
    'Prices\n\nWhat | Price\nDesk | 90',
    'Next\n\nCall',
    'Later',
  ])
  const slides = partsOf(await use('read', { ids: ['d-2'] }), 'slide')
  assert.deepEqual(slides.map(({ n }) => n), [1, 2, 3])
  for (const [n, words] of [['Sales', 'Slowly'], ['Two ways', 'Buy', 'Rent'], ['Prices', 'Desk', '90']].entries()) for (const word of words) assert.ok(slides[n]?.text.includes(word), `${word} in ${slides[n]?.text}`)
})

for (const [name, read, note, parts] of [
  ['is still being read', { status: 'waiting', lines: [], truncated: false, reading: true }, /still reading/, 0],
  ['has no text', { status: 'done', lines: [], truncated: false }, /no text/, 0],
  ['is damaged', { status: 'done', lines: [{ text: 'One' }], truncated: false, damaged: true }, /only a part/, 1],
  ['is too long to keep', { status: 'done', lines: [{ text: 'One' }], truncated: true }, /only a part/, 1],
  ['was read whole', { status: 'done', lines: [{ text: 'One' }], truncated: false }, null, 1],
] as const) {
  test(`a file that ${name} says ${note ? 'so' : 'nothing more'}`, async t => {
    const { owner, place, put, upload, connect } = await deskOf(t, { fileText: async () => ({ ...read, lines: [...read.lines] }) as never })
    const id = await upload(place, 'note.txt', 'One')
    await put(place, [['issues', 'A-1', issue('Desk', { files: [{ fileId: id, name: 'note.txt' }] })]])
    const sent = await (await connect(owner)).use('read', { ids: [id] })
    assert.equal(partsOf(sent, 'text').length, parts)
    const said = readsOf(sent)[0]?.['note']
    if (note) assert.match(String(said), note)
    else assert.equal(said, undefined)
  })
}

test('one call asks the database over one connection', async t => {
  const { owner, place, put, say, run, upload, connect, secondOf } = await deskOf(t)
  const id = await upload(place, 'note.txt', 'One')
  await put(place, [['issues', 'A-1', issue('Desk', { project: 'launch', files: [{ fileId: id, name: 'note.txt' }] })], ['documents', 'd-1', page('Page', { issue: 'A-1', project: 'launch' })]])
  await say(place, 'c-1', { issue: 'A-1', who: 'legan', text: 'Done.', run: await run('s-1', { issueId: 'A-1' }) })
  for (const { use } of [await connect(owner), await connect(owner, { projects: ['launch'] })]) {
    assert.deepEqual(await secondOf(async () => assert.ok(Number(factOf(await use('find'))['total']) > 2)), [])
    assert.deepEqual(await secondOf(async () => assert.equal(readsOf(await use('read', { ids: ['A-1', 'launch', 'd-1', id] })).filter(one => one['missing']).length, 0)), [])
  }
})
