import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { Need } from '../../../../shared/index.ts'
import type { Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { documents } from '../documents/index.ts'
import { factory } from '../factory/index.ts'
import { files } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand, type RunSpec } from '../machines/index.ts'
import { runs, type RunsHandle } from '../runs/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { needs, type NeedsHandle } from './index.ts'
import { officeNeeds, readKnown } from './office.ts'

let handles: { machines: MachinesHandle; records: WorkspaceHandle; runs: RunsHandle; needs: NeedsHandle } | undefined
const probe: Module = {
  name: 'probe',
  migrations: NO_MIGRATIONS,
  start(_platform, use) {
    handles = { machines: use(machines), records: use(workspace), runs: use(runs), needs: use(needs) }
    handles.machines.workSwitch(async () => null)
    return {}
  },
}
const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, factory, needs, probe])
after(() => platform.close())
setPollHold(platform, 0)
const h = handles!

const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.341', model: 'sonnet' }

const settingsOf = (timeZone: string, enabled = false) => ({ value: { features: { factory: { enabled } }, notifications: { draftReady: false, agentInput: false }, workspace: { fiscalMonth: 'January', timeZone, region: '' } } })

async function person() {
  const who = await testSignIn(app, platform)
  const { accountId } = who
  let writes = 0
  const write = async (collection: string, id: string, data: Record<string, unknown>, op: 'put' | 'patch' | 'delete' = 'put') => {
    const [result] = await h.records.mutate<string>(accountId, 'browser', [{ mutationId: `w-${++writes}`, collection, id, op, ...(op !== 'delete' && { data }) }])
    assert.equal(result?.status, 'applied')
  }
  assert.equal(await h.needs.zone(accountId), null)
  await write('storeValues', 'settings', settingsOf('Asia/Ho_Chi_Minh'))
  assert.equal(await h.needs.zone(accountId), 'Asia/Ho_Chi_Minh')
  const send = (method: string, path: string, body: unknown, token?: string) =>
    app.request(path, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })
  const pair = async (owner = accountId) => {
    const { code } = await h.machines.createPairingCode(accountId, owner)
    return (await (await send('POST', '/api/runner/pair', { code, name: 'Laptop', os: 'Ubuntu' })).json() as { token: string }).token
  }
  const token = await pair()
  const claim = async (runner = token): Promise<RunSpec> => {
    const { commands } = (await (await send('POST', '/api/runner/poll', { agents: [CLAUDE], running: [], version: LATEST_RUNNER_VERSION, closes: true }, runner)).json()) as { commands: RunnerCommand[] }
    const spec = commands.flatMap(one => (one.type === 'run' ? [one.run] : []))[0]
    if (!spec) throw new Error('nothing claimed')
    return spec
  }
  const report = async (spec: RunSpec, event: Record<string, unknown>, runner = token) =>
    assert.equal((await send('POST', `/api/runner/runs/${spec.id}/events`, { leaseToken: spec.leaseToken, events: [{ seq: 1, ...event }] }, runner)).status, 200)
  const save = async (spec: RunSpec, path: string, text: string): Promise<string> => {
    const form = new FormData()
    form.set('leaseToken', spec.leaseToken)
    form.set('path', path)
    form.set('file', new Blob([text]), path)
    const res = await app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form })
    assert.equal(res.status, 200)
    return ((await res.json()) as { fileId: string }).fileId
  }
  const start = (sessionId: string, extra: Partial<Parameters<RunsHandle['start']>[1]> = {}) =>
    h.runs.start(accountId, { startedBy: accountId, sessionId, agent: 'claude', title: `Chat ${sessionId}`, message: 'Tóm tắt hợp đồng', ...extra })
  const ends = async (sessionId: string, event: Record<string, unknown>, extra: Partial<Parameters<RunsHandle['start']>[1]> = {}) => {
    const run = await start(sessionId, extra)
    const spec = await claim()
    assert.equal(spec.id, run.id)
    platform.clock.advance(1000)
    await report(spec, event)
    return run.id
  }
  const list = async (): Promise<Need[]> => {
    const res = await app.request('/api/needs', { headers: who.headers })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    return ((await res.json()) as { needs: Need[] }).needs
  }
  const ids = async () => (await list()).map(one => one.id).toSorted()
  return { accountId, headers: who.headers, pair, write, claim, report, save, start, ends, list, ids }
}

