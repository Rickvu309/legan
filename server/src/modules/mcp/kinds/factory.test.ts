import assert from 'node:assert/strict'
import { test } from 'node:test'
import { endRun } from '../../runs/testing/turns.ts'
import { MISSING } from '../scope.ts'
import { AT, CRITERIA, evidence, factoryDesk, words } from '../testing/factoryDesk.ts'
import { factOf, idsOf, itemsOf, readsOf, type Shown } from '../testing/office.ts'
import { NO_CASES } from './cases.ts'

type Data = Record<string, unknown>

const OFF = 'The software factory is off. Turn it on in Settings, Software factory, then try again.'
const KINDS = ['requirement', 'blueprint', 'work_order', 'attempt', 'review', 'delivery']
const partsIn = ({ parts }: Shown, part: string) => parts.filter(one => one.part === part)
const textsIn = (shown: Shown, part: string) => partsIn(shown, part).map(({ text }) => text)
const linksIn = (shown: Shown, part: string) => partsIn(shown, part).map(({ id }) => id)

test('a requirement, a blueprint and a work order are read by key with their text, criteria, links, version, mark and stage', async t => {
  const { plan, readOne, page } = await factoryDesk(t)
  const { requirement, blueprint, order } = await plan('launch')
  const [asked, drawn, cut] = [await readOne('REQ-1'), await readOne('bp-1'), await readOne('WO-1')]
  assert.deepEqual([asked, drawn, cut].map(one => [one['kind'], one['record'], one['status']]), [['requirement', requirement.id, 'revision 1'], ['blueprint', blueprint.id, 'approved, revision 1'], ['work_order', order.id, 'draft']])
  for (const one of [asked, drawn, cut]) {
    assert.match(textsIn(one, 'text').join(), /Remind the client\./)
    assert.ok(one['mark'] && one.rev > 0 && one.parts.every(({ outside }) => !outside) && !one['outside'], String(one['kind']))
    assert.deepEqual((one['project'] as Data)['id'], 'launch')
  }
  for (const one of [asked, cut]) assert.deepEqual(textsIn(one, 'criterion'), CRITERIA.map(({ id, text }) => `${text}\nId: ${id}`))
  assert.deepEqual([linksIn(drawn, 'requirement'), linksIn(cut, 'blueprint'), linksIn(cut, 'requirement'), textsIn(cut, 'out_of_scope')], [['REQ-1'], ['BP-1'], ['REQ-1'], ['The letter.']])
  assert.deepEqual([partsIn(cut, 'blueprint')[0]?.['status'], (await readOne(order.id))['record']], ['revision 1', order.id])
  await page(`/work-orders/${order.id}/ready`, {})
  assert.equal((await readOne('WO-1'))['status'], 'ready')
})

test('a work order says in the words of the page why it can’t start, and says nothing when it can', async t => {
  const { c, owner, place, plan, readOne, page } = await factoryDesk(t)
  const { order } = await plan('launch')
  const { order: first } = await plan('launch')
  const why = async () => (await readOne(order.key))['cannot_start']
  const said = async () => (await c.visit(owner, 'POST', `/factory/work-orders/${order.id}/attempts`, { requestId: 'go', pick: { source: 'a1/1', machine: 'm1', model: null } })).body.error.message
  assert.equal(await why(), 'Mark WO-1 ready before you build it.')
  assert.equal(await why(), await said())
  await page(`/work-orders/${order.id}/ready`, {})
  assert.equal(await why(), undefined)
  await page(`/work-orders/${order.id}/links`, { blockedBy: [first.id] })
  assert.equal(await why(), 'WO-1 waits for WO-2 to be merged.')
  assert.equal(await why(), await said())
  assert.deepEqual(linksIn(await readOne('WO-1'), 'blocker'), ['WO-2'])
  c.platform.mayBuild(place, false)
  assert.equal(await why(), 'Building isn’t open for your account yet.')
})

