import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import { holdBack } from '../../platform/testing/index.ts'
import { testSignIn } from '../identity/index.ts'
import { LATEST_RUNNER_VERSION, type RunnerCommand } from '../machines/index.ts'
import { type RunView, type StartInput } from '../runs/index.ts'
import type { VersionSummary } from './versions.ts'
import { BODY, CLAUDE, DECK_JSON, liveDocuments, p, sessionOf, setup, startWork, TAB_A } from './testing/documents.ts'

test('a run is asked to check its report only when files are behind it, also when the only one is a companion document', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const file = await s.files.put(browser.accountId, { name: 'so-lieu.csv', body: new TextEncoder().encode('thang,so\n1,10\n'), source: 'upload' })
  const asksForCheck = async (start: () => Promise<unknown>, result: Record<string, string> = {}) => {
    await start()
    const spec = await runner.claim()
    await runner.finish(spec, result)
    return spec.prompt.includes('write .legan-check.md with one line')
  }
  const work = (sessionId: string, inputs: { fileId: typeof file.id; path: string }[] = []) => () => s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId, agent: 'claude', message: 'Viết báo cáo', inputs })
  assert.equal(await asksForCheck(work('ses-files', [{ fileId: file.id, path: 'so-lieu.csv' }])), true)
  assert.equal(await asksForCheck(work('ses-files')), true, 'files from earlier in the conversation')
  assert.equal(await asksForCheck(work('ses-none')), false)

  await s.sync(browser, [{ mutationId: 'i-1', collection: 'issues', id: 'MKT-7', op: 'put', data: { title: 'Soạn báo cáo', team: 'mkt' } }])
  const onIssue = () => s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-pair', issueId: 'MKT-7', agent: 'claude', message: 'Viết' })
  assert.equal(await asksForCheck(onIssue, { 'report.md': '# Báo cáo\n\nNội dung.\n' }), false)
  assert.equal(await asksForCheck(onIssue, { 'deck.json': JSON.stringify({ slides: [{ layout: 'section', title: 'Kế hoạch' }] }) }), false)
  assert.equal(await asksForCheck(onIssue), true, 'the slide deck is a companion the run gets under reference/')
})

type Sourced = Partial<Pick<StartInput, 'inputs' | 'sources' | 'tool'>>
const DRAFT_FIRST = '- First make report.md complete, so that it could go out as it is. Then, before you check anything, write .legan-check.md with one line: the reply the person should get if the check is cut short, in the language of their request. It says what the report is and that its check against their files did not finish. From then on report.md must stay a complete report. The person never sees .legan-check.md; do not mention it.'
const COMPLETE_FIRST = '- First make report.md complete, so that it could go out as it is. From then on report.md must stay a complete report.'
const IN_THE_REPLY = 'say so in your reply to the person, not in the report.'
const IN_THE_LIST = 'it is a point in the list of points to check, not a line in the report or in your reply.'

test('Codex compares a report with its files by the rules Claude Code has, without the note for a check cut short', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const token = await s.pair(browser.accountId)
  const runner = s.runner(token)
  const file = await s.files.put(browser.accountId, { name: 'so-lieu.csv', body: new TextEncoder().encode('thang,so\n1,10\n'), source: 'run', outside: false })
  await s.newDocument(browser, 'doc-1', { title: 'Số liệu', body: BODY })
  const withFile = { inputs: [{ fileId: file.id, path: 'so-lieu.csv' }] }
  let asked = 0
  const marks = { claude: 'c'.repeat(64), codex: 'e'.repeat(64) }
  const accounts = [{ agent: 'claude', method: 'claude.ai', mark: marks.claude }, { agent: 'codex', method: 'chatgpt', mark: marks.codex }].map(account => ({ ...account, plan: null, label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), address: null, expiresAt: null }))
  const poll = async () => {
    const res = await s.app.request('/api/runner/poll', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ agents: [CLAUDE, { id: 'codex', name: 'Codex', version: '0.177.3' }], running: [], accounts, version: LATEST_RUNNER_VERSION }),
    })
    return ((await res.json()) as { commands: RunnerCommand[] }).commands.flatMap(c => (c.type === 'run' ? [c.run] : []))
  }
  await poll()
  const promptFor = async (agent: keyof typeof marks, more: Sourced) => {
    const run = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: `ses-${++asked}`, pick: { source: `${agent}/mark/${marks[agent]}`, model: null, machine: null }, message: 'Viết báo cáo', ...more })
    const spec = (await poll()).find(({ id }) => id === run.id)
    assert.equal(spec?.agent, agent)
    await runner.finish(spec!, {})
    return spec!.prompt.split('\n')
  }
  const cases: [Sourced, says: string, other: string][] = [
    [withFile, IN_THE_REPLY, IN_THE_LIST],
    [{ sources: ['doc-1'] }, IN_THE_REPLY, IN_THE_LIST],
    [{ ...withFile, tool: { id: 'client-memo' } }, IN_THE_LIST, IN_THE_REPLY],
  ]
  for (const [more, says, other] of cases) {
    const claude = await promptFor('claude', more)
    const codex = await promptFor('codex', more)
    assert.equal(claude.filter(line => line === DRAFT_FIRST).length, 1)
    assert.deepEqual(codex, claude.map(line => (line === DRAFT_FIRST ? COMPLETE_FIRST : line)))
    assert.deepEqual([says, other].map(words => codex.some(line => line.endsWith(words))), [true, false])
  }
  for (const more of [{}, { tool: { id: 'client-memo' } }]) {
    const codex = await promptFor('codex', more)
    assert.deepEqual(codex, await promptFor('claude', more))
    assert.ok(!codex.some(line => line.startsWith('Check a report before you finish')))
  }
})

const NOT_CHECKED = 'Legan did not finish checking it against your files.'