const DONE = { type: 'done', text: 'Ready.' }
const ASKS = { type: 'question', text: 'Which year?' }
const FAILS = { type: 'failed', error: 'Out of credit.' }

test('personal Today shows only the owner’s waiting question after a member joins', async t => {
  const owner = await person()
  const address = 'member@example.test'
  const member = await testSignIn(app, platform, address)
  platform.config.invitesOpenFor = new Set([owner.accountId])
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers: owner.headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  await membersFor(platform.db, owner.accountId).allowSeveral()
  const invite = await app.request('/api/members/invitations', { method: 'POST', headers: owner.headers, body: JSON.stringify({ address, role: 'Member', name: 'Taylor' }) })
  assert.ok(invite.ok, await invite.text())
  const inbox = await app.request('/api/auth/invitations', { headers: member.headers })
  const [entry] = (await inbox.json() as { invitations: { id: string }[] }).invitations
  assert.ok(entry)
  const joined = await app.request('/api/auth/invitations/' + entry.id, { method: 'POST', headers: member.headers, body: JSON.stringify({ accept: true, name: 'Member' }) })
  assert.equal((await joined.json() as { status: string }).status, 'accepted')
  const own = await owner.ends('ses-owner', ASKS)
  const token = await owner.pair(member.accountId)
  const other = await owner.start('ses-member', { startedBy: member.accountId, title: 'Private member title' })
  const spec = await owner.claim(token)
  assert.equal(spec.id, other.id)
  await owner.report(spec, { type: 'question', text: 'Private question?' }, token)
  assert.equal((await h.runs.get(owner.accountId, other.id))?.state, 'waiting_input')
  assert.equal((await app.request('/api/needs', { headers: { ...member.headers, 'x-legan-workspace': owner.accountId } })).status, 404)
  assert.deepEqual((await owner.list()).map(row => [row.id, row.title]), [[`waiting:${own}`, 'Chat ses-owner']])
  assert.equal(await h.needs.sharedIssueNotice(owner.accountId, other.id), undefined)

  await t.test('only a notice can include a member’s shared issue while its source is readable', async () => {
    await owner.write('teams', 'all', { name: 'All', access: 'open', members: [] })
    await owner.write('issues', 'ABC-12', { title: 'Client memo', status: 'todo', team: 'all', project: null })
    const reader = { workspace: owner.accountId, person: member.accountId }
    const [created] = await h.records.mutate<string>(reader, 'browser', [{
      collection: 'documents', id: 'source', mutationId: 'create', op: 'put',
      data: { title: 'Source', body: [], owner: member.accountId, visibility: 'Workspace', draft: false, access: [] },
    }])
    assert.equal(created?.status, 'applied')
    const shared = await owner.start('ses-shared', { startedBy: member.accountId, issueId: 'ABC-12', sources: ['source'] })
    const job = await owner.claim(token)
    assert.equal(job.id, shared.id)
    await owner.report(job, ASKS, token)
    const notice = () => h.needs.sharedIssueNotice(owner.accountId, shared.id)
    assert.equal((await notice())?.title, 'Client memo')
    assert.deepEqual(await owner.ids(), [`waiting:${own}`])
    const personal = await owner.ends('ses-personal', ASKS, { sources: ['source'] })
    assert.ok((await owner.ids()).includes(`waiting:${personal}`))
    const [closed] = await h.records.mutate<string>(reader, 'browser', [{
      collection: 'documents', id: 'source', mutationId: 'restrict', op: 'patch', baseRev: created.record.rev, data: { visibility: 'Restricted' },
    }])
    assert.equal(closed?.status, 'applied')
    assert.equal(await notice(), undefined)
    assert.deepEqual(await owner.ids(), [`waiting:${own}`])
  })
})