test('an attempt is read with its state, question, checks, changed files and what is not proved', async t => {
  const { c, plan, build, chat, readOne } = await factoryDesk(t)
  const { order } = await plan('launch')
  await build('launch', order, { shown: evidence({ files: [{ path: 'src/remind.ts', change: 'added', added: 12, removed: 0 }, { path: 'logo.png', change: 'modified', added: null, removed: null }] }) })
  const shown = await readOne('WO-1:1')
  assert.deepEqual([shown['base'], shown['commit']], ['a'.repeat(40), 'b'.repeat(40)])
  assert.deepEqual([shown['status'], linksIn(shown, 'work order'), textsIn(shown, 'summary'), textsIn(shown, 'question')], ['done', ['WO-1'], ['Added the reminder.'], []])
  assert.deepEqual(partsIn(shown, 'check').map(({ status, text }) => [status, text.split('\n')[0]]), [['passed', 'Unit tests'], ['not_run', 'Lint']])
  assert.deepEqual(textsIn(shown, 'files'), ['added src/remind.ts +12 -0\nmodified logo.png'])
  assert.deepEqual(partsIn(shown, 'not_proved').map(one => one['kind']), ['check', 'unseen', 'changes', 'criterion', 'criterion'])
  assert.deepEqual(textsIn(shown, 'not_proved').slice(-3), ['Legan doesn’t hold the whole change.', ...CRITERIA.map(({ text }) => `Not judged: ${text}`)])

  const { order: asking } = await plan('launch')
  await build('launch', asking, { state: 'waiting_input', shown: null, session: 'ses-build' })
  const run = await chat('ses-build')
  await endRun(c.db, run, { state: 'waiting_input', question: 'Which day?', work: { action: 'build', order: asking.id, attempt: 1 } })
  const waiting = await readOne('WO-2:1')
  assert.deepEqual([waiting['status'], textsIn(waiting, 'question')], ['waiting_input', ['Which day?']])
})

test('a review tells its decision and verdicts, and a delivery the address of its pull request', async t => {
  const { plan, build, finish, readOne } = await factoryDesk(t)
  const { order } = await plan('launch')
  await build('launch', order)
  const { review, delivery } = await finish(order, 'launch')
  const [judged, sent, built, done] = [await readOne(review), await readOne(delivery), await readOne('WO-1:1'), await readOne('WO-1')]
  assert.deepEqual([judged['status'], textsIn(judged, 'note'), partsIn(judged, 'criterion').map(({ verdict }) => verdict)], ['accepted', ['Looks right.'], ['met', 'unclear']])
  assert.deepEqual([linksIn(judged, 'work order'), linksIn(judged, 'attempt'), textsIn(judged, 'not_proved')], [['WO-1'], ['WO-1:1'], [`Unclear: ${CRITERIA[1]!.text}`]])
  assert.deepEqual([sent['status'], sent['pull_request'], sent['pull_request_state']], ['delivered', { text: 'https://github.com/kestrel/client-portal/pull/launch', outside: true }, 'open'])
  assert.deepEqual([linksIn(built, 'review'), linksIn(done, 'latest delivery'), linksIn(done, 'accepted attempt')], [[review], [delivery], ['WO-1:1']])
  assert.deepEqual(partsIn(built, 'criterion').map(({ verdict }) => verdict), ['met', 'unclear'])
})

for (const [name, line] of [['plain lines', '+const reminder = later(client)\n'], ['lines that grow when they are packed', '+"\\"\t"\\\n']] as const) {
  test(`a patch of ${name} comes whole in pages with a cursor and the total`, async t => {
    const { plan, build, upload, readOne, full: { use } } = await factoryDesk(t)
    const { order } = await plan('launch')
    const patch = Array.from({ length: Math.ceil(60_000 / line.length) }, (_, n) => `${n} đ${line}`).join('')
    await build('launch', order, { shown: evidence({ patch: await upload(patch) }) })
    let from = /from "(patch\.[^"]+)"/.exec(String((await readOne('WO-1:1'))['change']))?.[1]
    const [pages, sizes]: [Data[], number[]] = [[], []]
    let whole = ''
    while (from) {
      const sent = await use('read', { ids: ['WO-1:1'], from })
      const [, text = ''] = /<<outside \w+>>\n([^]*)\n<<end of outside/.exec(sent.content[0].text) ?? []
      sizes.push(text.length)
      assert.ok(sent.content[0].text.length + JSON.stringify(sent.structuredContent).length <= 40_000)
      whole += text
      const [one] = readsOf(sent)
      assert.deepEqual([one!['text'], one!['outside']], [text, true])
      pages.push(one!)
      from = one!.from
    }
    assert.equal(whole, patch)
    assert.deepEqual(pages.map(one => [one['page'], one['pages'], one['characters']]), pages.map((_, n) => [n + 1, pages.length, patch.length]))
    assert.ok(sizes.every(size => size <= 16_000))
    if (name === 'plain lines') assert.ok(sizes.slice(0, -1).every(size => size > 15_990), sizes.join())
  })
}