test('a run stopped during the check of its report still makes the document, marked as not checked; a stop before that makes none', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'i-1', collection: 'issues', id: 'MKT-4', op: 'put', data: { title: 'Soạn báo cáo', team: 'mkt' } }])
  const early = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-1', issueId: 'MKT-4', agent: 'claude', message: 'Viết báo cáo' })
  const first = await runner.claim()
  await runner.upload(first, { 'report.md': '# Nửa' })
  await runner.end(first, { type: 'stopped' })
  assert.equal((await s.records.get(browser.accountId, 'documents', `doc-${early.id}`))?.data ?? null, null)

  for (const [event, state] of [[{ type: 'stopped' }, 'stopped'], [{ type: 'failed', error: 'Agent died.' }, 'failed']] as const) {
    const issueId = `MKT-${state}`
    await s.sync(browser, [{ mutationId: `i-${state}`, collection: 'issues', id: issueId, op: 'put', data: { title: 'Soạn báo cáo', team: 'mkt' } }])
    const run = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: `ses-${state}`, issueId, agent: 'claude', message: 'Viết báo cáo' })
    const spec = await runner.claim()
    await runner.upload(spec, { 'report.md': '# Báo cáo thị trường\n\nNội dung.\n' }, true)
    await runner.end(spec, event)
    const settled = await s.runs.get(browser.accountId, run.id)
    assert.deepEqual([settled?.state, settled?.unchecked], [state, true])
    assert.equal((await s.doc(browser.accountId, `doc-${run.id}`)).data['title'], 'Báo cáo thị trường')
    assert.deepEqual((await s.versions(browser, `doc-${run.id}`)).map(v => [v.n, v.unchecked]), [[1, true]])
    const said = (await s.activity(browser.accountId)).find(a => a['run'] === run.id && a['document'])
    assert.equal(said?.['text'], `Legan made the document “Báo cáo thị trường” for this work item. ${NOT_CHECKED}`)
  }
})

test('a run lost during the check delivers its draft, and the checked report replaces it when the computer comes back', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const run = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-lost', agent: 'claude', message: 'Viết báo cáo' })
  const spec = await runner.claim()
  await runner.upload(spec, { 'report.md': '# Báo cáo\n\nBản nháp.\n' }, true)
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.platform.outbox.drain()
  const id = `doc-${run.id}`
  assert.equal((await s.runs.get(browser.accountId, run.id))?.state, 'lost')
  assert.match(JSON.stringify((await s.doc(browser.accountId, id)).data['body']), /Bản nháp/)
  assert.deepEqual((await s.versions(browser, id)).map(v => [v.n, v.unchecked]), [[1, true]])

  await runner.finish(spec, { 'report.md': '# Báo cáo\n\nBản đã kiểm tra.\n' })
  const back = await s.runs.get(browser.accountId, run.id)
  assert.deepEqual([back?.state, back?.unchecked], ['done', false])
  assert.match(JSON.stringify((await s.doc(browser.accountId, id)).data['body']), /Bản đã kiểm tra/)
  assert.deepEqual((await s.versions(browser, id)).map(v => [v.n, v.unchecked]), [[2, false], [1, true]])
})

test('a draft handled late never touches a report a later run made: it becomes its own document, and the conversation stays on the newer one', async () => {
  for (const ended of ['lost', 'stopped'] as const) {
    const s = await setup()
    const browser = await testSignIn(s.app, s.platform)
    const runner = s.runner(await s.pair(browser.accountId))
    const old = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-retry', agent: 'claude', message: 'Viết báo cáo' })
    const spec = await runner.claim()
    await runner.upload(spec, { 'report.md': '# Báo cáo cũ\n\nBản nháp cũ.\n' }, true)
    if (ended === 'stopped') await runner.end(spec, { type: 'stopped' }, false)
    else {
      s.platform.clock.advance(61_000)
      await s.runs.sweep()
    }
    assert.equal((await s.runs.get(browser.accountId, old.id))?.state, ended)
    const release = await holdBack(s.platform, 'runs.settled.documents', old.id)

    const next = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-retry', agent: 'claude', message: 'Viết báo cáo' })
    await runner.finish(await runner.claim(), { 'report.md': '# Báo cáo mới\n\nBản đã kiểm tra.\n' })
    await release()
    await s.platform.outbox.drain()

    const newer = await s.doc(browser.accountId, `doc-${next.id}`)
    assert.match(JSON.stringify(newer.data['body']), /Bản đã kiểm tra/, ended)
    assert.deepEqual((await s.versions(browser, `doc-${next.id}`)).map(v => [v.n, v.run, v.unchecked]), [[1, next.id, false]])
    assert.match(JSON.stringify((await s.doc(browser.accountId, `doc-${old.id}`)).data['body']), /Bản nháp cũ/)
    assert.deepEqual((await s.versions(browser, `doc-${old.id}`)).map(v => [v.n, v.unchecked]), [[1, true]])
    const session = (await s.records.get(browser.accountId, 'agentSessions', 'ses-retry'))?.data
    assert.equal(session?.['document'], `doc-${next.id}`)
    assert.deepEqual(session?.['documents'], [`doc-${next.id}`, `doc-${old.id}`])
  }
})

test('a finished run handled late never touches what a later run made: it becomes its own document, and the conversation stays on the newer one', async () => {
  for (const [kind, name] of [['doc', 'report.md'], ['deck', 'deck.json']] as const) {
    const text = (title: string) => (kind === 'doc' ? `# ${title}\n\nNội dung ${title}.\n` : JSON.stringify({ slides: [{ layout: 'title', title, body: `Nội dung ${title}.` }] }))
    const s = await setup()
    const browser = await testSignIn(s.app, s.platform)
    const runner = s.runner(await s.pair(browser.accountId))
    const old = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-late', agent: 'claude', message: 'Làm đi' })
    await runner.finish(await runner.claim(), { [name]: text('Bản cũ') }, false)
    const release = await holdBack(s.platform, 'runs.settled.documents', old.id)

    s.platform.clock.advance(1000)
    const next = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-late', agent: 'claude', message: 'Làm lại' })
    await runner.finish(await runner.claim(), { [name]: text('Bản mới') })
    await release()
    await s.platform.outbox.drain()

    assert.equal((await s.doc(browser.accountId, `${kind}-${next.id}`)).data['title'], 'Bản mới')
    assert.deepEqual((await s.versions(browser, `${kind}-${next.id}`)).map(v => [v.n, v.run]), [[1, next.id]])
    assert.equal((await s.doc(browser.accountId, `${kind}-${old.id}`)).data['title'], 'Bản cũ')
    assert.equal((await s.records.get(browser.accountId, 'agentSessions', 'ses-late'))?.data?.['document'], `${kind}-${next.id}`)
  }
})