test('one fact of each kind gives exactly those rows, newest first, with both notices switched off', async () => {
  const p = await person()
  const day = platform.clock.now().toISOString().slice(0, 10)
  await p.write('issues', 'ADV-1', { title: 'Client alert', status: 'in-progress', project: 'launch', dueDate: '2020-01-05' })
  await p.write('issues', 'ADV-2', { title: 'Later', status: 'todo', dueDate: '2099-01-01' })
  await p.write('issues', 'ADV-3', { title: 'Finished work', status: 'done', dueDate: day })
  const waiting = await p.ends('ses-waiting', ASKS, { issueId: 'ADV-1' })
  const finished = await p.ends('ses-finished', DONE)
  const failed = await p.ends('ses-failed', FAILS)
  platform.clock.advance(1000)
  const working = await p.start('ses-working')
  await p.claim()
  const rows = await p.list()
  assert.deepEqual(rows.map(one => [one.id, one.reason, one.step]), [
    [`working:${working.id}`, 'working', 'Working'],
    [`failed:${failed}`, 'failed', 'See what went wrong'],
    [`finished:${finished}`, 'finished', 'Check the result'],
    [`waiting:${waiting}`, 'waiting', 'Answer Legan'],
    ['due:ADV-1:2020-01-05', 'due', 'Finish it or move the date'],
  ])
  assert.deepEqual(rows.map(one => one.since), rows.map(one => one.since).toSorted().toReversed())
  assert.deepEqual(rows.find(one => one.reason === 'waiting'), {
    id: `waiting:${waiting}`, since: rows.find(one => one.reason === 'waiting')!.since, reason: 'waiting', product: 'office', title: 'Client alert', key: 'ADV-1', project: 'launch',
    path: '/issue/ADV-1', step: 'Answer Legan', count: 1, issue: 'ADV-1', session: 'ses-waiting', run: waiting,
  })
  assert.deepEqual(rows.find(one => one.reason === 'due'), {
    id: 'due:ADV-1:2020-01-05', since: '2020-01-04T17:00:00.000Z', reason: 'due', product: 'office', title: 'Client alert', key: 'ADV-1', project: 'launch',
    path: '/issue/ADV-1', step: 'Finish it or move the date', count: 1, issue: 'ADV-1', session: null, run: null,
  })
  const chat = rows.find(one => one.reason === 'finished')!
  assert.deepEqual([chat.title, chat.key, chat.path, chat.issue], ['Chat ses-finished', null, '/work/ses-finished', null])
  assert.deepEqual(await h.records.list(p.accountId, 'inbox'), [])
  assert.deepEqual(await p.list(), rows)
})

test('a result or a failure leaves when its chat was seen up to its end, stays while only its start was seen, and comes back when that is undone', async () => {
  const p = await person()
  const before = platform.clock.now().toISOString()
  const done = await p.ends('ses-done', DONE)
  const failed = await p.ends('ses-failed', FAILS)
  for (const id of ['ses-done', 'ses-failed']) await p.write('agentSessions', id, { seenAt: before }, 'patch')
  assert.deepEqual(await p.ids(), [`failed:${failed}`, `finished:${done}`].toSorted())
  for (const id of ['ses-done', 'ses-failed']) {
    const activities = (await h.records.get(p.accountId, 'agentSessions', id))?.data?.activities
    await p.write('agentSessions', id, { seenAt: activities?.at(-1)?.at }, 'patch')
  }
  assert.deepEqual(await p.ids(), [])
  for (const id of ['ses-done', 'ses-failed']) await p.write('agentSessions', id, { seenAt: id === 'ses-done' ? '' : before }, 'patch')
  assert.deepEqual(await p.ids(), [`failed:${failed}`, `finished:${done}`].toSorted())
})