test('a cursor of an earlier change is refused once the change is another one', async t => {
  const { plan, build, upload, save, full } = await factoryDesk(t)
  const { order } = await plan('launch')
  const patch = await upload('+one\n')
  const attempt = await build('launch', order, { shown: evidence({ patch }) })
  await save('patch', 'workAttempts', attempt, { evidence: evidence({ patch: await upload('+two\n') }) })
  for (const from of [`patch.1.${patch}`, 'patch.9.x']) assert.equal((await full.use('read', { ids: ['WO-1:1'], from })).isError, true, from)
})

test('find lists every kind of the Factory by words, status, project and key', async t => {
  const { plan, build, finish, full } = await factoryDesk(t)
  for (const project of ['launch', 'later']) {
    const { order } = await plan(project)
    await build(project, order)
    await finish(order, project)
  }
  const found = async (given: Data) => idsOf(await full.use('find', given)).toSorted()
  const both = { requirement: ['REQ-1', 'REQ-2'], blueprint: ['BP-1', 'BP-2'], work_order: ['WO-1', 'WO-2'], attempt: ['WO-1:1', 'WO-2:1'], review: ['rvw_later', 'rvw_launch'].toSorted(), delivery: ['dlv_later', 'dlv_launch'].toSorted() }
  for (const [kind, ids] of Object.entries(both)) {
    assert.deepEqual(await found({ kind }), ids, kind)
    assert.equal((await found({ kind, project: 'The later' })).length, 1, kind)
  }
  assert.deepEqual([await found({ kind: 'blueprint', status: 'approved' }), await found({ kind: 'work_order', status: 'delivered', words: 'later' })], [['BP-1', 'BP-2'], ['WO-2']])
  assert.deepEqual(await found({ kind: 'delivery', words: 'pull/launch' }), ['dlv_launch'])
  assert.deepEqual(idsOf(await full.use('find', { words: 'wo-2' }))[0], 'WO-2')
})

test('a connection of one project finds and reads nothing of another one, and what is outside answers like what is missing', async t => {
  const { plan, build, finish, save, near, readOne } = await factoryDesk(t)
  const made: Record<string, Awaited<ReturnType<typeof plan>>> = {}
  for (const project of ['launch', 'later']) {
    made[project] = await plan(project)
    await build(project, made[project].order)
    await finish(made[project].order, project)
  }
  for (const kind of KINDS) {
    const sent = await near.use('find', { kind })
    assert.equal(factOf(sent)['total'], 1, kind)
    assert.doesNotMatch(JSON.stringify(sent), /later/, kind)
  }
  const { requirement, blueprint, order } = made['later']!
  const [outside, nowhere] = [['REQ-2', 'BP-2', 'WO-2', 'WO-2:1', requirement.id, blueprint.id, order.id, 'rvw_later', 'dlv_later'], ['REQ-9', 'BP-9', 'WO-9', 'WO-9:1', 'rqm_none', 'bpr_none', 'wor_none', 'rvw_none', 'dlv_none']]
  for (const [n, id] of outside.entries()) {
    const [one, other] = [await near.use('read', { ids: [id] }), await near.use('read', { ids: [nowhere[n]!] })]
    assert.equal(one.content[0].text.trim(), `${id}: ${MISSING}`)
    assert.equal(JSON.stringify(one).replaceAll(id, ''), JSON.stringify(other).replaceAll(nowhere[n]!, ''))
  }
  await save('patch', 'workOrders', made['launch']!.order.id, { parent: order.id, blockedBy: [order.id], pins: { blueprint: { id: blueprint.id, revision: 1 }, requirements: [{ id: requirement.id, revision: 1 }], at: '2026-12-10T08:00:00.000Z' } })
  assert.deepEqual([linksIn(await readOne('WO-1'), 'parent'), linksIn(await readOne('WO-1'), 'blueprint')], [['WO-2'], ['BP-2']])
  const seen = await near.use('read', { ids: ['WO-1'] })
  assert.equal(seen.isError, undefined)
  assert.doesNotMatch(JSON.stringify(seen), /later|WO-2|BP-2|REQ-2/)
  assert.ok(![order.id, blueprint.id, requirement.id].some(id => JSON.stringify(seen).includes(id)))
})