test('two finished runs of one conversation handled at the same moment leave it on the newer run’s document', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  for (let round = 0; round < 6; round++) {
    const sessionId = `ses-same-moment-${round}`
    const old = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId, agent: 'claude', message: 'Làm đi' })
    await runner.finish(await runner.claim(), { 'report.md': '# Bản cũ\n\nNội dung.\n' }, false)
    const releaseOld = await holdBack(s.platform, 'runs.settled.documents', old.id)
    s.platform.clock.advance(1000)
    const next = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId, agent: 'claude', message: 'Làm lại' })
    await runner.finish(await runner.claim(), { 'report.md': '# Bản mới\n\nNội dung.\n' }, false)
    const releaseNext = await holdBack(s.platform, 'runs.settled.documents', next.id)
    await Promise.all(round % 2 ? [releaseOld(), releaseNext()] : [releaseNext(), releaseOld()])
    await Promise.all([s.platform.outbox.drain(), s.platform.outbox.drain()])
    const session = (await s.records.get(browser.accountId, 'agentSessions', sessionId))?.data
    assert.equal(session?.['document'], `doc-${next.id}`)
    assert.deepEqual((session?.['documents'] as string[] | undefined)?.toSorted(), [`doc-${old.id}`, `doc-${next.id}`].toSorted())
  }
})

test('a lost run’s draft is kept aside, not applied, when its document changed since the run started', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  await s.ask(browser, 'doc-1')
  await runner.upload(await runner.claim(), { 'report.md': '# Báo cáo\n\nBản nháp.\n' }, true)
  await s.save(browser, 'doc-1', { requestId: 'edit-1', baseRev: 1, body: TAB_A })
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.platform.outbox.drain()
  assert.deepEqual((await s.doc(browser.accountId, 'doc-1')).data['body'], TAB_A)
  const [kept] = await s.versions(browser, 'doc-1')
  assert.deepEqual([kept?.applied, kept?.unchecked], [false, true])

  const restored = await s.ok<{ version: VersionSummary }>(browser, 'POST', `/api/documents/doc-1/versions/${kept?.n}/restore`, { requestId: 'take-draft' })
  assert.deepEqual([restored.version.reason, restored.version.unchecked], ['restore', true])
  const back = await s.ok<{ version: VersionSummary }>(browser, 'POST', '/api/documents/doc-1/versions/1/restore', { requestId: 'take-first' })
  assert.equal(back.version.unchecked, false)
})

test('an unfinished check is recorded whatever the reply says, and also when the person had edited the report', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const late = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-late', agent: 'claude', message: 'Viết báo cáo' })
  const spec = await runner.claim()
  const sent = await runner.upload(spec, { 'report.md': '# Báo cáo\n\nNội dung.\n' }, true)
  await runner.end(spec, { type: 'done', text: '', files: sent, unchecked: true })
  assert.deepEqual((await s.versions(browser, `doc-${late.id}`)).map(v => v.unchecked), [true])

  await s.newDocument(browser, 'doc-1', {})
  const { run } = await s.ask(browser, 'doc-1')
  const asked = await runner.claim()
  await s.save(browser, 'doc-1', { requestId: 'edit-1', baseRev: 1, body: TAB_A })
  await runner.upload(asked, { 'report.md': '# Báo cáo của Legan\n\nViết lại.\n' }, true)
  await runner.end(asked, { type: 'stopped' })
  const [kept] = await s.versions(browser, 'doc-1')
  assert.deepEqual([kept?.run, kept?.applied, kept?.unchecked], [run.id, false, true])
})

test('work on a document of a private issue starts without the issue, and says nothing of it', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'i-1', collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Salary review', description: 'Secret words', importedPrivate: true } }])
  await s.newDocument(browser, 'doc-1', { issue: 'SHUT-1' })
  assert.equal((await s.ask(browser, 'doc-1')).run.issueId, null)
  assert.doesNotMatch((await runner.claim()).prompt, /SHUT-1|Salary|Secret/)
  await s.sync(browser, [{ mutationId: 'i-2', collection: 'issues', id: 'SHUT-1', op: 'patch', data: { importedPrivate: false } }])
  assert.equal((await s.ask(browser, 'doc-1')).run.issueId, 'SHUT-1')
  assert.match((await runner.claim()).prompt, /Secret words/)
})

for (const [how, importedPrivate] of [['private', true], ['shared', false]] as const) {
  test(`what a run writes after its ${how} issue was deleted ${importedPrivate ? 'stays a document of that issue' : 'belongs to no issue'}`, async () => {
    const s = await setup()
    const browser = await testSignIn(s.app, s.platform)
    const runner = s.runner(await s.pair(browser.accountId))
    await s.sync(browser, [{ mutationId: 'i-1', collection: 'issues', id: 'SHUT-1', op: 'put', data: { title: 'Pay', team: 'mkt' } }])
    const run = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-1', issueId: 'SHUT-1', agent: 'claude', message: 'Write a memo and slides' })
    const spec = await runner.claim()
    await s.sync(browser, [{ mutationId: 'i-2', collection: 'issues', id: 'SHUT-1', op: 'patch', data: { importedPrivate } }, { mutationId: 'i-3', collection: 'issues', id: 'SHUT-1', op: 'delete' }])
    await runner.finish(spec, { 'report.md': '# Memo\n\nText.\n' })
    assert.equal((await s.doc(browser.accountId, `doc-${run.id}`)).data['issue'], importedPrivate ? 'SHUT-1' : null)
    const next = (await s.ask(browser, `doc-${run.id}`, { message: 'Make slides of it' })).run
    await runner.finish(await runner.claim(), { 'deck.json': DECK_JSON })
    assert.equal((await s.doc(browser.accountId, `deck-${next.id}`)).data['issue'], null)
    assert.deepEqual([await s.isClosed(browser.accountId, `doc-${run.id}`), await s.isClosed(browser.accountId, `deck-${next.id}`)], [importedPrivate, importedPrivate], 'slides made from it follow the same rule')
  })
}