test('a question leaves when it is answered or its work is closed, not when it is only seen', async () => {
  const p = await person()
  await p.write('issues', 'ADV-1', { title: 'Client alert', status: 'todo' })
  const run = await p.ends('ses-ask', ASKS, { issueId: 'ADV-1' })
  await p.write('agentSessions', 'ses-ask', { seenAt: '2999-01-01T00:00:00.000Z' }, 'patch')
  assert.deepEqual(await p.ids(), [`waiting:${run}`])
  for (const status of ['done', 'canceled']) {
    await p.write('issues', 'ADV-1', { status }, 'patch')
    assert.deepEqual(await p.ids(), [])
  }
  await p.write('issues', 'ADV-1', { status: 'todo' }, 'patch')
  for (const field of ['doneAt', 'archivedAt']) {
    await p.write('agentSessions', 'ses-ask', { [field]: platform.clock.now().toISOString() }, 'patch')
    assert.deepEqual(await p.ids(), [])
    await p.write('agentSessions', 'ses-ask', { [field]: null }, 'patch')
  }
  const next = await h.runs.answer(p.accountId, run, { startedBy: p.accountId, text: '2026' })
  assert.deepEqual(await p.ids(), [`working:${next.id}`])
})

test('the same failure keeps its id over two calls, and a second failure gets a new one', async () => {
  const p = await person()
  const first = await p.ends('ses-fail', FAILS)
  assert.deepEqual(await p.ids(), [`failed:${first}`])
  assert.deepEqual(await p.ids(), [`failed:${first}`])
  const again = await h.runs.rerun(p.accountId, first, { startedBy: p.accountId })
  assert.deepEqual(await p.ids(), [`working:${again.id}`])
  await p.report(await p.claim(), FAILS)
  assert.deepEqual(await p.ids(), [`failed:${again.id}`])
  assert.notEqual(again.id, first)
})

test('a run the person stopped gives no row, and one that stopped by itself or was lost is a failure', async () => {
  const p = await person()
  const queued = await p.start('ses-queued')
  await h.runs.stop(p.accountId, queued.id)
  const asked = await p.start('ses-asked')
  const spec = await p.claim()
  await h.runs.stop(p.accountId, asked.id)
  assert.deepEqual((await p.list()).map(one => one.step), ['Stopping'])
  await p.report(spec, { type: 'stopped' })
  assert.deepEqual(await p.ids(), [])
  const alone = await p.ends('ses-alone', { type: 'stopped' })
  const lost = await p.start('ses-lost')
  await p.report(await p.claim(), { type: 'started' })
  platform.clock.advance(120_000)
  await h.runs.sweep()
  assert.deepEqual((await p.list()).map(one => [one.id, one.step]).toSorted(), [[`failed:${alone}`, 'Start it again'], [`failed:${lost.id}`, 'Check its computer']].toSorted())
  await h.runs.stop(p.accountId, lost.id)
  assert.deepEqual(await p.ids(), [`failed:${alone}`])
})

test('work that ended because its private issue was deleted gives no row, and can be started again once the issue is back', async () => {
  const p = await person()
  const issue = { title: 'Lương', importedPrivate: true, project: null }
  await p.write('issues', 'SHUT-1', { ...issue, project: 'p-1' })
  const waits = await p.start('ses-shut', { issueId: 'SHUT-1' })
  await p.write('issues', 'SHUT-1', { project: null }, 'patch')
  await p.write('issues', 'SHUT-1', {}, 'delete')
  await assert.rejects(p.claim(), /nothing claimed/)
  assert.deepEqual(await p.ids(), [])
  await p.write('issues', 'SHUT-1', issue)
  assert.deepEqual((await p.list()).map(one => [one.id, one.step]), [[`failed:${waits.id}`, 'Start it again']])
})

const inPortal = (id: string) => ({ title: `Issue ${id}`, status: 'todo', project: 'portal' })