test('a key that an open issue has too gives the issue, and the hit of the Factory then carries the id of its record', async t => {
  const { plan, put, place, full, readOne } = await factoryDesk(t)
  const { order } = await plan('launch')
  await put(place, [['issues', 'WO-1', { title: 'An issue', team: null, status: 'todo', project: null, labels: [] }]])
  assert.equal((await readOne('WO-1'))['kind'], 'issue')
  assert.deepEqual(idsOf(await full.use('find', { kind: 'work_order' })), [order.id])
  assert.equal((await readOne(order.id))['kind'], 'work_order')
})

test('the text of the person is not marked; what agents, feedback, a computer or GitHub wrote is', async t => {
  const { plan, save, build, finish, full, readOne } = await factoryDesk(t)
  const { requirement, blueprint, order } = await plan('launch')
  await build('launch', order, { shown: evidence({ checks: [{ name: 'Unit tests', command: 'npm test', status: 'failed', exitCode: 1, durationMs: 1, log: null }] }) })
  await save('patch', 'workAttempts', `${order.id}:1`, { error: 'It stopped.' })
  const { review, delivery } = await finish(order, 'launch')
  const marked = (shown: Shown, part: string) => [...new Set(partsIn(shown, part).map(({ outside }) => outside))]
  const [built, judged, sent, own] = [await readOne('WO-1:1'), await readOne(review), await readOne(delivery), await readOne('WO-1')]
  assert.deepEqual(['summary', 'error', 'check', 'not_proved', 'files'].map(part => marked(built, part)), Array.from({ length: 5 }, () => [true]))
  assert.deepEqual([built['outside'], marked(built, 'criterion'), marked(judged, 'criterion'), marked(judged, 'note')], [false, [false], [false], [false]])
  assert.deepEqual([sent['title'], sent['outside'], own['outside'], marked(own, 'text'), marked(own, 'out_of_scope'), marked(own, 'requirement'), own['repository']], ['Pull request of launch', true, false, [false], [false], [false], 'github.com/kestrel/client-portal'])
  assert.equal(itemsOf(await full.use('find', { kind: 'work_order' }))[0]?.['outside'], false)

  await save('patch', 'workReviews', review, { agent: { id: 'cnn_a', name: 'Stand-in' } })
  assert.deepEqual([marked(await readOne(review), 'note'), partsIn(await readOne('WO-1:1'), 'criterion').map(({ outside }) => outside)], [[true], [false, true]])
  await save('patch', 'requirements', requirement.id, { outside: true })
  await save('patch', 'workOrders', order.id, { agentWords: 'Stand-in' })
  await save('put', 'feedback', 'fbk_a', { id: 'fbk_a', project: 'launch', requirements: [], workOrders: [], text: 'Slow.' })
  assert.equal((await readOne('BP-1'))['outside'], false)
  await save('put', 'factorySuggestions', 'fsg_a', { id: 'fsg_a', project: 'launch', session: 'ses-one', run: 'run_a', kind: 'blueprint', of: blueprint.id, why: '', state: 'accepted', changes: [{ id: 'one', state: 'accepted' }], record: null, made: null, at: AT, updatedAt: AT, decidedAt: AT })
  for (const [id, part] of [['REQ-1', 'criterion'], ['BP-1', 'text'], ['WO-1', 'out_of_scope']] as const) {
    const shown = await readOne(id)
    assert.deepEqual([shown['outside'], marked(shown, part)], [true, [true]], id)
  }
  assert.deepEqual([(await readOne('WO-1:1'))['outside'], itemsOf(await full.use('find', { kind: 'requirement' }))[0]?.['outside']], [true, true])
})

test('a requirement or a work order that came from feedback is marked', async t => {
  const { plan, save, readOne } = await factoryDesk(t)
  const { requirement, order } = await plan('launch')
  await save('put', 'feedback', 'fbk_a', { id: 'fbk_a', project: 'launch', requirements: [requirement.id], workOrders: [order.id], text: 'Slow.' })
  assert.deepEqual([(await readOne('REQ-1'))['outside'], (await readOne('WO-1'))['outside'], (await readOne('BP-1'))['outside']], [true, true, false])
})