test('what Legan makes from documents of private issues follows every one of those issues, and what it makes from others is open', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [
    ...['SHUT-1', 'SHUT-2'].map((id, i) => ({ mutationId: `i-${i}`, collection: 'issues', id, op: 'put' as const, data: { title: 'Pay', importedPrivate: true } })),
    { mutationId: 'i-9', collection: 'issues', id: 'OPEN-1', op: 'put', data: { title: 'Lease' } },
  ])
  await s.newDocument(browser, 'doc-1', { title: 'Salary memo', issue: 'SHUT-1', body: [p('x', 'Secret.')] })
  await s.newDocument(browser, 'doc-2', { title: 'Bonus memo', copiedFor: ['SHUT-2', 'OPEN-1'], body: [p('x', 'Secret.')] })
  await s.newDocument(browser, 'doc-3', { title: 'Lease memo', issue: 'OPEN-1', body: [p('x', 'May.')] })
  const deckOf = async (documentId: string, more: Record<string, unknown> = {}) => {
    const { run } = await s.ask(browser, documentId, { message: 'Make slides of it', ...more })
    await runner.finish(await runner.claim(), { 'deck.json': DECK_JSON })
    return `deck-${run.id}`
  }
  const open = async (...ids: string[]) => (await Promise.all(ids.map(async id => !(await s.isClosed(browser.accountId, id)))))
  const place = (id: string, project: string | null) => s.sync(browser, [{ mutationId: crypto.randomUUID(), collection: 'issues', id, op: 'patch', data: { project } }])
  const [first, second, third] = [await deckOf('doc-1', { sessionId: 'ses-1' }), await deckOf('doc-2'), await deckOf('doc-3')]
  assert.deepEqual((await Promise.all([first, second, third].map(async id => (await s.doc(browser.accountId, id)).data['issue']))), [null, null, 'OPEN-1'])
  assert.deepEqual(await open(first, second, third), [false, false, true])
  await place('SHUT-1', 'p-1')
  assert.deepEqual(await open(first, second, third), [true, false, true])
  await place('SHUT-1', null)
  const left = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-left', agent: 'claude', message: 'One memo of both', sources: ['doc-1', 'doc-2', 'doc-3'] })
  await runner.finish(await runner.claim(), { 'report.md': '# May\n\nText.\n' })
  assert.deepEqual(await open(`doc-${left.id}`), [true], 'they were left out from the start')
  await place('SHUT-1', 'p-1')
  await place('SHUT-2', 'p-1')
  const run = await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-2', agent: 'claude', message: 'One memo of both', sources: ['doc-1', 'doc-2', 'doc-3'] })
  const spec = await runner.claim()
  await place('SHUT-1', null)
  await place('SHUT-2', null)
  await s.sync(browser, [{ mutationId: 'd-1', collection: 'documents', id: 'doc-1', op: 'delete' }])
  await runner.finish(spec, { 'report.md': '# Both\n\nText.\n' })
  assert.deepEqual(await open(`doc-${run.id}`), [false])
  await place('SHUT-1', 'p-1')
  assert.deepEqual(await open(`doc-${run.id}`), [false], 'the other one is private still')
  await place('SHUT-2', 'p-1')
  assert.deepEqual(await open(`doc-${run.id}`), [true], 'also of one that was deleted meanwhile')
})

test('a templated document exports one Word file, the same from the page and for a channel reply, in its template’s format', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.sync(browser, [{ mutationId: 't-1', collection: 'documentTemplates', id: 'legal-memo', op: 'put', data: { id: 'legal-memo', name: 'Legal memo', guidelines: ['confidential'], fields: [{ id: 'to', label: 'To' }], format: { width: 210, height: 297, margins: { top: 25, bottom: 25, left: 30, right: 20 }, font: 'Times New Roman', size: 13, line: 1.3, indent: 0, after: 6, align: 'justify' } } }])
  await s.newDocument(browser, 'doc-memo', { title: 'Bản ghi nhớ', body: [p('m1', 'Kết luận trước.')], template: 'legal-memo', guidelines: ['confidential'], fields: { to: 'Công ty TNHH Mây Đồng', from: 'Luật sư An', date: '16/12/2026', re: 'Gia hạn' } })

  const res = await s.call(browser, 'GET', '/api/documents/doc-memo/export')
  assert.equal(res.status, 200)
  const page = new Uint8Array(await res.arrayBuffer())
  const channel = await s.documents.exportFor(browser.accountId, 'doc-memo')
  assert.deepEqual(channel?.bytes, page)
  const zip = await JSZip.loadAsync(page)
  const xml = (await zip.file('word/document.xml')?.async('string')) ?? ''
  for (const piece of ['BẢN GHI NHỚ PHÁP LÝ', 'Bảo mật, đặc quyền luật sư và khách hàng', 'Công ty TNHH Mây Đồng', 'V/v:', 'Kết luận trước.']) assert.ok(xml.includes(piece), piece)
  assert.match((await zip.file('word/styles.xml')?.async('string')) ?? '', /w:ascii="Times New Roman"/)

  await s.sync(browser, [{ mutationId: 't-2', collection: 'documentTemplates', id: 'legal-memo', op: 'delete' }])
  const plain = await s.documents.exportFor(browser.accountId, 'doc-memo')
  const plainXml = (await (await JSZip.loadAsync(plain?.bytes ?? new Uint8Array())).file('word/document.xml')?.async('string')) ?? ''
  assert.doesNotMatch(plainXml, /BẢN GHI NHỚ PHÁP LÝ/)
  assert.match(plainXml, /<w:pStyle w:val="Title"\/>/)
})

test('a report.md over the size cap is refused with a plain reason and nothing is applied', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY, issue: 'MKT-6' })
  const { run } = await s.ask(browser, 'doc-1')
  await runner.finish(await runner.claim(), { 'report.md': `# Dài\n\n${'Một đoạn rất dài. '.repeat(40_000)}\n` })
  assert.equal((await s.doc(browser.accountId, 'doc-1')).rev, 1)
  const said = (await s.activity(browser.accountId)).find(a => a['run'] === run.id && a['document'] === 'doc-1')
  assert.match(String(said?.['text']), /because report\.md has a problem:\n- report\.md: is larger than 0\.5 MB\n/)
})

test('a report.md under the size cap that would not fit in a document is refused with a plain reason', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY, issue: 'MKT-7' })
  const { run } = await s.ask(browser, 'doc-1')
  await runner.finish(await runner.claim(), { 'report.md': Array.from({ length: 12_000 }, (_, i) => `- mục ${i} ${'x'.repeat(25)}`).join('\n') })
  assert.equal((await s.doc(browser.accountId, 'doc-1')).rev, 1)
  const said = (await s.activity(browser.accountId)).find(a => a['run'] === run.id && a['document'] === 'doc-1')
  assert.match(String(said?.['text']), /- report\.md: holds more than a document can keep; make it shorter or split it into two\n/)
})