for (const factoryOn of [false, true]) test(`work that ended or asks leaves with its deleted issue and comes back with it, the Factory ${factoryOn ? 'on' : 'off'}`, async () => {
  const p = await person()
  await p.write('storeValues', 'settings', settingsOf('Asia/Ho_Chi_Minh', factoryOn))
  await p.write('projects', 'portal', { name: 'Client portal' })
  const about = { 'DEL-1': ASKS, 'DEL-2': FAILS, 'DEL-3': DONE }
  for (const [id, event] of Object.entries(about)) {
    await p.write('issues', id, inPortal(id))
    await p.ends(`ses-${id}`, event, { issueId: id, projectId: 'portal' })
  }
  const rows = await p.list()
  assert.deepEqual(rows.map(one => one.issue).toSorted(), Object.keys(about))
  for (const id of Object.keys(about)) await p.write('issues', id, {}, 'delete')
  assert.equal((await h.records.list(p.accountId, 'agentSessions')).length, 3)
  assert.deepEqual(await p.list(), [])
  for (const id of Object.keys(about)) await p.write('issues', id, inPortal(id))
  assert.deepEqual(await p.list(), rows)
})

for (const factoryOn of [false, true]) test(`work of a project that ended or asks stays while its issue exists and is not due, the Factory ${factoryOn ? 'on' : 'off'}`, async () => {
  const p = await person()
  await p.write('storeValues', 'settings', settingsOf('Asia/Ho_Chi_Minh', factoryOn))
  await p.write('projects', 'portal', { name: 'Client portal' })
  for (const [id, dueDate] of [['LIVE-1', undefined], ['LIVE-2', '2099-01-01'], ['LIVE-3', undefined], ['LIVE-4', '2099-01-01']] as const) await p.write('issues', id, { ...inPortal(id), dueDate })
  const rows = [
    `finished:${await p.ends('ses-done', DONE, { projectId: 'portal', issueId: 'LIVE-1' })}`,
    `failed:${await p.ends('ses-fails', FAILS, { projectId: 'portal', issueId: 'LIVE-2' })}`,
    `waiting:${await p.ends('ses-asks', ASKS, { projectId: 'portal', issueId: 'LIVE-3' })}`,
  ]
  const ofFactory = `waiting:${await p.ends('ses-factory', ASKS, { projectId: 'portal', issueId: 'LIVE-4', factory: { record: null } })}`
  const expected = (factoryOn ? [...rows, ofFactory] : rows).toSorted()
  assert.deepEqual(await p.ids(), expected)
  assert.deepEqual((await h.needs.list(p.accountId)).map(one => one.id).toSorted(), expected)
})

test('work on an issue that Legan never had stays, and so does work that still runs when its issue is deleted', async () => {
  const p = await person()
  const asks = await p.ends('ses-unlisted', ASKS, { issueId: 'NEW-1' })
  await p.write('issues', 'DEL-9', { title: 'Going', status: 'todo' })
  const going = await p.start('ses-going', { issueId: 'DEL-9' })
  const spec = await p.claim()
  await p.write('issues', 'DEL-9', {}, 'delete')
  assert.deepEqual(await p.ids(), [`waiting:${asks}`, `working:${going.id}`].toSorted())
  await p.report(spec, DONE)
  assert.deepEqual(await p.ids(), [`waiting:${asks}`])
})

test('a queued run no computer can take waits for the person, under another id than a question of the same run', async () => {
  const p = await person()
  platform.clock.advance(120_000)
  const run = await p.start('ses-offline')
  const [row] = await p.list()
  assert.deepEqual([row?.id, row?.reason, row?.step, row?.since], [`waiting:${run.id}:computer`, 'waiting', 'Wake up a computer', run.createdAt])
  const spec = await p.claim()
  assert.deepEqual(await p.ids(), [`working:${run.id}`])
  await p.report(spec, ASKS)
  assert.deepEqual(await p.ids(), [`waiting:${run.id}`])
})

test('a job that waits in line behind others on its computer is work in progress, and asks nothing of the person', async () => {
  const p = await person()
  await p.start('ses-first')
  await p.claim()
  await p.start('ses-second')
  const run = await p.start('ses-third')
  assert.equal(run.queuedCause, 'computer_full')
  const rows = await p.list()
  assert.deepEqual(rows.map(one => one.reason), ['working', 'working', 'working'])
  const row = rows.find(one => one.run === run.id)
  assert.deepEqual([row?.id, row?.step, row?.since], [`working:${run.id}`, 'Waiting for its turn', run.createdAt])
})