test('the id of a criterion stays with its text inside the marks', async t => {
  const { page, save, full } = await factoryDesk(t)
  const { requirement } = await page('/requirements', { project: 'launch', title: 'One', body: [], criteria: [{ id: 'words of somebody else', text: 'x' }] })
  await save('patch', 'requirements', requirement.id, { outside: true })
  const sent = await full.use('read', { ids: ['REQ-1'] })
  assert.match(sent.content[0].text, /words of somebody else/)
  assert.doesNotMatch(sent.content[0].text.replace(/<<outside (\w+)>>[^]*?<<end of outside \1>>/g, ''), /words of somebody else/)
})

test('why a work order can’t start names no order that is not open to the connection', async t => {
  const { plan, page, save, near, readOne } = await factoryDesk(t)
  const [{ order }, { order: other }, { order: beside }] = [await plan('launch'), await plan('later'), await plan('launch')]
  await page(`/work-orders/${order.id}/ready`, {})
  await save('patch', 'workOrders', order.id, { blockedBy: [other.id] })
  assert.equal((await readOne('WO-1'))['cannot_start'], 'WO-1 waits for WO-2 to be merged.')
  const sent = await near.use('read', { ids: ['WO-1'] })
  assert.doesNotMatch(JSON.stringify(sent), /WO-2|later/)
  const hidden = readsOf(sent)[0]?.['cannot_start']
  assert.match(String(hidden), /a work order that is gone or not open to this connection/)
  await save('patch', 'workOrders', order.id, { blockedBy: ['wor_none'] })
  assert.equal(readsOf(await near.use('read', { ids: ['WO-1'] }))[0]?.['cannot_start'], hidden)
  await save('patch', 'workOrders', order.id, { blockedBy: [beside.id] })
  assert.equal(readsOf(await near.use('read', { ids: ['WO-1'] }))[0]?.['cannot_start'], 'WO-1 waits for WO-3 to be merged.')
})

test('a text leaves out the issue of another project, says so, and then does not count as sent', async t => {
  const { c, page, put, place, near, full, served, readOne, textMark } = await factoryDesk(t)
  await put(place, [['issues', 'A-1', { title: 'Near', team: null, status: 'todo', project: 'launch', labels: [] }], ['issues', 'A-2', { title: 'Far', team: null, status: 'todo', project: 'later', labels: [] }]])
  const { requirement } = await page('/requirements', { project: 'launch', title: 'One', body: [{ id: 'b0', type: 'p', text: 'Words' }, { id: 'b1', type: 'issue', ref: 'A-1' }, { id: 'b2', type: 'issue', ref: 'A-2' }] })
  const [all, some] = [await readOne('REQ-1'), await readOne('REQ-1', undefined, near)]
  assert.match(textsIn(all, 'text').join(), /A-1[^]*A-2/)
  assert.match(textsIn(some, 'text').join(), /Words[^]*A-1/)
  assert.doesNotMatch(JSON.stringify(some), /A-2/)
  assert.deepEqual([all['note'], some['note']], [undefined, 'A part of this text names a record that is gone or not open to this connection, so that part was left out.'])
  const now = await textMark('requirement', requirement.id)
  const counts = (connection: typeof full.id) => c.db.tx(tx => served.wasWholeTextWithThisMarkSentTo(tx, connection, { id: requirement.id, textMark: now }))
  assert.deepEqual([await counts(full.id), await counts(near.id)], [true, false])
})

test('a record with a part that can’t be read says which one, and the others are read', async t => {
  const { plan, save, full } = await factoryDesk(t)
  const { requirement, blueprint, order } = await plan('launch')
  const told = async (id: string) => {
    const [one, good] = readsOf(await full.use('read', { ids: [id, id === 'BP-1' ? 'REQ-1' : 'BP-1'] }))
    assert.ok(good?.parts.length, id)
    return one?.['refused']
  }
  await save('patch', 'blueprints', blueprint.id, { body: [{ id: 'x', type: 'nonsense', text: 5 }] })
  assert.equal(await told('BP-1'), 'The text of BP-1 can’t be read. Open it and save it again.')
  await save('patch', 'blueprints', blueprint.id, { body: words('Again.') })
  await save('patch', 'requirements', requirement.id, { criteria: 'nope' })
  assert.equal(await told('REQ-1'), 'The acceptance criteria of REQ-1 can’t be read. Open it and save it again.')
  await save('patch', 'workOrders', order.id, { blockedBy: 'x' })
  assert.equal(await told('WO-1'), 'The blockers of WO-1 can’t be read. Open it and save it again.')
  assert.deepEqual(idsOf(await full.use('find', {})).filter(id => /^(?:REQ|BP|WO)-/.test(String(id))).toSorted(), ['BP-1', 'REQ-1', 'WO-1'])
})