test('a run on a work item with no document tells the agent to write report.md or deck.json in the shapes Legan reads; other runs do not', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'MKT-8', op: 'put', data: { title: 'Viết báo cáo quý', team: 'mkt' } },
    { mutationId: 'i-2', collection: 'issues', id: 'MKT-9', op: 'put', data: { title: 'Sửa báo cáo', team: 'mkt', document: 'doc-9' } },
  ])
  await s.newDocument(browser, 'doc-9', { title: 'Báo cáo', body: [{ type: 'p', id: 'p1', text: 'Nội dung.' }], issue: 'MKT-9' })
  const rules = /save it as report\.md in this folder: Legan turns report\.md into the work item’s document\. If they ask for slides, save them as deck\.json/

  await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-new', issueId: 'MKT-8', agent: 'claude', message: 'Viết báo cáo' })
  const fresh = await runner.claim()
  assert.match(fresh.prompt, rules)
  assert.match(fresh.prompt, /A "chart" slide needs "chart"/)
  assert.match(fresh.prompt, /Headings with #, ## and ### only/)
  assert.ok(fresh.prompt.indexOf('report.md') < fresh.prompt.indexOf('---'), 'the rules are in the head, before the request')
  await runner.finish(fresh, { 'report.md': '# Báo cáo quý\n\nNội dung.\n' })

  await s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-new', issueId: 'MKT-8', agent: 'claude', message: 'Thêm một dòng' })
  const next = await runner.claim()
  assert.doesNotMatch(next.prompt, rules)
  assert.deepEqual(next.inputs.map(i => i.path), ['report.md'])
  await runner.finish(next, {})

  for (const start of [
    () => s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-linked', issueId: 'MKT-9', agent: 'claude', message: 'Sửa' }),
    () => s.runs.start(browser.accountId, { startedBy: browser.accountId, sessionId: 'ses-plain', agent: 'claude', message: 'Chỉ trả lời' }),
  ]) {
    await start()
    const spec = await runner.claim()
    assert.doesNotMatch(spec.prompt, rules)
    await runner.finish(spec, {})
  }
  await s.ask(browser, 'doc-9')
  const asked = await runner.claim()
  assert.doesNotMatch(asked.prompt, rules)
  assert.equal(asked.prompt.split('The document is the file report.md').length, 2)
})

test('asking Legan to edit a document or a deck tells the agent to change only what was asked and keep the person’s text', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.newDocument(browser, 'doc-keep', { title: 'Báo cáo', body: BODY })
  await s.newDocument(browser, 'deck-keep', { kind: 'deck', title: 'Slide', slides: [{ id: 's1', layout: 'title', title: 'Mở đầu', body: '', notes: '', source: '' }] })
  await s.ask(browser, 'doc-keep', { message: 'Thêm phần kết luận.' })
  assert.match((await runner.claim()).prompt, /Make only the change the person asks for\. Keep every other part as it is, word for word, including text the person wrote[\s\S]*---[\s\S]*Thêm phần kết luận\./)
  await s.ask(browser, 'deck-keep', { message: 'Thêm một slide cuối.' })
  assert.match((await runner.claim()).prompt, /Make only the change the person asks for\. Keep every other slide and field as it is, word for word/)
})

test('a run on a templated document is told the template, each field with its value, and each guideline as a sentence, from the workspace’s own templates', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  for (const { id } of await s.records.list(browser.accountId, 'computers')) await s.ok(browser, 'PUT', `/api/machines/${id}/at-once`, { atOnce: 4 })
  await s.sync(browser, [
    { mutationId: 't-1', collection: 'documentTemplates', id: 'legal-memo', op: 'put', data: { id: 'legal-memo', name: 'Legal memo', standard: 'House style', guidelines: ['legal-citation', 'answer-first'], fields: [{ id: 'to', label: 'To', required: true }, { id: 'from', label: 'From', required: true }, { id: 're', label: 'Subject' }] } },
    { mutationId: 'g-1', collection: 'documentGuidelines', id: 'legal-citation', op: 'put', data: { id: 'legal-citation', name: 'Cite clauses and laws', text: 'Dẫn chiếu đầy đủ điều, khoản và tên văn bản.' } },
    { mutationId: 'g-2', collection: 'documentGuidelines', id: 'answer-first', op: 'put', data: { id: 'answer-first', name: 'Answer first', text: 'Nêu kết luận ngay đoạn đầu.' } },
  ])
  const memo = [{ type: 'h', level: 1, id: 'm1', text: 'I. Tóm tắt' }, p('m2', '')]
  await s.newDocument(browser, 'doc-memo', { title: 'Legal memo', body: memo, template: 'legal-memo', guidelines: ['legal-citation', 'answer-first'], fields: { to: 'Công ty TNHH Mây Đồng, ông Nguyễn Văn An', from: '', re: 'Gia hạn hợp đồng thuê' } })
  await s.newDocument(browser, 'doc-plain', { title: 'Báo cáo', body: BODY })

  await s.ask(browser, 'doc-memo', { message: 'Draft the body from the fields' })
  const spec = await runner.claim()
  const head = spec.prompt.split('---')[0] ?? ''
  assert.match(head, /“Legal memo” is made from the template “Legal memo” \(House style\)\./)
  assert.match(head, /- To: Công ty TNHH Mây Đồng, ông Nguyễn Văn An\n- From: not filled in yet\n- Subject: Gia hạn hợp đồng thuê/)
  assert.match(head, /- Cite clauses and laws: Dẫn chiếu đầy đủ điều, khoản và tên văn bản\.\n- Answer first: Nêu kết luận ngay đoạn đầu\./)
  assert.ok(head.indexOf('the file report.md') < head.indexOf('is made from the template'))

  await s.sync(browser, [{ mutationId: 't-2', collection: 'documentTemplates', id: 'legal-memo', op: 'patch', data: { name: 'Our memo', fields: [{ id: 'to', label: 'Client' }, { id: 'from', label: 'From' }, { id: 're', label: 'Subject' }] } }])
  await s.ask(browser, 'doc-memo', { message: 'Viết lại' })
  const renamed = (await runner.claim()).prompt
  assert.match(renamed, /made from the template “Our memo” \(House style\)\./)
  assert.match(renamed, /- Client: Công ty TNHH Mây Đồng/)

  await s.sync(browser, [{ mutationId: 't-3', collection: 'documentTemplates', id: 'legal-memo', op: 'delete' }])
  await s.ask(browser, 'doc-memo', { message: 'Viết lại' })
  const gone = (await runner.claim()).prompt
  assert.match(gone, /- to: Công ty TNHH Mây Đồng, ông Nguyễn Văn An/)
  assert.match(gone, /- Answer first: Nêu kết luận ngay đoạn đầu\./)

  await s.ask(browser, 'doc-plain')
  assert.doesNotMatch((await runner.claim()).prompt, /template|guideline/i)
})

