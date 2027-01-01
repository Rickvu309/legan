import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import type { RunId } from '../../platform/index.ts'
import { secondIn } from '../../platform/testing/index.ts'
import { testSignIn } from '../identity/index.ts'
import type { RunSpec } from '../machines/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { deckIdOf, divider, ended, endedBeforeTake, issue, s, setup, SHUT, titlesOf, toolsOf, twoSlides, upload, writeAll, type Tools } from './testing/deckRuns.ts'

const CODEX_SOURCE = `codex/mark/${'e'.repeat(64)}`

test('a run that asks for slides builds them live, and they become a deck with history, slides and both exports', async () => {
  const run = await s.start('Làm bộ slide về kết quả quý 1')
  const spec = await s.claim()
  assert.match(spec.prompt, /never write the slides to a file/)
  const tools = toolsOf(spec)
  assert.equal((await s.get(`/api/decks/runs/${run.id}`)).status, 404)
  await s.title(tools, 'Doanh thu quý 1 vượt kế hoạch 2,6%')
  const live = await s.painted(`/api/decks/runs/${run.id}`)
  assert.equal(live.slides[0]?.title, 'Doanh thu quý 1 vượt kế hoạch 2,6%')

  await s.finish(spec)
  const doc = await s.documentOf(run.id)
  assert.equal(doc?.data?.['title'], 'Doanh thu quý 1 vượt kế hoạch 2,6%')
  assert.equal(doc?.data?.['slides'], undefined)
  const now = await s.painted(`/api/documents/${doc?.id}/slides`)
  assert.match(now.slides[0]?.html ?? '', /Doanh thu quý 1 vượt/)
  assert.match(now.slides[0]?.html ?? '', /Calibri/)

  const pptx = await s.get(`/api/documents/${doc?.id}/export`)
  assert.match(pptx.headers.get('content-disposition') ?? '', /\.pptx/)
  const slide = await (await JSZip.loadAsync(await pptx.arrayBuffer())).file('ppt/slides/slide1.xml')?.async('string')
  assert.match(slide ?? '', /Doanh thu quý 1 vượt/)
  assert.deepEqual([...new Set([...(slide ?? '').matchAll(/latin typeface="([^"]+)"/g)].map(m => m[1]))], ['Calibri'])
  const pdf = await s.get(`/api/documents/${doc?.id}/export?format=pdf`)
  assert.equal(pdf.headers.get('content-type'), 'application/pdf')
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-')
})

test('a follow-up changes the same deck as its next version, and the first one can be read and restored', async () => {
  const first = await s.start('Make slides about Q1', { sessionId: 'ses-follow' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Q1 beat the target')
  await s.finish(spec)
  const id = `deck-${first.id}`

  await s.start('Change the title', { sessionId: 'ses-follow' })
  const next = await s.claim()
  assert.match(next.prompt, /The deck “Q1 beat the target” is open/)
  assert.ok(!next.inputs.some(input => input.path === 'deck.json'))
  await s.title(toolsOf(next), 'Q1 beat the target by 2.6%')
  await s.finish(next)

  assert.equal((await s.painted(`/api/documents/${id}/slides`)).slides[0]?.title, 'Q1 beat the target by 2.6%')
  assert.equal((await s.painted(`/api/documents/${id}/versions/1/slides`)).slides[0]?.title, 'Q1 beat the target')
  await s.post(`/api/documents/${id}/versions/1/restore`, { requestId: 'restore-1' })
  assert.equal((await s.painted(`/api/documents/${id}/slides`)).slides[0]?.title, 'Q1 beat the target')
})

test('when the deck changed while Legan worked, both sides are kept and nothing is overwritten', async () => {
  const first = await s.start('Make slides about costs', { sessionId: 'ses-both' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Costs, version one')
  await s.finish(spec)
  await s.start('Rename it', { sessionId: 'ses-both' })
  const second = await s.claim()
  await s.title(toolsOf(second), 'Costs, version two')
  await s.finish(second)

  await s.start('Rename it again', { sessionId: 'ses-both' })
  const third = await s.claim()
  await s.title(toolsOf(third), 'Costs, from Legan')
  const id = `deck-${first.id}`
  await s.post(`/api/documents/${id}/versions/1/restore`, { requestId: 'restore-both' })
  await s.finish(third)

  assert.equal((await s.painted(`/api/documents/${id}/slides`)).slides[0]?.title, 'Costs, version one')
  const { versions } = (await (await s.get(`/api/documents/${id}/versions`)).json()) as { versions: { n: number; reason: string }[] }
  assert.equal(versions[0]?.reason, 'agent_not_applied')
  assert.equal((await s.painted(`/api/documents/${id}/versions/${versions[0]?.n}/slides`)).slides[0]?.title, 'Costs, from Legan')
})

const editedDeck = async (sessionId: string) => {
  const first = await s.start('Make slides about costs', { sessionId })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Costs')
  await s.finish(spec)
  await s.start('Add a slide', { sessionId })
  const second = await s.claim()
  await s.call(toolsOf(second), 'airdesign_execute', { deck: await deckIdOf(toolsOf(second)), script: divider })
  await s.finish(second)
  const id = `deck-${first.id}`
  assert.equal((await titlesOf(id)).length, 2)
  return id
}
const restoreFirst = (id: string) => s.post(`/api/documents/${id}/versions/1/restore`, { requestId: `restore-${id}` })
const newestOf = async (id: string) => ((await (await s.get(`/api/documents/${id}/versions`)).json()) as { versions: { n: number; reason: string; applied: boolean }[] }).versions[0]

test('work on a deck that was edited only while the work waited is applied, on top of the edit', async () => {
  const id = await editedDeck('ses-waited')
  await s.start('Rename it', { sessionId: 'ses-waited' })
  await restoreFirst(id)
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Costs, renamed')
  await s.finish(spec)
  assert.deepEqual(await titlesOf(id), ['Costs, renamed'])
  const newest = await newestOf(id)
  assert.deepEqual([newest?.reason, newest?.applied], ['agent', true])
})

test('work on a deck that was edited while it waited and again after it started keeps both sides', async () => {
  const id = await editedDeck('ses-waited-worked')
  await s.start('Rename it', { sessionId: 'ses-waited-worked' })
  await restoreFirst(id)
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Costs, from Legan')
  await s.post(`/api/documents/${id}/versions/2/restore`, { requestId: 'restore-worked' })
  await s.finish(spec)
  assert.equal((await titlesOf(id)).length, 2)
  const newest = await newestOf(id)
  assert.deepEqual([newest?.reason, newest?.applied], ['agent_not_applied', false])
  assert.deepEqual((await s.painted(`/api/documents/${id}/versions/${newest?.n}/slides`)).slides.map(({ title }) => title), ['Costs, from Legan'])
})

test('work given out again is compared with the deck it first opened, not with an edit made in between', async () => {
  const id = await editedDeck('ses-twice')
  await s.start('Rename it', { sessionId: 'ses-twice' })
  const lost = await s.claim()
  await restoreFirst(id)
  s.platform.clock.advance(61_000)
  const spec = await s.claim()
  assert.deepEqual([spec.id, spec.leaseToken === lost.leaseToken], [lost.id, false])
  await s.title(toolsOf(spec), 'Costs, from Legan')
  await s.finish(spec)
  assert.deepEqual(await titlesOf(id), ['Costs'])
  const newest = await newestOf(id)
  assert.deepEqual([newest?.reason, newest?.applied], ['agent_not_applied', false])
})

test('an older deck that Legan was handed as a file keeps both sides when it is edited while the work waits', async () => {
  const id = 'deck-older'
  const slides = [{ id: 's1', layout: 'title', title: 'Older plan', body: '', notes: '', source: '' }]
  await writeAll({ op: 'put', collection: 'documents', id, data: { kind: 'deck', title: 'Older plan', body: [], slides } })
  await s.start('Rename it', { sessionId: 'ses-older', documentId: id })
  const edited = [{ ...slides[0], title: 'Edited by hand' }]
  await writeAll({ op: 'patch', collection: 'documents', id, baseRev: 1, data: { slides: edited } })
  const spec = await s.claim()
  const fileId = await upload(spec, 'deck.json', JSON.stringify({ slides: [{ ...slides[0], title: 'From Legan' }] }), false)
  await s.report(spec, { type: 'done', text: 'Done.', files: [fileId] })
  assert.deepEqual((await s.records.get(s.browser.accountId, 'documents', id))?.data?.['slides'], edited)
  const newest = await newestOf(id)
  assert.deepEqual([newest?.reason, newest?.applied], ['agent_not_applied', false])
})

const statusFor = async (token: string, headers?: Record<string, string>) => (await s.send(token, 'airdesign_get_app_state', {}, headers)).status

test('the deck token opens only its own run’s deck, and nothing once the run has ended, is stopped or is given out again', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-token' })
  const spec = await s.claim()
  const tools = toolsOf(spec)
  assert.notEqual(tools.token, spec.leaseToken)
  assert.ok(!spec.prompt.includes(tools.token))

  assert.equal(await statusFor(tools.token), 200)
  assert.equal(await statusFor(spec.leaseToken), 401)
  assert.equal(await statusFor(tools.token, { origin: 'https://elsewhere.example' }), 401)
  assert.equal((await s.app.request('/api/runner/me', { headers: { authorization: `Bearer ${tools.token}` } })).status, 401)
  const steal = await s.app.request(`/api/runner/runs/${run.id}/events`, { method: 'POST', headers: { authorization: `Bearer ${tools.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ leaseToken: tools.token, events: [] }) })
  assert.equal(steal.status, 401)
  assert.equal((await s.app.request(`/api/decks/runs/${run.id}`, { headers: { authorization: `Bearer ${tools.token}` } })).status, 401)

  s.platform.clock.advance(1000)
  const again = toolsOf(await s.claim())
  assert.notEqual(again.token, tools.token)
  assert.equal(await statusFor(tools.token), 401)
  assert.equal(await statusFor(again.token), 200)

  await s.runs.stop(s.browser.accountId, run.id as RunId)
  assert.equal(await statusFor(again.token), 401)
})

test('another account cannot see a run’s slides', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-private' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Private numbers')
  const other = await testSignIn(s.app, s.platform)
  assert.equal((await s.app.request(`/api/decks/runs/${run.id}`, { headers: other.headers })).status, 404)
  await s.finish(spec)
  assert.equal((await s.app.request(`/api/documents/deck-${run.id}/slides`, { headers: other.headers })).status, 404)
})

test('work without slides, and Codex, get no deck tools, and can still make a deck the old way', async () => {
  const cases: [string, Record<string, unknown>, Parameters<typeof s.claim>[0]][] = [
    ['Write a report on Q1', {}, {}],
    ['Make slides about Q1', { pick: { source: CODEX_SOURCE, model: null, machine: null } }, {}],
  ]
  for (const [i, [message, more, how]] of cases.entries()) {
    await s.start(message, { sessionId: `ses-plain-${i}`, ...more })
    const spec = await s.claim(how)
    assert.equal(spec.tools, undefined, `case ${i}`)
    assert.match(spec.prompt, /save them as deck\.json/)
    await ended(spec)
  }
})

test('an issue asks for slides by its title or its text, also with an empty message, and any other issue gets no deck tools', async () => {
  const cases: [string, string, string, boolean][] = [
    ['ISS-20', 'Lease on Pier Street', 'The landlord wants to end it.\n\nPlease make slides of this.', true],
    ['ISS-21', 'Slides about the lease', '', true],
    ['ISS-22', 'Lease on Pier Street', 'The landlord wants to end it. Please write a report.', false],
  ]
  for (const [id, title, description, wanted] of cases) {
    await issue(id, title, description)
    await s.start('', { sessionId: `ses-${id}`, issueId: id })
    const spec = await s.claim()
    assert.equal(spec.tools !== undefined, wanted, id)
    assert.equal(/never write the slides to a file/.test(spec.prompt), wanted, id)
    await ended(spec)
  }
})

test('an issue that already has a document gets deck tools only when the message asks for slides, whatever its own text says', async () => {
  await s.records.mutate<string>(s.browser.accountId, 'browser', [{ mutationId: 'lease-doc', collection: 'documents', id: 'doc-lease', op: 'put', baseRev: 0, data: { title: 'Lease', kind: 'document', body: [{ type: 'p', id: 'b', text: 'It ends in June.' }] } }])
  await issue('ISS-23', 'Slides about the lease', 'Please make slides of this.', 'doc-lease')
  for (const [message, wanted] of [['Shorten the text', false], ['Make slides of it', true]] as const) {
    await s.start(message, { sessionId: 'ses-ISS-23', issueId: 'ISS-23' })
    const spec = await s.claim()
    assert.equal(spec.tools !== undefined, wanted, message)
    await ended(spec)
  }
})

test('a deck that was never touched makes no document', async () => {
  const run = await s.start('Should this be slides?', { sessionId: 'ses-none' })
  const spec = await s.claim()
  await s.call(toolsOf(spec), 'airdesign_get_app_state')
  await s.finish(spec)
  assert.equal(await s.documentOf(run.id), undefined)
})

test('slides that a failed run had begun are where the next run in that conversation starts', async () => {
  await s.start('Make slides', { sessionId: 'ses-resume' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Half of the work')
  await s.report(spec, { type: 'failed', error: 'The connection dropped.' })
  const next = await s.start('Make the slides, please go on', { sessionId: 'ses-resume' })
  const again = await s.claim()
  assert.match(await s.call(toolsOf(again), 'airdesign_get_app_state'), /deck/)
  await s.call(toolsOf(again), 'airdesign_execute', { deck: /"deck":\s*"([^"]+)"/.exec(await s.call(toolsOf(again), 'airdesign_get_app_state'))?.[1], script: 'insert({ kind: "slide" })' })
  assert.equal((await s.painted(`/api/decks/runs/${next.id}`)).slides[0]?.title, 'Half of the work')
  await ended(again)
})

const changeIssue = async (id: string, op: 'put' | 'patch', data: Record<string, unknown>) => {
  const [result] = await s.records.mutate(s.browser.accountId, 'browser', [{ mutationId: `begun-${id}-${op}`, op, collection: 'issues', id, data } as never])
  assert.equal(result?.status, 'applied')
}

test('slides begun from a source that is private now are not where the next run starts', async () => {
  await changeIssue('PAY-1', 'put', { title: 'Salary' })
  const run = await s.start('Make slides', { sessionId: 'ses-begun', sources: ['PAY-1'] })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Pay goes up by nine')
  await s.report(spec, { type: 'failed', error: 'The connection dropped.' })
  await changeIssue('PAY-1', 'patch', { importedPrivate: true })
  assert.deepEqual([...(await s.runs.closedRuns(s.browser.accountId, [run.id]))], [run.id])
  await s.start('Make the slides, please go on', { sessionId: 'ses-begun' })
  const again = await s.claim()
  await s.call(toolsOf(again), 'airdesign_execute', { deck: /"deck":\s*"([^"]+)"/.exec(await s.call(toolsOf(again), 'airdesign_get_app_state'))?.[1], script: 'insert({ kind: "slide" })' })
  assert.doesNotMatch(JSON.stringify(await s.painted(`/api/decks/runs/${again.id}`)), /Pay goes up/)
  await ended(again)
})

test('what a run’s slides start from is read over the connection that hands the run out', async () => {
  await s.records.mutate<string>(s.browser.accountId, 'browser', [{ mutationId: 'one-doc', collection: 'documents', id: 'doc-one', op: 'put', baseRev: 0, data: { title: 'Lease', kind: 'document', body: [{ type: 'p', id: 'b', text: 'It ends in June.' }] } }])
  await issue('ISS-31', 'Lease', '', 'doc-one')
  await issue('ISS-32', 'Slides about the lease', '')
  const cases: [string, string, Record<string, unknown>, boolean][] = [
    ['a new chat', 'Make slides', { sessionId: 'ses-one' }, true],
    ['the same chat again, with its slides', 'Shorter', { sessionId: 'ses-one' }, true],
    ['an issue that holds a text', 'Make slides of it', { sessionId: 'ses-31', issueId: 'ISS-31' }, true],
    ['an issue that holds a text, no slides asked', 'Shorten the text', { sessionId: 'ses-31', issueId: 'ISS-31' }, false],
    ['an issue that holds nothing', '', { sessionId: 'ses-32', issueId: 'ISS-32' }, true],
    ['a tool beside a text', 'Make slides', { sessionId: 'ses-31', issueId: 'ISS-31', tool: { id: 'board-deck' } }, true],
    ['a tool on the page of a text', 'Make slides', { sessionId: 'ses-33', documentId: 'doc-one', tool: { id: 'board-deck' } }, true],
  ]
  for (const [what, message, more, wanted] of cases) {
    await s.start(message, more)
    let spec: RunSpec | undefined
    assert.deepEqual(await secondIn(s, async () => { spec = await s.claim() }), [], what)
    assert.ok(spec)
    assert.equal(spec.tools !== undefined, wanted, what)
    if (what === 'a new chat') {
      await s.title(toolsOf(spec), 'Nine')
      await s.finish(spec)
    } else await ended(spec)
  }
})

test('a run that was handed the slides an issue holds was given them, also when only the issue is named', async () => {
  const made = await s.start('Make slides', { sessionId: 'ses-made' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Pay goes up by nine')
  await s.finish(spec)
  const deck = `deck-${made.id}`
  const accountId = s.browser.accountId
  const statuses = async (...changes: Parameters<WorkspaceHandle['mutate']>[2][number][]) => assert.deepEqual((await s.records.mutate(accountId, 'browser', changes)).map(({ status }) => status), changes.map(() => 'applied'))
  await statuses(
    { mutationId: 'held-1', op: 'put', collection: 'issues', id: 'PAY-2', data: { title: 'Salary' } as never },
    { mutationId: 'held-2', op: 'put', collection: 'issues', id: 'OPEN-2', data: { title: 'Lunch', document: deck } as never },
    { mutationId: 'held-3', op: 'patch', collection: 'documents', id: deck, data: { issue: 'PAY-2' } as never },
  )
  const run = await s.start('Shorter', { sessionId: 'ses-held', issueId: 'OPEN-2' })
  await ended(await s.claim())
  assert.deepEqual((await s.runs.givenTo(accountId, run.id)).toSorted(), ['OPEN-2', 'PAY-2', deck].toSorted())
  assert.deepEqual([...(await s.runs.closedRuns(accountId, [run.id]))], [])
  await statuses({ mutationId: 'held-4', op: 'patch', collection: 'issues', id: 'PAY-2', data: { importedPrivate: true } as never })
  assert.deepEqual([...(await s.runs.closedRuns(accountId, [run.id]))], [run.id])
})

for (const closing of ['becomes private', 'is deleted']) test(`what was said about slides stays closed when only the slides are moved after their issue ${closing}`, async () => {
  const [pay, open, other] = ['PAY', 'OPEN', 'OTHER'].map(name => `${name}-${closing === 'is deleted' ? 41 : 42}`) as [string, string, string]
  const session = `ses-${pay}`
  await writeAll(...[[pay, { title: 'Salary', importedPrivate: true, project: 'p-1' }], [open, { title: 'Lunch' }], [other, { title: 'Dinner' }]].map(([id, data]) => ({ op: 'put', collection: 'issues', id, data })))
  const made = await s.start('Make slides', { sessionId: `${session}-made`, issueId: pay })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Pay goes up by nine')
  await s.finish(spec)
  const deck = `deck-${made.id}`
  await writeAll({ op: 'patch', collection: 'issues', id: open, data: { document: deck } })
  const first = await s.start('What do they say?', { sessionId: session, issueId: open })
  await s.report(await s.claim(), { type: 'done', text: 'The raise is nine.', files: [] })
  await s.start('Go on', { sessionId: session, issueId: open })
  const next = await s.claim()
  assert.match(next.prompt, /The raise is nine/)
  await ended(next)
  await writeAll({ op: 'patch', collection: 'issues', id: pay, data: { project: null } }, ...(closing === 'is deleted' ? [{ op: 'delete', collection: 'issues', id: pay }] : []), { op: 'patch', collection: 'documents', id: deck, data: { issue: other } })
  assert.equal((await s.runs.closedRuns(s.browser.accountId, [first.id])).has(first.id), true)
  await s.start('And now?', { sessionId: session, issueId: open })
  const last = await s.claim()
  assert.doesNotMatch(last.prompt, /The raise is nine/)
  await ended(last)
})

test('slides that an issue gets while work on it waits are not opened by that work, which makes its own', async () => {
  await writeAll({ op: 'put', collection: 'issues', id: 'PAY-43', data: { title: 'Salary' } }, { op: 'put', collection: 'issues', id: 'OPEN-43', data: { title: 'Lunch' } })
  const made = await s.start('Make slides', { sessionId: 'ses-43-made', issueId: 'PAY-43' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Pay goes up by nine')
  await s.finish(spec)
  const run = await s.start('Make slides', { sessionId: 'ses-43', issueId: 'OPEN-43' })
  await writeAll({ op: 'patch', collection: 'issues', id: 'OPEN-43', data: { document: `deck-${made.id}` } })
  const waited = await s.claim()
  assert.equal(waited.id, run.id)
  const opened = await s.call(toolsOf(waited), 'airdesign_get_app_state')
  assert.match(opened, /Lunch/)
  assert.doesNotMatch(opened, /Salary/)
  await s.title(toolsOf(waited), 'Lunch at noon')
  await s.finish(waited)
  assert.match(JSON.stringify(await s.painted(`/api/documents/deck-${run.id}/slides`)), /Lunch at noon/)
  assert.match(JSON.stringify(await s.painted(`/api/documents/deck-${made.id}/slides`)), /Pay goes up by nine/)
})

const GONE = { op: 'delete' }
const PRIVATE_SOURCE = 'Its document comes from an issue that became private before the work started. Share that issue with Legan, then try again.'
const DELETED_SOURCE = 'Its document comes from an issue that was deleted, so Legan can’t work on it.'

for (const [how, what, key, changes, request] of [
  ['a change', 'stays open', 'PAY-open', [], 'issue'],
  ['a change', 'becomes private', 'PAY-shut', [SHUT], 'issue'],
  ['a change', 'becomes private and is deleted', 'PAY-gone', [SHUT, GONE], 'issue'],
  ['a change asked on their own page', 'becomes private', 'PAY-own', [SHUT], 'page'],
  ['a change sent by “Start again”', 'becomes private', 'PAY-again', [SHUT], 'done'],
  ['a change sent by “Try again”', 'becomes private and is deleted', 'PAY-retry', [SHUT, GONE], 'failed'],
] as const) for (const waiting of [true, false]) {
  const own = request === 'page'
  if (!waiting && (own || !changes.length)) continue
  const ends = waiting && !own && changes.length > 0
  const id = waiting ? key : `${key}-running`
  test(`${how} to slides ${ends ? 'ends' : 'lands in those slides'} when their issue ${what} while the work ${waiting ? 'waits' : 'runs'}`, async () => {
    const deck = await twoSlides(`ses-first-${id}`)
    const before = await titlesOf(deck)
    await writeAll(
      { op: 'put', collection: 'issues', id, data: { title: 'Salary' } },
      { op: 'put', collection: 'issues', id: `OPEN-${id}`, data: { title: 'Lunch', document: deck } },
      { op: 'patch', collection: 'documents', id: deck, data: { issue: id } },
    )
    let run = await s.start('Change the slides', { sessionId: `ses-${id}`, ...(own ? { documentId: deck } : { issueId: `OPEN-${id}` }) })
    if (request === 'done' || request === 'failed') {
      await s.report(await s.claim(), request === 'done' ? { type: 'done', text: 'Done.', files: [] } : { type: 'failed', error: 'It broke.' })
      run = await s.again(run.id)
    }
    const running = waiting ? null : await s.claim()
    for (const change of changes) await writeAll({ collection: 'issues', id, ...change })
    if (ends) {
      await endedBeforeTake(run, changes.length === 2 ? DELETED_SOURCE : PRIVATE_SOURCE)
      await writeAll({ op: 'put', collection: 'issues', id, data: { title: 'Salary' } })
      assert.deepEqual(await s.poll(), [])
      assert.deepEqual(await titlesOf(deck), before)
      assert.equal(await s.documentOf(run.id), undefined)
      return
    }
    const spec = running ?? await s.claim()
    assert.equal(spec.id, run.id)
    await s.title(toolsOf(spec), 'Ten')
    await s.finish(spec)
    assert.deepEqual(await titlesOf(deck), ['Ten', before[1]])
    assert.equal(await s.documentOf(run.id), undefined)
  })
}

for (const waiting of [true, false]) test(waiting ? 'making slides ends when the issue behind the selected text becomes private before work starts' : 'slides made while the issue behind the text becomes private stay private with it', async () => {
  const id = waiting ? 'text' : 'running-text'
  await writeAll(
    { op: 'put', collection: 'issues', id: `PAY-${id}`, data: { title: 'Salary' } },
    { op: 'put', collection: 'documents', id: `doc-${id}`, data: { title: 'Pay list', issue: `PAY-${id}`, body: [{ id: 'x', type: 'p', text: 'Nine.' }] } },
    { op: 'put', collection: 'issues', id: `OPEN-${id}`, data: { title: 'Lunch', document: `doc-${id}` } },
  )
  const before = (await s.records.get(s.browser.accountId, 'documents', `doc-${id}`))?.data
  const run = await s.start('Make slides of it', { sessionId: `ses-${id}`, issueId: `OPEN-${id}` })
  const running = waiting ? null : await s.claim()
  await writeAll({ collection: 'issues', id: `PAY-${id}`, ...SHUT })
  if (!running) {
    await endedBeforeTake(run, PRIVATE_SOURCE)
    await writeAll({ collection: 'issues', id: `PAY-${id}`, op: 'patch', data: { importedPrivate: false } })
    assert.deepEqual(await s.poll(), [])
    assert.equal(await s.documentOf(run.id), undefined)
    assert.deepEqual((await s.records.get(s.browser.accountId, 'documents', `doc-${id}`))?.data, before)
    return
  }
  const spec = running
  await s.title(toolsOf(spec), 'Ten')
  await s.finish(spec)
  assert.deepEqual(await titlesOf(`deck-${run.id}`), ['Ten'])
  assert.deepEqual([...(await s.records.closedDocuments(s.browser.accountId, [`deck-${run.id}`, `doc-${id}`])).keys()].toSorted(), [`deck-${run.id}`, `doc-${id}`].toSorted())
  assert.match(JSON.stringify((await s.records.get(s.browser.accountId, 'documents', `doc-${id}`))?.data), /Nine\./)
})

for (const [when, title] of [
  ['before', 'slides requested while a deck is gone become a separate deck when it returns'],
  ['waiting', 'restoring a deck leaves the change that ended while waiting and the slides as they were'],
  ['running', 'a change to slides lands when the same deck is put back during the work'],
] as const) test(title, async () => {
  const deck = await twoSlides(`ses-first-back-${when}`)
  const before = await titlesOf(deck)
  const kept = (await s.records.get(s.browser.accountId, 'documents', deck))?.data
  const issueId = `BACK-${when}`
  await writeAll({ op: 'put', collection: 'issues', id: issueId, data: { title: 'Lunch', document: deck } })
  const remove = () => writeAll({ op: 'delete', collection: 'documents', id: deck })
  const restore = () => writeAll({ op: 'put', collection: 'documents', id: deck, data: kept })
  if (when === 'before') await remove()
  const run = await s.start('Change the slides', { sessionId: `ses-away-${when}`, issueId })
  if (when === 'waiting') {
    await remove()
    await endedBeforeTake(run, 'Its document was deleted before the work started. Restore it, then send the work again.')
    await restore()
    assert.deepEqual(await s.poll(), [])
    assert.deepEqual(await titlesOf(deck), before)
    assert.equal(await s.documentOf(run.id), undefined)
    return
  }
  const spec = await s.claim()
  if (when === 'running') await remove()
  await s.title(toolsOf(spec), 'Ten')
  await restore()
  await s.finish(spec)
  if (when === 'running') {
    assert.deepEqual(await titlesOf(deck), ['Ten', before[1]])
    assert.equal(await s.documentOf(run.id), undefined)
    return
  }
  assert.deepEqual(await titlesOf(deck), before)
  assert.deepEqual(await titlesOf(`deck-${run.id}`), ['Ten'])
})

test('a second call of a busy run does not hold up another run', async () => {
  const one = await setup({ working: 1 })
  try {
    const [first, second] = [await one.start('Make slides', { sessionId: 'ses-one' }).then(() => one.claim()), await one.start('Make slides', { sessionId: 'ses-two' }).then(() => one.claim())].map(toolsOf)
    const order: string[] = []
    const ask = (name: string, tools: Tools) => one.call(tools, 'airdesign_get_app_state').then(() => order.push(name))
    const calls = [ask('first', first!), ask('first', first!)]
    await new Promise(resolve => setTimeout(resolve, 100))
    calls.push(ask('second', second!))
    await Promise.all(calls)
    assert.deepEqual(order, ['first', 'second', 'first'])
  } finally {
    await one.close()
  }
})