test('a cursor past the end of a text asks to read again from the start', async t => {
  const { page, full, readOne } = await factoryDesk(t)
  await page('/requirements', { project: 'launch', title: 'One', body: words('Remind the client. '.repeat(3_000)) })
  const { from } = await readOne('REQ-1')
  const [rev, , ...rest] = String(from).split('.')
  for (const offset of ['999999', '99999999999']) {
    const sent = await full.use('read', { ids: ['REQ-1'], from: [rev, offset, ...rest].join('.') })
    assert.deepEqual([sent.isError, sent.content[0].text], [true, 'This has changed, or it has no such place. Read it again from the start.'])
  }
})

test('the steps and the expected results of a test case are never given, and the answers say so', async t => {
  const { plan, page, build, full, readOne } = await factoryDesk(t)
  const { requirement, order } = await plan('launch')
  await build('launch', order)
  const { testCase } = await page('/test-cases', { project: 'launch', title: 'Reminder arrives', steps: [{ id: 's1', action: 'Open the saffron door', expected: 'The violet lamp is lit' }], requirement: requirement.id, criterion: 'c1', proof: 'command' })
  for (const id of ['REQ-1', 'WO-1', 'WO-1:1']) assert.equal((await readOne(id))['test_cases'], NO_CASES, id)
  const sent = [await full.use('read', { ids: [testCase.key, testCase.id, 'TC-99', 'REQ-1', 'WO-1', 'WO-1:1'] }), await full.use('find', { words: 'saffron' }), await full.use('find', { words: 'reminder arrives' })]
  assert.deepEqual(readsOf(sent[0]!).slice(0, 3).map(one => one['refused']), [NO_CASES, NO_CASES, NO_CASES])
  assert.doesNotMatch(JSON.stringify(sent), /saffron door|violet/)
})

test('with the Factory off, its kinds answer in the words of the page and the rest goes on', async t => {
  const { plan, turn, put, place, full } = await factoryDesk(t)
  await plan('launch')
  await put(place, [['issues', 'A-1', { title: 'Order of tea', team: null, status: 'todo', project: null, labels: [] }]])
  await turn(false)
  for (const kind of KINDS) {
    const sent = await full.use('find', { kind })
    assert.deepEqual([sent.isError, sent.content[0].text], [true, OFF], kind)
  }
  assert.deepEqual(idsOf(await full.use('find', { words: 'order' })), ['A-1'])
  const [off, issue] = readsOf(await full.use('read', { ids: ['WO-1', 'A-1'] }))
  assert.deepEqual([off?.['refused'], issue?.['title']], [OFF, 'Order of tea'])
})

test('an archived record is found only when it is asked for, with what was built of it', async t => {
  const { plan, build, finish, save, full, readOne } = await factoryDesk(t)
  const { requirement, blueprint, order } = await plan('launch')
  await build('launch', order)
  await finish(order, 'launch')
  for (const [collection, id] of [['requirements', requirement.id], ['blueprints', blueprint.id], ['workOrders', order.id]]) await save('patch', collection!, id!, { archivedAt: '2026-12-11T08:00:00.000Z' })
  for (const kind of KINDS) {
    assert.deepEqual(idsOf(await full.use('find', { kind })), [], kind)
    const [hit] = itemsOf(await full.use('find', { kind, archived: true }))
    assert.equal(hit?.['archived'], 'yes', kind)
  }
  assert.equal((await readOne('WO-1'))['archived'], '2026-12-11T08:00:00.000Z')
})

test('a long text is read on from its cursor to the end', async t => {
  const { plan, readOne } = await factoryDesk(t)
  const lines = Array.from({ length: 600 }, (_, n) => `Line ${n} of a long requirement, with words that take room.`)
  await plan('launch', { body: lines.map((text, n) => ({ id: `b${n}`, type: 'p', text })) as ReturnType<typeof words> })
  let text = ''
  for (let from: string | undefined = '', turns = 0; from !== undefined && turns < 9; turns++) {
    const one: Shown = await readOne('REQ-1', from)
    text += textsIn(one, 'text').join('')
    from = one.from
  }
  for (const line of lines) assert.ok(text.includes(line), line)
})