const shape = (inputs: ReadonlyArray<{ path: string; document?: string }>) => inputs.map(i => ({ path: i.path, document: i.document }))

test('each input that copies a document names that document on the run view and the synced run; a real file names none', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const first = await startWork(s, browser, { sessionId: 'ses-inputs', title: 'Thị trường', message: 'Viết báo cáo thị trường' })
  await runner.finish(await runner.claim(), { 'report.md': '# Thị trường văn phòng\n\nGiá thuê tăng.\n' })
  const report = `doc-${first.id}`
  const slides = await startWork(s, browser, { sessionId: 'ses-inputs', documentId: report, message: 'Làm slide từ báo cáo này' })
  await runner.finish(await runner.claim(), { 'deck.json': DECK_JSON })
  const deck = `deck-${slides.id}`
  const notes = await s.files.put(browser.accountId, { name: 'ghi chú.txt', body: new TextEncoder().encode('Giá thuê quý 2.'), source: 'upload' })

  const follow = await startWork(s, browser, { sessionId: 'ses-inputs', message: 'Thêm slide cảm ơn', files: [{ fileId: notes.id }] })
  const spec = await runner.claim()
  const expected = [
    { path: 'inputs/ghi chú.txt', document: undefined },
    { path: 'deck.json', document: deck },
    { path: 'reference/Thị trường văn phòng.md', document: report },
  ]
  assert.deepEqual(spec.inputs.map(i => i.path), expected.map(i => i.path))
  assert.ok(spec.inputs.every(i => !('document' in i)))
  const { run } = await s.ok<{ run: RunView }>(browser, 'GET', `/api/runs/${follow.id}`)
  assert.equal(run.documentId, null)
  assert.deepEqual(shape(run.inputs), expected)
  assert.ok(!('document' in (run.inputs.find(i => i.path === 'inputs/ghi chú.txt') ?? {})))
  const synced = (await s.records.get<string>(browser.accountId, 'agentRuns', follow.id))?.data ?? {}
  assert.deepEqual(shape(synced['inputs'] as Array<{ path: string; document?: string }>), expected)
  assert.deepEqual(synced['inputs'], run.inputs)
})

test('a request in Work that names a template makes a templated document; none named, an unknown id or a broken template.json makes a plain one', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [
    { mutationId: 't-1', collection: 'documentTemplates', id: 'legal-memo', op: 'put', data: { id: 'legal-memo', name: 'Legal memo', summary: 'Privileged advice to a client.', guidelines: ['legal-citation'], fields: [{ id: 'to', label: 'To' }, { id: 'from', label: 'From' }, { id: 're', label: 'Subject' }] } },
    { mutationId: 't-2', collection: 'documentTemplates', id: 'gone', op: 'put', data: { id: 'gone', name: 'Old memo' } },
    { mutationId: 't-3', collection: 'documentTemplates', id: 'gone', op: 'delete' },
  ])
  const memo = '## I. Tóm tắt\n\nGia hạn trước 31/12.\n'

  const named = await startWork(s, browser, { sessionId: 'ses-memo', title: 'Bản ghi nhớ', message: 'Viết Legal memo cho Công ty Mây Đồng về gia hạn hợp đồng thuê' })
  const spec = await runner.claim()
  const head = spec.prompt.split('---')[0] ?? ''
  assert.match(head, /Use one only when the person names it or plainly asks for that kind of document; never pick one by guess\./)
  assert.match(head, /- "legal-memo": “Legal memo”, Privileged advice to a client\. Fields: "to" \(To\), "from" \(From\), "re" \(Subject\)\./)
  assert.doesNotMatch(head, /Old memo/)
  await runner.finish(spec, { 'report.md': memo, 'template.json': JSON.stringify({ template: 'legal-memo', fields: { to: '  Công ty Mây Đồng ', re: 'Gia hạn', bogus: 'x', from: 5 }, guidelines: ['made-up'] }) })
  const made = await s.doc(browser.accountId, `doc-${named.id}`)
  assert.equal(made.data['template'], 'legal-memo')
  assert.deepEqual(made.data['fields'], { to: 'Công ty Mây Đồng', from: '', re: 'Gia hạn' })
  assert.deepEqual(made.data['guidelines'], ['legal-citation'])

  for (const [i, extra] of ([{}, { 'template.json': JSON.stringify({ template: 'gone', fields: { to: 'x' } }) }, { 'template.json': JSON.stringify({ template: 'nope' }) }, { 'template.json': '{ not json' }] as Record<string, string>[]).entries()) {
    const plain = await startWork(s, browser, { sessionId: `ses-plain-${i}`, title: 'Báo cáo', message: 'Viết báo cáo thị trường' })
    await runner.finish(await runner.claim(), { 'report.md': memo, ...extra })
    const doc = await s.doc(browser.accountId, `doc-${plain.id}`)
    assert.equal(doc.data['updatedBy'], 'legan', String(i))
    assert.deepEqual([doc.data['template'], doc.data['fields'], doc.data['guidelines']], [undefined, undefined, undefined], String(i))
  }
})