test('a due date of today gives its row at 00:30 in Ho Chi Minh City, and not at 23:30 the evening before', async () => {
  const p = await person()
  const day = new Date(platform.clock.now().getTime() + 3 * 86_400_000).toISOString().slice(0, 10)
  const midnight = Date.parse(day) - 7 * 3_600_000
  for (const [id, extra] of Object.entries({ 'ADV-1': {}, 'ADV-2': { draft: true }, 'ADV-3': { status: 'canceled', declined: {} }, 'ADV-4': { status: 'done' }, 'ADV-5': { status: 'canceled' } }))
    await p.write('issues', id, { title: id, status: 'todo', dueDate: day, ...extra })
  const reach = (at: number) => platform.clock.advance(at - platform.clock.now().getTime())
  reach(midnight - 30 * 60_000)
  assert.deepEqual(await p.list(), [])
  reach(midnight + 30 * 60_000)
  const [row, ...rest] = await p.list()
  assert.deepEqual([row?.id, row?.since, rest.length], [`due:ADV-1:${day}`, new Date(midnight).toISOString(), 0])
  await p.write('issues', 'ADV-1', { dueDate: '2099-01-01' }, 'patch')
  assert.deepEqual(await p.list(), [])
})

test('Office needs match a full issue read across local midnight, including runs on closed and undated issues', async () => {
  const p = await person()
  const tomorrow = new Date(platform.clock.now().getTime() + 86_400_000).toISOString().slice(0, 10)
  await p.write('issues', 'ADV-1', { title: 'Later', status: 'todo', dueDate: '2099-01-01' })
  await p.write('issues', 'ADV-2', { title: 'Bad date', dueDate: '2020-13-01' })
  await p.write('issues', 'ADV-3', { title: 'Not a date', dueDate: 123 })
  await p.write('issues', 'ADV-4', { title: 'Undated', dueDate: null })
  await p.write('issues', 'ADV-5', { title: 'Closed', dueDate: '2099-01-01' })
  await p.write('issues', 'ADV-6', { title: 'Local day', dueDate: tomorrow })
  await p.ends('ses-later', ASKS, { issueId: 'ADV-1' })
  await p.ends('ses-undated', DONE, { issueId: 'ADV-4' })
  await p.ends('ses-closed', ASKS, { issueId: 'ADV-5' })
  await p.write('issues', 'ADV-5', { status: 'done' }, 'patch')
  platform.clock.advance(Date.parse(tomorrow) - 6 * 3_600_000 - platform.clock.now().getTime())
  const everyIssue: WorkspaceHandle = { ...h.records, issueCandidates: (id, { fields }) => h.records.list(id, 'issues', { fields }) }
  const rowsOf = async (records: WorkspaceHandle, zone: string | null) => officeNeeds(await readKnown(records, h.runs, platform.clock, p.accountId, zone))
  for (const zone of [null, 'UTC']) {
    const rows = await rowsOf(h.records, zone)
    assert.deepEqual(rows, await rowsOf(everyIssue, zone))
    assert.deepEqual(rows.map(row => row.title).toSorted(), zone ? ['Later', 'Undated'] : ['Later', 'Local day', 'Undated'])
  }
})