test('a request typed in Work with no work item turns report.md into a document linked to the conversation, and later requests there edit it as new versions', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 'p-1', collection: 'projects', id: 'prj-1', op: 'put', data: { name: 'Quý 1', team: 'mkt' } }])

  const first = await startWork(s, browser, { sessionId: 'ses-work', projectId: 'prj-1', title: 'Báo cáo thị trường', message: 'Viết báo cáo thị trường' })
  assert.equal(first.projectId, 'prj-1')
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs, [])
  const head = spec.prompt.split('---')[0] ?? ''
  assert.match(head, /save it as report\.md in this folder: Legan turns report\.md into a document the person can open and edit in Legan\./)
  assert.match(head, /save them as deck\.json in this folder: Legan turns deck\.json into a slide deck the person can open and edit in Legan\./)
  assert.doesNotMatch(spec.prompt, /the work item’s/)
  assert.match(head, /\nIn your reply, call the result the document or the slides, never report\.md or deck\.json: the person sees it in Legan, not as a file\.\n/)
  await runner.finish(spec, { 'report.md': '# Thị trường văn phòng\n\nGiá thuê tăng.\n', 'notes.txt': 'x' })

  const id = `doc-${first.id}`
  assert.deepEqual(await liveDocuments(s, browser.accountId), [id])
  const made = await s.doc(browser.accountId, id)
  assert.deepEqual([made.rev, made.data['title'], made.data['issue'], made.data['project'], made.data['team'], made.data['owner'], made.data['createdBy']], [1, 'Thị trường văn phòng', null, 'prj-1', 'mkt', null, 'legan'])
  assert.deepEqual((made.data['body'] as Array<{ text: string }>).map(b => b.text), ['Giá thuê tăng.'])
  assert.equal((await sessionOf(s, browser.accountId, 'ses-work'))['document'], id)
  assert.deepEqual((await s.versions(browser, id)).map(v => [v.n, v.reason, v.run]), [[1, 'agent', first.id]])
  assert.equal((await s.activity(browser.accountId)).filter(a => a['run'] === first.id && a['document']).length, 0)

  const second = await startWork(s, browser, { sessionId: 'ses-work', documentId: id, message: 'Thêm phần chi phí' })
  const next = await runner.claim()
  assert.deepEqual(next.inputs.map(i => i.path), ['report.md'])
  const markdown = await runner.input(next, 'report.md')
  assert.equal(markdown, 'Giá thuê tăng.\n')
  const nextHead = next.prompt.split('---')[0] ?? ''
  assert.match(nextHead, /This request is about the document “Thị trường văn phòng”, and it is the file report\.md in this folder\./)
  assert.match(nextHead, /\nIts title “Thị trường văn phòng” is kept apart: report\.md holds only the body, so do not add the title as a heading and do not mention that it is not there\.\n/)
  assert.match(nextHead, /\nIn your reply, call it the document, never report\.md: the person sees it in Legan as a document they can open and edit, not as a file\.\n/)
  await runner.finish(next, { 'report.md': `${markdown}\n## Chi phí\n\n20 triệu một tháng.\n` })
  assert.deepEqual((await s.versions(browser, id)).map(v => [v.n, v.reason, v.run]), [[2, 'agent', second.id], [1, 'agent', first.id]])
  assert.equal((await s.doc(browser.accountId, id)).rev, 2)

  const third = await startWork(s, browser, { sessionId: 'ses-work', message: 'Rút gọn phần chi phí' })
  const plain = await runner.claim()
  assert.deepEqual(plain.inputs.map(i => i.path), ['report.md'])
  assert.match(plain.prompt.split('---')[0] ?? '', /This conversation already has the document “Thị trường văn phòng”, and it is the file report\.md in this folder\./)
  await runner.finish(plain, { 'report.md': 'Giá thuê tăng.\n\n## Chi phí\n\n20 triệu.\n' })
  assert.deepEqual((await s.versions(browser, id)).map(v => [v.n, v.reason, v.run]).slice(0, 1), [[3, 'agent', third.id]])
  assert.deepEqual(await liveDocuments(s, browser.accountId), [id])

  const racing = await startWork(s, browser, { sessionId: 'ses-work', documentId: id, message: 'Viết lại hết' })
  const raced = await runner.claim()
  const now = await s.doc(browser.accountId, id)
  const person = (now.data['body'] as unknown[]).concat([p('mine', 'Tôi vừa sửa.')])
  assert.equal((await s.save(browser, id, { requestId: 'person-edit', baseRev: now.rev, body: person })).status, 'saved')
  await runner.finish(raced, { 'report.md': '# Khác\n\nLegan viết lại.\n' })
  const kept = await s.doc(browser.accountId, id)
  assert.deepEqual(kept.data['body'], person)
  const [notApplied] = await s.versions(browser, id)
  assert.deepEqual([notApplied?.reason, notApplied?.run, notApplied?.applied], ['agent_not_applied', racing.id, false])
  assert.deepEqual((await s.version(browser, id, notApplied?.n ?? 0)).body?.map(b => ('text' in b ? b.text : '')), ['Khác', 'Legan viết lại.'])

  const count = (await s.versions(browser, id)).length
  const quiet = await startWork(s, browser, { sessionId: 'ses-work', documentId: id, message: 'Trong file này có gì?' })
  await runner.finish(await runner.claim(), { 'answer.txt': 'Một báo cáo.' })
  assert.equal((await s.runs.get(browser.accountId, quiet.id))?.state, 'done')
  assert.deepEqual([(await s.doc(browser.accountId, id)).rev, (await s.versions(browser, id)).length], [kept.rev, count])
  assert.deepEqual(await liveDocuments(s, browser.accountId), [id])
})

for (const [name, message, lines] of [
  ['Office rules', 'Write a document called Office rules with exactly these four rules, one per line, and nothing else: Lock the door. Water the plants. Turn off the lights. Clean the kitchen.', ['Lock the door.', 'Water the plants.', 'Turn off the lights.', 'Clean the kitchen.']],
  ['Nội quy văn phòng', 'Viết một văn bản tên là Nội quy văn phòng, chỉ gồm đúng bốn quy định sau, mỗi quy định một dòng, không thêm gì khác: Khóa cửa. Tưới cây. Tắt đèn. Dọn bếp.', ['Khóa cửa.', 'Tưới cây.', 'Tắt đèn.', 'Dọn bếp.']],
] as const) test(`a new document is named ${name} as the person asked, and its text holds only the lines they gave`, async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const run = await startWork(s, browser, { sessionId: 'ses-rules', title: message.slice(0, 60), message })
  const spec = await runner.claim()
  assert.match(spec.prompt, /Start report\.md with one line, “# ” and the document’s title: the name the person gave it/)
  await runner.finish(spec, { 'report.md': `# ${name}\n\n${lines.join('\n\n')}\n` })
  const { data } = await s.doc(browser.accountId, `doc-${run.id}`)
  assert.equal(data['title'], name)
  assert.deepEqual((data['body'] as Array<{ type: string; text: string }>).map(block => [block.type, block.text]), lines.map(line => ['p', line]))
})

test('a request in Work that saves no report.md or deck.json makes no document; a new document takes the conversation title, then Untitled', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const asked = await startWork(s, browser, { sessionId: 'ses-ask', title: 'Hỏi về hợp đồng', message: 'Trong file này có gì?' })
  await runner.finish(await runner.claim(), {})
  await startWork(s, browser, { sessionId: 'ses-ask-2', message: 'Tóm tắt giúp tôi' })
  await runner.finish(await runner.claim(), { 'summary.txt': 'Tóm tắt.' })
  assert.equal((await s.runs.get(browser.accountId, asked.id))?.state, 'done')
  assert.deepEqual(await liveDocuments(s, browser.accountId), [])
  assert.equal((await sessionOf(s, browser.accountId, 'ses-ask'))['document'], null)

  const named = await startWork(s, browser, { sessionId: 'ses-named', title: 'Thư mời khách hàng', message: 'Viết thư mời' })
  await runner.finish(await runner.claim(), { 'report.md': 'Kính gửi quý khách.\n' })
  const untitled = await startWork(s, browser, { sessionId: 'ses-untitled', message: 'Viết một đoạn' })
  await runner.finish(await runner.claim(), { 'report.md': 'Một đoạn.\n' })
  assert.equal((await s.doc(browser.accountId, `doc-${named.id}`)).data['title'], 'Thư mời khách hàng')
  assert.equal((await s.doc(browser.accountId, `doc-${untitled.id}`)).data['title'], 'Untitled')
  assert.equal((await sessionOf(s, browser.accountId, 'ses-untitled'))['document'], `doc-${untitled.id}`)
})

test('a request in Work that saves deck.json makes a deck linked to the conversation, and delivering the finish twice makes one', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  const run = await startWork(s, browser, { sessionId: 'ses-deck', title: 'Slide ra mắt', message: 'Làm slide ra mắt' })
  await runner.finish(await runner.claim(), { 'deck.json': JSON.stringify({ slides: [{ layout: 'title', title: 'Ra mắt quý 1' }, { layout: 'section', title: 'Kế hoạch' }] }) })
  const id = `deck-${run.id}`
  const made = await s.doc(browser.accountId, id)
  assert.deepEqual([made.data['kind'], made.data['title'], (made.data['slides'] as unknown[]).length, made.data['issue']], ['deck', 'Ra mắt quý 1', 2, null])
  assert.equal((await sessionOf(s, browser.accountId, 'ses-deck'))['document'], id)

  const before = await s.records.changesSince(browser.accountId, 0)
  assert.equal(await s.redeliver(browser.accountId, run), 1)
  assert.equal(await s.redeliver(browser.accountId, run), 1)
  assert.deepEqual(await s.records.changesSince(browser.accountId, 0), before)
  assert.deepEqual(await liveDocuments(s, browser.accountId), [id])
  assert.equal((await s.versions(browser, id)).length, 1)

  const next = await startWork(s, browser, { sessionId: 'ses-deck', documentId: id, message: 'Thêm slide cuối' })
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(i => i.path), ['deck.json'])
  assert.match(spec.prompt, /\nIn your reply, call it the slides, never deck\.json: the person sees it in Legan as a deck they can open and edit, not as a file\.\n/)
  assert.doesNotMatch(spec.prompt, /is kept apart/)
  const slides = JSON.parse(await runner.input(spec, 'deck.json')) as { slides: unknown[] }
  await runner.finish(spec, { 'deck.json': JSON.stringify({ slides: [...slides.slides, { layout: 'section', title: 'Cảm ơn' }] }) })
  assert.deepEqual((await s.versions(browser, id)).map(v => [v.n, v.reason, v.run]), [[2, 'agent', next.id], [1, 'agent', run.id]])
})

test('a conversation later tied to a work item keeps one document: a work item with none adopts the conversation’s, and one with a document keeps its own', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [
    { mutationId: 'i-1', collection: 'issues', id: 'MKT-40', op: 'put', data: { title: 'Báo cáo thị trường', team: 'mkt' } },
    { mutationId: 'i-2', collection: 'issues', id: 'MKT-41', op: 'put', data: { title: 'Báo cáo thuê', team: 'mkt', document: 'doc-41' } },
  ])
  await s.newDocument(browser, 'doc-41', { title: 'Báo cáo thuê', body: BODY, issue: 'MKT-41' })

  const first = await startWork(s, browser, { sessionId: 'ses-tie', message: 'Viết báo cáo' })
  await runner.finish(await runner.claim(), { 'report.md': '# Báo cáo\n\nBản đầu.\n' })
  const id = `doc-${first.id}`
  const tied = await startWork(s, browser, { sessionId: 'ses-tie', issueId: 'MKT-40', message: 'Thêm một dòng' })
  const spec = await runner.claim()
  assert.match(spec.prompt.split('---')[0] ?? '', /This conversation already has the document “Báo cáo”/)
  await runner.finish(spec, { 'report.md': '# Báo cáo\n\nBản đầu.\n\nMột dòng nữa.\n' })
  assert.equal((await s.records.get(browser.accountId, 'issues', 'MKT-40'))?.data?.['document'], id)
  assert.deepEqual((await s.versions(browser, id)).map(v => [v.n, v.run]), [[2, tied.id], [1, first.id]])
  const later = await startWork(s, browser, { sessionId: 'ses-other', issueId: 'MKT-40', message: 'Sửa tiêu đề' })
  assert.match((await runner.claim().then(async c => { await runner.finish(c, { 'report.md': '# Báo cáo mới\n\nBản đầu.\n\nMột dòng nữa.\n' }); return c })).prompt, /This work item already has the document “Báo cáo”/)
  assert.equal((await s.versions(browser, id))[0]?.run, later.id)
  assert.deepEqual(await liveDocuments(s, browser.accountId), ['doc-41', id].toSorted())

  const own = await startWork(s, browser, { sessionId: 'ses-tie', issueId: 'MKT-41', message: 'Thêm phần chi phí' })
  const onIssue = await runner.claim()
  assert.match(onIssue.prompt.split('---')[0] ?? '', /This work item already has the document “Báo cáo thuê”/)
  await runner.finish(onIssue, { 'report.md': `${await runner.input(onIssue, 'report.md')}\nChi phí.\n` })
  assert.equal((await s.versions(browser, 'doc-41'))[0]?.run, own.id)
  assert.equal((await s.records.get(browser.accountId, 'issues', 'MKT-41'))?.data?.['document'], 'doc-41')
  assert.equal((await sessionOf(s, browser.accountId, 'ses-tie'))['document'], 'doc-41')
  assert.deepEqual(await liveDocuments(s, browser.accountId), ['doc-41', id].toSorted())
})