test('closed issues are read only for their chats, and the needs match a full issue read', async () => {
  const p = await person()
  const past = '2020-01-05'
  for (const status of ['done', 'canceled', 'duplicate']) await p.write('issues', `CLO-${status}`, { title: status, status, dueDate: past })
  await p.write('issues', 'CLO-chat', { title: 'Closed with a chat', status: 'todo', dueDate: past })
  await p.write('issues', 'CLO-work', { title: 'Closed while a chat works', status: 'todo', dueDate: past })
  await p.write('issues', 'CLO-bare', { title: 'Without a status', dueDate: past })
  await p.write('issues', 'CLO-null', { title: 'With an empty status', status: null, dueDate: past })
  await p.write('issues', 'CLO-again', { title: 'Opened again', status: 'done', dueDate: past })
  await p.write('issues', 'CLO-undated', { title: 'No date', status: 'todo' })
  await p.write('issues', 'CLO-deleted', { title: 'Deleted', status: 'todo', dueDate: past })
  await p.ends('ses-deleted', ASKS, { issueId: 'CLO-deleted' })
  await p.write('issues', 'CLO-deleted', {}, 'delete')
  const other = await person()
  await other.write('issues', 'CLO-done', { title: 'Their issue', status: 'todo', dueDate: past })
  const theirs = await other.start('ses-theirs', { issueId: 'CLO-done' })
  await other.claim()
  await other.write('issues', 'CLO-done', { status: 'done' }, 'patch')
  await p.ends('ses-closed-chat', ASKS, { issueId: 'CLO-chat' })
  const working = await p.start('ses-closed-work', { issueId: 'CLO-work' })
  await p.claim()
  for (const id of ['CLO-chat', 'CLO-work']) await p.write('issues', id, { status: 'done' }, 'patch')
  const known = (accountId = p.accountId, records = h.records) => readKnown(records, h.runs, platform.clock, accountId, null)
  const everyIssue: WorkspaceHandle = { ...h.records, issueCandidates: (id, { fields }) => h.records.list(id, 'issues', { fields }) }
  const matches = async (accountId = p.accountId) => {
    const rows = officeNeeds(await known(accountId))
    assert.deepEqual(rows, officeNeeds(await known(accountId, everyIssue)))
    return rows.map(row => row.id).toSorted()
  }
  assert.deepEqual(await matches(other.accountId), [`working:${theirs.id}`])
  const open = [`due:CLO-bare:${past}`, `due:CLO-null:${past}`, `working:${working.id}`]
  assert.deepEqual(await matches(), open)
  assert.deepEqual((await known()).issues.map(issue => issue.id).toSorted(), ['CLO-bare', 'CLO-chat', 'CLO-null', 'CLO-work'])
  await p.write('issues', 'CLO-again', { status: 'todo' }, 'patch')
  assert.deepEqual(await matches(), [`due:CLO-again:${past}`, ...open])
  assert.deepEqual(await p.ids(), [`due:CLO-again:${past}`, ...open])
})

test('Factory chats, deleted chats and other people’s work give no Office row', async () => {
  const p = await person()
  await p.start('ses-factory', { factory: { record: null } })
  await p.start('ses-gone')
  await p.write('agentSessions', 'ses-gone', {}, 'delete')
  assert.deepEqual(await p.list(), [])
  assert.deepEqual(await (await person()).list(), [])
  assert.equal((await app.request('/api/needs')).status, 401)
})

test('a question in a project’s chat is one row: the Factory’s while it is on, and Office’s while it is off', async () => {
  const p = await person()
  await p.write('projects', 'portal', { name: 'Client portal' })
  await p.write('issues', 'ADV-9', { title: 'Hợp đồng', status: 'todo', project: 'portal' })
  const run = await p.ends('ses-portal', ASKS, { projectId: 'portal', issueId: 'ADV-9' })
  assert.deepEqual((await p.list()).map(one => [one.id, one.product, one.path, one.issue, one.session, one.run]), [[`waiting:${run}`, 'office', '/issue/ADV-9', 'ADV-9', 'ses-portal', run]])
  await p.write('storeValues', 'settings', settingsOf('Asia/Ho_Chi_Minh', true))
  const [row, ...rest] = await p.list()
  const chat = await h.records.get(p.accountId, 'agentSessions', 'ses-portal')
  assert.deepEqual([row?.id, row?.product, row?.path, row?.step, row?.issue, row?.session, row?.run, rest.length], [`waiting:${run}`, 'factory', '/factory/portal/agents/ses-portal', 'Answer Legan', 'ADV-9', 'ses-portal', run, 0])
  assert.equal(row?.since, chat?.data?.activities.at(-1)?.at)
})

test('an account with much work costs the same four reads as one with little', async () => {
  const p = await person()
  const { query } = platform.db
  const reads = async (rows: number) => {
    let count = 0
    platform.db.query = ((...args: Parameters<typeof query>) => { count++; return query.apply(platform.db, args) }) as typeof query
    try {
      assert.equal((await h.needs.list(p.accountId)).length, rows)
    } finally {
      platform.db.query = query
    }
    return count
  }
  await p.start('ses-0')
  assert.equal(await reads(1), 4)
  for (let i = 1; i <= 12; i++) await p.start(`ses-${i}`)
  const issues = Array.from({ length: 40 }, (_, i) => ({ mutationId: `issue-${i}`, collection: 'issues' as string, id: `BIG-${i}`, op: 'put' as const, data: { title: `Issue ${i}`, status: 'todo', dueDate: '2020-01-01' } }))
  await h.records.mutate(p.accountId, 'browser', issues)
  assert.equal(await reads(53), 4)
})

test('a new memo has the day it was made in the zone of the workspace, and no day without a known zone', async () => {
  const p = await person()
  const layout = { width: 210, height: 297, margins: { top: 20, bottom: 20, left: 20, right: 20 }, font: 'Georgia', size: 11, line: 1.15, indent: 0, after: 6, align: 'left' }
  await p.write('documentTemplates', 'legal-memo', { name: 'Legal memo', guidelines: [], format: layout, fields: [{ id: 'date', label: 'Date' }], blocks: [{ type: 'p', id: 'a', text: '' }] })
  const memo = async (sessionId: string) => {
    const run = await p.start(sessionId)
    const spec = await p.claim()
    const saved = [await p.save(spec, 'report.md', 'Sign it.'), await p.save(spec, 'template.json', '{ "template": "legal-memo" }')]
    await p.report(spec, { ...DONE, files: saved })
    await platform.outbox.drain()
    return (await h.records.get<string>(p.accountId, 'documents', `doc-${run.id}`))?.data?.['fields']
  }
  const now = platform.clock.now().getTime()
  platform.clock.advance(new Date(now).setUTCHours(42, 0, 0, 0) - now)
  const inUtc = platform.clock.now().toISOString().slice(0, 10).split('-').toReversed().join('/')
  const inHanoi = new Date(platform.clock.now().getTime() + 7 * 3_600_000).toISOString().slice(0, 10).split('-').toReversed().join('/')
  assert.notEqual(inHanoi, inUtc)
  assert.deepEqual(await memo('ses-hanoi'), { date: inHanoi })
  await p.write('storeValues', 'settings', settingsOf('no such zone'))
  assert.deepEqual(await memo('ses-nowhere'), { date: '' })
})

test('a chat starts when its title was cut in the middle of an emoji', async () => {
  const p = await person()
  await p.start('ses-emoji', { title: 'Please turn these notes into a memo for the board meeting 🙏'.slice(0, -1) + '…' })
  assert.equal((await p.list())[0]?.title, 'Please turn these notes into a memo for the board meeting \ufffd…')
})

test('the sample memo and the sample deck of a new workspace put nothing in Today, and an issue that is due today is there', async () => {
  const who = await testSignIn(app, platform)
  const call = (method: string, path: string, body?: unknown) => app.request(path, { method, headers: who.headers, ...(body !== undefined && { body: JSON.stringify(body) }) })
  assert.equal((await call('POST', '/api/auth/workspace', { name: 'Corner Bakery Samples' })).status, 201)
  const today = async () => {
    const res = await call('GET', '/api/needs')
    assert.equal(res.status, 200)
    return ((await res.json()) as { needs: Need[] }).needs.map(({ reason, key, title }) => [reason, key, title])
  }
  assert.deepEqual((await h.records.list<string>(who.accountId, 'documents')).map(one => one.id).toSorted(), ['sample-deck', 'sample-memo'])
  assert.deepEqual(await today(), [])
  const dueDate = platform.clock.now().toISOString().slice(0, 10)
  const [saved] = await h.records.mutate<string>(who.accountId, 'browser', [{ mutationId: 'due-today', collection: 'issues', id: 'ADV-1', op: 'put', data: { title: 'Order flour', status: 'todo', dueDate } }])
  assert.equal(saved?.status, 'applied')
  assert.deepEqual(await today(), [['due', 'ADV-1', 'Order flour']])
})
