import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, RunId, Tx } from '../../../platform/index.ts'
import { outboxMessages, untilWaiting } from '../../../platform/testing/index.ts'
import { storedRows, type StoredRow } from '../../workspace/testing/queries.ts'
import { deleteCases } from '../../workspace/testing/sharedTables.ts'
import type { Sent } from '../answers.ts'
import { MISSING } from '../scope.ts'
import { evidence, factoryDesk } from '../testing/factoryDesk.ts'
import { deskOf, factOf, issue, office } from '../testing/office.ts'
import type { Outcome } from '../types.ts'

type Data = Record<string, unknown>
type Kind = 'issue' | 'project' | 'document'
type Desk = Awaited<ReturnType<typeof office>>

const KIND_OF: Record<string, string> = {
  issues: 'issue', projects: 'project', documents: 'document', activity: 'comment', updates: 'update', agentSessions: 'thread', runs: 'chat', inbox: 'notice', reviews: 'review',
  initiatives: 'initiative', drafts: 'draft', library: 'library_item', deletedDocuments: 'bin_entry', storeValues: 'personal_list',
}
const NO_TOOL = 'There is no such tool.'
const WORKS = 'Work is still going on here, so nothing was deleted. Stop it or wait until it has ended, then call again.'
const OUT_OF_SIGHT = 'This connection can’t open everything that would change with it, so nothing was deleted. A person can delete it in Legan.'
const LOST = /Messages that still waited in its threads are gone for good\./
const BIN = 'deletedDocuments'
const PROJECT_GONE = 'Its project was deleted before the work started.'

const said = (sent: Sent) => {
  assert.equal(sent.isError, true, JSON.stringify(sent.structuredContent))
  return sent.content[0].text
}
const ask = (kind: Kind, id: string, revision = 1): Data => ({ kind, id, revision })
const page = (title: string, more: Data = {}): Data => ({ title, owner: 'mv', visibility: 'Workspace', body: [], ...more })

function movedIn(before: ReadonlyMap<string, StoredRow>, after: ReadonlyMap<string, StoredRow>) {
  const moved = [...after].filter(([name, row]) => row.rev !== before.get(name)?.rev)
  const gone = moved.filter(([, row]) => row.deleted).map(([name]) => name)
  const changed = Object.fromEntries(moved.filter(([, row]) => !row.deleted).map(([name, row]) => {
    const earlier = before.get(name)?.data ?? {}
    const fields = [...new Set([...Object.keys(earlier), ...Object.keys(row.data ?? {})])].filter(field => JSON.stringify(earlier[field] ?? null) !== JSON.stringify(row.data?.[field] ?? null))
    return [name, Object.fromEntries(fields.map(field => [field, row.data?.[field] ?? null]))]
  }))
  const records = moved.map(([name, { rev }]) => {
    const at = name.indexOf('/')
    return { kind: KIND_OF[name.slice(0, at)], id: name.slice(at + 1).split('\u001f')[0], before: before.get(name)?.rev ?? null, after: rev }
  })
  return { gone, changed, records }
}

const inOrder = (records: readonly object[]) => records.map(record => JSON.stringify(record, ['kind', 'id', 'before', 'after'])).toSorted()

async function loggedIn({ c }: Pick<Desk, 'c'>, connection: string): Promise<Outcome> {
  const { rows } = await c.db.query<{ outcome: Outcome }>('select outcome from mcp_actions where grant_id = $1 and outcome is not null order by started_at desc limit 1', [connection])
  assert.ok(rows[0])
  return rows[0].outcome
}

for (const { name, shared, delete: { collection, id }, rows, gone, changed, bin } of deleteCases()) {
  test(`delete takes along what the page does, and logs every record with its revision: ${name}`, async t => {
    const b = await office(t)
    const owner = await b.c.person()
    const { agentSessions = {}, ...byPage } = rows
    await b.put(owner.workspace, Object.entries(byPage).flatMap(([kind, all]) => Object.entries(all).map(([one, data]) => [kind, one, data] as const)))
    const chats = await b.records.mutate<string>(owner.workspace, 'server:runs', Object.entries(agentSessions).map(([one, data]) => ({ mutationId: `runs:${one}`, collection: 'agentSessions', id: one, op: 'put', data })))
    assert.ok(chats.every(({ status }) => status === 'applied'))
    if (shared) await b.c.join(owner, await b.c.person('Workshop'))
    const { use, id: connection } = await b.connect(owner)
    const before = await storedRows(b.c, owner.workspace)
    const answer = factOf(await use('delete', ask(KIND_OF[collection] as Kind, id, before.get(`${collection}/${id}`)?.rev)))
    const after = await storedRows(b.c, owner.workspace)
    const { [`${BIN}/${id}`]: kept, ...others } = movedIn(before, after).changed
    assert.deepEqual(movedIn(before, after).gone.toSorted(), gone.toSorted())
    assert.deepEqual(others, changed)
    assert.deepEqual(kept && { ...kept, time: bin?.['time'] }, bin)
    const { records } = await loggedIn(b, connection)
    assert.deepEqual(inOrder(records), inOrder(movedIn(before, after).records))
    assert.deepEqual([records[0]?.id, answer['in_bin'], answer['others']], [id, !!bin, records.length - 1])
  })
}

test('only a connection with Full control has it, also when the level was lowered after the call began', async t => {
  const { c, owner, place, put, records, connect } = await deskOf(t)
  await put(place, [['issues', 'A-1', issue('Move')]])
  for (const level of ['read', 'suggest', 'act'] as const) {
    const less = await connect(owner, { level })
    assert.equal((await less.offered()).includes('delete'), false)
    assert.equal(said(await less.use('delete', ask('issue', 'A-1'))), NO_TOOL)
  }
  const { id, offered, narrow, use } = await connect(owner)
  assert.equal((await offered()).includes('delete'), true)
  const [, sent] = await c.queued(id, [() => narrow({ level: 'act' }), () => use('delete', ask('issue', 'A-1'))])
  assert.equal(said(sent as Sent), NO_TOOL)
  assert.ok((await records.get(place, 'issues', 'A-1'))?.data)
})

test('a record that changed since it was read stays', async t => {
  const { owner, place, put, patch, records, connect } = await deskOf(t)
  await put(place, [['issues', 'A-1', issue('Move')], ['documents', 'd-1', page('Plan')]])
  const { use } = await connect(owner)
  for (const [kind, collection, id] of [['issue', 'issues', 'A-1'], ['project', 'projects', 'launch'], ['document', 'documents', 'd-1']] as const) {
    await patch(place, collection, id, { labels: ['new'] })
    assert.equal(said(await use('delete', ask(kind, id))), `This ${kind} is at revision 2 now, not 1, so nothing was deleted. Read it again before you decide.`)
    assert.match(said(await use('delete', { kind, id })), /^revision: /)
    assert.ok((await records.get<string>(place, collection, id))?.data)
  }
})

test('a missing record and one that is closed to the connection get the same answer', async t => {
  const { c, owner, place, put, connect } = await deskOf(t)
  const member = await c.join(owner, await c.person('Workshop'))
  await put(place, [
    ['issues', 'A-1', issue('Hidden', { team: 'quiet' })], ['issues', 'A-2', issue('Elsewhere', { team: 'crew' })], ['issues', 'A-3', issue('Inside', { team: 'crew', project: 'launch' })],
    ['documents', 'd-1', page('Drawer', { visibility: 'Only you' })],
  ])
  const [theirs, near] = [await connect(member), await connect(owner, { projects: ['launch'] })]
  for (const [kind, id] of [['issue', 'A-1'], ['issue', 'nowhere'], ['document', 'd-1'], ['document', 'nowhere'], ['project', 'hidden'], ['project', 'nowhere']] as const) assert.equal(said(await theirs.use('delete', ask(kind, id))), MISSING)
  for (const [kind, id] of [['issue', 'A-2'], ['issue', 'nowhere'], ['document', 'd-1'], ['document', 'nowhere']] as const) assert.equal(said(await near.use('delete', ask(kind, id))), MISSING)
  const answers = await Promise.all(['launch', 'hidden', 'nowhere'].map(async id => said(await near.use('delete', ask('project', id)))))
  assert.equal(new Set(answers).size, 1)
  assert.match(answers[0]!, /^This connection only reaches some projects/)
  factOf(await near.use('delete', ask('issue', 'A-3')))
})

test('a project with something out of sight is refused without naming it, and nothing changes', async t => {
  const { c, owner, place, put, connect } = await deskOf(t)
  const member = await c.join(owner, await c.person('Workshop'))
  await put(place, [
    ['projects', 'later', { name: 'Later', team: 'crew', members: [member.person] }],
    ['issues', 'SHUT-1', issue('Salary review', { team: 'quiet', project: 'launch' })],
    ['documents', 'drawer', page('Salary plan', { project: 'later', visibility: 'Only you' })],
    ['issues', 'A-1', issue('Open', { team: 'crew' })], ['issues', 'SHUT-2', issue('Under it', { team: 'quiet', parent: 'A-1' })],
  ])
  const { use } = await connect(member)
  const before = await storedRows(c, place)
  for (const [kind, id] of [['project', 'launch'], ['project', 'later'], ['issue', 'A-1']] as const) assert.equal(said(await use('delete', ask(kind, id))), OUT_OF_SIGHT)
  assert.deepEqual(await storedRows(c, place), before)
})

test('a refusal says the same about anything out of sight: a sub-issue, two thousand of them, or work that goes on', async t => {
  const { owner, place, put, run, runs, records, connect } = await deskOf(t)
  await put(place, [
    ['issues', 'A-1', issue('Move', { project: 'launch' })], ['issues', 'A-2', issue('Pack', { project: 'launch' })], ['issues', 'A-3', issue('Load', { project: 'launch' })],
    ['issues', 'B-1', issue('Salary review', { project: 'hidden' })], ['issues', 'C-0', issue('Step', { project: 'hidden', parent: 'A-1' })],
  ])
  const rows = Array.from({ length: 2_001 }, (_, at) => ['issues', `D-${at}`, issue('Step', { project: 'hidden', parent: 'A-2' })] as const)
  for (let at = 0; at < rows.length; at += 500) await put(place, rows.slice(at, at + 500))
  await runs.stop(place, await run('ses-1', { issueId: 'A-3' }))
  await run('ses-1', { issueId: 'B-1' })
  const { use } = await connect(owner, { projects: ['launch'] })
  for (const id of ['A-1', 'A-2', 'A-3']) assert.equal(said(await use('delete', ask('issue', id, (await records.get(place, 'issues', id))?.rev))), OUT_OF_SIGHT, id)
})

test('comments of another issue stay, also under the id of the deleted one', async t => {
  const { owner, place, put, connect, say, records } = await deskOf(t)
  await put(place, [['issues', 'A-1', issue('Move')], ['issues', 'B-1', issue('Later')]])
  await say(place, 'A-1', { who: 'mv', issue: 'B-1', text: 'Other' })
  const { use } = await connect(owner)
  factOf(await use('delete', ask('issue', 'A-1')))
  assert.equal((await records.get<string>(place, 'activity', 'A-1'))?.data?.['issue'], 'B-1')
})

test('an issue stays while work on it waits, or any work of a chat that was about it, and goes once that was stopped', async t => {
  const { owner, place, put, run, runs, records, connect } = await deskOf(t)
  await put(place, [['issues', 'A-1', issue('Move')], ['issues', 'A-2', issue('Other')]])
  const first = await run('ses-1', { issueId: 'A-1' })
  const { use } = await connect(owner)
  assert.equal(said(await use('delete', ask('issue', 'A-1'))), WORKS)
  await runs.stop(place, first)
  const second = await run('ses-1', { issueId: 'A-2' })
  assert.equal(said(await use('delete', ask('issue', 'A-1'))), WORKS)
  await runs.stop(place, second)
  const { rev } = (await records.get(place, 'issues', 'A-1'))!
  factOf(await use('delete', ask('issue', 'A-1', rev)))
  assert.equal(await records.get(place, 'issues', 'A-1'), null)
})

const holdWorkspace = (tx: Tx, place: AccountId) => tx.query(`select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))`, [place])

test('work that starts while an issue is being deleted is seen, or does not start', async t => {
  const { c, owner, place, put, run, runs, records, connect } = await deskOf(t)
  await put(place, [['issues', 'A-1', issue('Move')], ['issues', 'A-2', issue('Other')]])
  const { use } = await connect(owner)
  let asked: Promise<Sent> | undefined
  await runs.start(place, { sessionId: 'ses-1', agent: 'claude', message: 'Plan', startedBy: owner.person, issueId: 'A-1' }, {
    also: async () => {
      asked = use('delete', ask('issue', 'A-1'))
      await untilWaiting(c.platform, 1)
    },
  })
  assert.ok(asked)
  assert.equal(said(await asked), WORKS)

  let starting: Promise<unknown> | undefined
  await c.db.tx(async tx => {
    await holdWorkspace(tx, place)
    starting = run('ses-2', { issueId: 'A-2' }).catch((error: unknown) => error)
    await untilWaiting(c.platform, 1)
    const [result] = await records.mutate(place, 'browser', [{ mutationId: 'page-deletes', collection: 'issues', id: 'A-2', op: 'delete' }], { tx })
    assert.equal(result?.status, 'applied')
  })
  assert.equal((await starting as { code?: string }).code, 'issue_gone')
  assert.deepEqual((await runs.latest(place)).map(({ sessionId }) => sessionId), ['ses-1'])
})

test('a chat of a project that is deleted while it waits to start does not start', async t => {
  const { c, place, run, runs, records } = await deskOf(t)
  let starting: Promise<unknown> | undefined
  await c.db.tx(async tx => {
    await holdWorkspace(tx, place)
    starting = run('ses-1', { projectId: 'launch' }).catch((error: unknown) => error)
    await untilWaiting(c.platform, 1)
    const [result] = await records.mutate(place, 'browser', [{ mutationId: 'page-deletes', collection: 'projects', id: 'launch', op: 'delete' }], { tx })
    assert.equal(result?.status, 'applied')
  })
  const { code, message } = await starting as { code?: string; message?: string }
  assert.deepEqual([code, message], ['project_gone', PROJECT_GONE])
  assert.deepEqual(await runs.latest(place), [])
})

test('work on an issue whose project is deleted while it waits to start begins without that project', async t => {
  const { c, place, put, run, runs, records } = await deskOf(t)
  await put(place, [['issues', 'A-1', issue('Move', { project: 'launch' })]])
  let starting: Promise<string> | undefined
  await c.db.tx(async tx => {
    await holdWorkspace(tx, place)
    starting = run('ses-1', { issueId: 'A-1' })
    await untilWaiting(c.platform, 1)
    const results = await records.mutate<string>(place, 'browser', [
      { mutationId: 'page-deletes', collection: 'projects', id: 'launch', op: 'delete' }, { mutationId: 'page-detaches', collection: 'issues', id: 'A-1', op: 'patch', data: { project: null } },
    ], { tx })
    assert.ok(results.every(({ status }) => status === 'applied'))
  })
  const started = await runs.get(place, await starting as RunId)
  assert.deepEqual([started?.state, started?.projectId], ['queued', null])
})

test('a project stays while a build of it goes on, also one that starts while it is being deleted', async t => {
  const { c, full: { use }, place, plan, build, records, save } = await factoryDesk(t)
  const [{ order }, { order: other }] = [await plan('launch'), await plan('later')]
  await build('launch', order, { state: 'waiting_input', shown: evidence() })
  const revOf = async (id: string) => (await records.get(place, 'projects', id))!.rev
  assert.equal(said(await use('delete', ask('project', 'launch', await revOf('launch')))), WORKS)
  let asked: Promise<Sent> | undefined
  const later = await revOf('later')
  await c.db.tx(async tx => {
    await tx.query(`select pg_advisory_xact_lock(hashtextextended('factory:' || $1, 0))`, [place])
    asked = use('delete', ask('project', 'later', later))
    await untilWaiting(c.platform, 1)
    await records.mutate<string>(place, 'server:factory', [{ mutationId: 'factory:starts', collection: 'workOrders', id: other.id, op: 'patch', data: { stage: 'running' } }], { tx })
  })
  assert.ok(asked)
  assert.equal(said(await asked), WORKS)
  for (const line of [{ at: '2026-12-10T08:00:00.000Z' }, null]) {
    await save('patch', 'workOrders', other.id, { stage: 'ready', line })
    const sent = await use('delete', ask('project', 'later', later))
    if (line) assert.equal(said(sent), WORKS)
    else factOf(sent)
  }
  assert.equal(await records.get(place, 'projects', 'later'), null)
})

async function tablesIn({ c }: Pick<Desk, 'c'>): Promise<Map<string, string>> {
  const { rows } = await c.db.query<{ name: string }>('select tablename as name from pg_tables where schemaname = current_schema() order by 1')
  const sums = new Map<string, string>()
  for (const { name } of rows) sums.set(name, (await c.db.query<{ sum: string }>(`select md5(coalesce(string_agg(one::text, ',' order by one::text), '')) as sum from "${name}" one`)).rows[0]!.sum)
  return sums
}

async function withChat(t: TestContext) {
  const desk = await deskOf(t)
  const { c, owner, place, put, run, runs } = desk
  await put(place, [['issues', 'A-1', issue('Pay', { importedPrivate: true })], ['issues', 'A-2', issue('Move')]])
  const [first, other] = [await run('ses-1', { issueId: 'A-2' }), await run('ses-2', { issueId: null })]
  for (const id of [first, other]) await runs.stop(place, id)
  await c.db.tx(tx => runs.line.put(tx, place, { session: 'ses-1', person: owner.person, from: 'ses-2', writtenBy: { by: 'agent', run: other as RunId }, key: 'line-1', countsFor: other as RunId, message: 'Count again', carries: [] }))
  return desk
}

test('deleting an issue on the page clears only the line of messages of its chats for good', async t => {
  const desk = await withChat(t)
  const { place, records } = desk
  const remove = async (...names: readonly (readonly [string, string])[]) => {
    const before = await tablesIn(desk)
    const results = await records.mutate<string>(place, 'browser', names.map(([collection, id]) => ({ mutationId: `gone-${id}`, collection, id, op: 'delete' })))
    assert.deepEqual(results.map(({ status }) => status), names.map(() => 'applied'))
    const after = await tablesIn(desk)
    return [...after].flatMap(([name, sum]) => (before.get(name) !== sum && !/^(workspace|identity|platform)_/.test(name) ? [name.replace('_', ': ')] : []))
  }
  assert.deepEqual(await remove(['issues', 'A-1']), [])
  assert.deepEqual((await outboxMessages(desk.c)).slice(-1).map(({ topic }) => topic), ['runs.issues.gone'])
  assert.deepEqual(await remove(['issues', 'A-2'], ['agentSessions', 'ses-1']), ['runs: waiting'])
})

test('the answer says what does not come back', async t => {
  const { c, owner, connect, put, place, records, runs } = await withChat(t)
  const { use } = await connect(owner)
  await put(place, [['documents', 'd-1', page('Mine', { visibility: 'Only you' })], ['documents', 'd-2', page('Placed', { project: 'launch' })]])
  const words = async (kind: Kind, id: string) => (await use('delete', ask(kind, id, (await records.get<string>(place, `${kind}s`, id))?.rev))).content[0].text
  const issueGone = await words('issue', 'A-2')
  assert.match(issueGone, LOST)
  assert.match(issueGone, /It is not in a bin\. For 24 hours, undo can bring it back: give it the request_id of this call\./)
  const waiting = await runs.line.of(c.db, place, 'ses-2')
  assert.deepEqual(waiting.map(({ message, state }) => ({ message, state })), [{ message: '', state: 'refused' }])
  assert.doesNotMatch(await words('issue', 'A-1'), LOST)
  assert.match(await words('document', 'd-1'), /A person can restore it for 30 days under Recently deleted/)
  assert.match(await words('document', 'd-2'), /It is not in a bin/)
})

test('a file, a sample and anything else that would be gone for good is refused, and no other tool deletes', async t => {
  const { owner, place, upload, records, tools, connect } = await deskOf(t)
  const file = await upload(place, 'note.txt', 'One')
  const [sample] = await records.mutate<string>(place, 'server:documents', [{ mutationId: 'documents:sample', op: 'put', collection: 'documents', id: 'd-1', data: page('Sample', { sample: true }) }])
  assert.equal(sample?.status, 'applied')
  const { use } = await connect(owner)
  assert.match(said(await use('delete', ask('document', file))), /^This is a file, and no tool deletes a file\./)
  assert.match(said(await use('delete', ask('document', 'd-1'))), /^This is a sample, which would be deleted for good\./)
  assert.ok((await records.get(place, 'documents', 'd-1'))?.data)
  for (const kind of ['file', 'workspace', 'account', 'team', 'initiative', 'bin']) assert.match(said(await use('delete', { kind, id: 'launch', revision: 1 })), /^kind: /)
  assert.deepEqual(tools.filter(tool => tool.writes && tool.destructive).map(({ name, level }) => [name, level]), [['delete', 'full']])
})

test('the number of a deleted issue is not used again, and the same request deletes once', async t => {
  const { owner, place, put, patch, records, connect } = await deskOf(t)
  await put(place, [['teams', 'crew', { name: 'Crew', key: 'CRW', access: 'open', members: ['mv'], joined: true }], ['issues', 'CRW-4', issue('Move', { team: 'crew' })]])
  const { use } = await connect(owner)
  const again = { ...ask('issue', 'CRW-4'), request_id: 'delete-one' }
  const first = await use('delete', again)
  assert.equal(factOf(first)['id'], 'CRW-4')
  assert.deepEqual(await use('delete', again), first)
  const made = factOf(await use('save_issue', { title: 'Next', team: 'crew' }))
  assert.equal(made['id'], 'CRW-5')
  await patch(place, 'issues', 'CRW-5', { title: 'Later' })
  assert.equal(await records.get(place, 'issues', 'CRW-4'), null)
})

test('a deletion that would change more records than one call can is refused', async t => {
  const { owner, place, put, records, connect } = await deskOf(t)
  const rows = Array.from({ length: 2_000 }, (_, at) => ['issues', `A-${at}`, issue('Step', { project: 'launch' })] as const)
  for (let at = 0; at < rows.length; at += 500) await put(place, rows.slice(at, at + 500))
  const { use } = await connect(owner)
  assert.match(said(await use('delete', ask('project', 'launch'))), /^More than 2,000 records would change with it/)
  await records.mutate(place, 'browser', [{ mutationId: 'one-less', collection: 'issues', id: 'A-0', op: 'delete' }])
  assert.equal(factOf(await use('delete', ask('project', 'launch')))['others'], 1_999)
})
test('personal pages stay recoverable beside others', async t => {
  const { c, owner, place, put, connect } = await deskOf(t)
  await put(place, [['documents', 'd-1', page('Mine', { visibility: 'Only you' })]])
  await c.join(owner, await c.person('Workshop'))
  const { use } = await connect(owner)
  const sent = await use('delete', ask('document', 'd-1'))
  assert.equal(factOf(sent)['in_bin'], false)
  assert.match(sent.content[0].text, /It is not in a bin.*24 hours.*undo.*request_id/)
})

test('waiting text is accounted for beside others', async t => {
  const { c, owner, place, connect, records, runs } = await withChat(t)
  await c.join(owner, await c.person('Workshop'))
  const { use } = await connect(owner)
  const sent = await use('delete', ask('issue', 'A-2', (await records.get(place, 'issues', 'A-2'))?.rev))
  factOf(sent)
  const waiting = await runs.line.of(c.db, place, 'ses-2')
  assert.ok(waiting.some(row => row.message === 'Count again') || LOST.test(sent.content[0].text), sent.content[0].text)
})

test('history stays with its issue', async t => {
  const { owner, place, put, connect, say, records } = await deskOf(t)
  await put(place, [['issues', 'A-1', issue('Move', { project: 'launch' })], ['issues', 'B-1', issue('Later', { project: 'hidden' })]])
  await say(place, 'A-1', { who: 'mv', issue: 'B-1', text: 'Other' })
  const { use } = await connect(owner, { projects: ['launch'] })
  await use('delete', ask('issue', 'A-1'))
  assert.ok(await records.get<string>(place, 'activity', 'A-1'))
})

test('only one simultaneous removal succeeds', async t => {
  const { owner, place, put, connect } = await deskOf(t)
  await put(place, [['issues', 'A-1', issue('Move')]])
  const clients = [await connect(owner), await connect(owner)]
  const sent = await Promise.all(clients.map(({ use }) => use('delete', ask('issue', 'A-1'))))
  assert.equal(sent.filter(one => !one.isError).length, 1)
})
test('closed children get the same answer at any size', async t => {
  const { owner, place, put, connect } = await deskOf(t)
  await put(place, [['issues', 'A-1', issue('Move', { project: 'launch' })]])
  const rows = Array.from({ length: 2_000 }, (_, at) => ['issues', `B-${at}`, issue('Step', { project: 'hidden', parent: 'A-1' })] as const)
  const { use } = await connect(owner, { projects: ['launch'] })
  await put(place, rows.slice(0, 1))
  const first = said(await use('delete', ask('issue', 'A-1')))
  for (let at = 1; at < rows.length; at += 500) await put(place, rows.slice(at, at + 500))
  assert.equal(said(await use('delete', ask('issue', 'A-1'))), first)
})

test('a disconnect before the grant lock keeps the issue', async t => {
  const { c, owner, place, put, records, connect } = await deskOf(t)
  await put(place, [['issues', 'A-1', issue('Move')]])
  const { id, use, end } = await connect(owner)
  await c.queued(id, [end, () => use('delete', ask('issue', 'A-1')).catch(() => null)])
  assert.ok(await records.get(place, 'issues', 'A-1'))
})

for (const mode of ['start', 'reply', 'rerun', 'move'] as const) {
  for (const change of ['detach', 'issue', 'twice'] as const) {
    test(`${mode} checks the current place after ${change}`, { timeout: 30000 }, async t => {
      const { c, owner, place, put, run, records, runs } = await deskOf(t)
      await put(place, [['issues', 'A-1', issue('Move', { project: 'launch' })], ['projects', 'last', { name: 'Last', team: 'crew' }]])
      const sessionId = 'ses-1'
      const prior = mode === 'start' ? null : await run(sessionId, { issueId: 'A-1' })
      if (prior) await runs.stop(place, prior)
      const begin = async () => {
        if (prior && (mode === 'rerun' || mode === 'move')) return runs.rerun(place, prior, { startedBy: owner.person, ...(mode === 'move' && { moved: { begun: null, also: async () => {} } }) })
        return runs.start(place, { sessionId, agent: 'claude', message: 'Next', startedBy: owner.person, issueId: 'A-1' })
      }
      let starting: Promise<unknown> | undefined
      await c.db.tx(async tx => {
        await holdWorkspace(tx, place)
        starting = begin().catch((error: unknown) => error)
        await untilWaiting(c.platform, 1)
        const results = await records.mutate<string>(place, 'browser', change === 'issue' ? [
          { mutationId: 'delete-one', collection: 'issues', id: 'A-1', op: 'delete' },
        ] : change === 'detach' ? [
          { mutationId: 'delete-place', collection: 'projects', id: 'launch', op: 'delete' },
          { mutationId: 'detach', collection: 'issues', id: 'A-1', op: 'patch', data: { project: null } },
        ] : [
          { mutationId: 'first', collection: 'issues', id: 'A-1', op: 'patch', data: { project: 'hidden' } },
          { mutationId: 'second', collection: 'issues', id: 'A-1', op: 'patch', data: { project: 'last' } },
        ], { tx })
        assert.ok(results.every(row => row.status === 'applied'))
      })
      const result = await starting as { code?: string; id?: RunId }
      if (change === 'issue') assert.equal(result.code, 'issue_gone')
      else {
        assert.ok(result.id, String(result))
        const saved = await runs.get(place, result.id)
        assert.deepEqual([saved?.state, saved?.projectId], ['queued', change === 'twice' ? 'last' : null])
      }
    })
  }
}

test('legacy lists stay with their issue and explicit links take precedence', async t => {
  const { owner, place, put, connect, records } = await deskOf(t)
  const value = [{ id: 'c-1', kind: 'comment', who: 'mv', text: 'Other' }]
  await put(place, [
    ['issues', 'A-1', issue('Move', { project: 'launch' })], ['issues', 'B-1', issue('Later', { project: 'hidden' })],
    ['activity', 'B-1', { value }], ['activity', 'A-1', { issue: 'B-1', value }],
  ])
  const { use } = await connect(owner, { projects: ['launch'] })
  factOf(await use('delete', ask('issue', 'A-1')))
  for (const id of ['A-1', 'B-1']) assert.ok(await records.get<string>(place, 'activity', id))
})

test('work and children give a consistent answer together', async t => {
  const { owner, place, put, connect, runs, run, records } = await deskOf(t)
  await put(place, [
    ['issues', 'A-1', issue('Move', { project: 'launch' })], ['issues', 'B-1', issue('Later', { project: 'hidden', parent: 'A-1' })],
  ])
  await runs.stop(place, await run('ses-1', { issueId: 'A-1' }))
  await run('ses-1', { issueId: 'B-1' })
  await run('ses-2', { issueId: 'A-1' })
  const { use } = await connect(owner, { projects: ['launch'] })
  for (const rev of [999, (await records.get(place, 'issues', 'A-1'))?.rev]) {
    assert.equal(said(await use('delete', ask('issue', 'A-1', rev))), OUT_OF_SIGHT)
    for (const id of ['B-1', 'missing']) assert.equal(said(await use('delete', ask('issue', id, rev))), MISSING)
  }
})

test('work in a project respects repository choice', async t => {
  const { owner, place, plan, build, records, connect, near } = await factoryDesk(t)
  const { order } = await plan('launch')
  const { use } = await connect(owner, { repositories: [] })
  const rev = (await records.get(place, 'projects', 'launch'))!.rev
  const prior = said(await near.use('delete', ask('project', 'launch', rev)))
  await build('launch', order, { state: 'waiting_input', shown: evidence() })
  assert.equal(said(await near.use('delete', ask('project', 'launch', rev))), prior)
  const read = factOf(await use('read', { ids: [order.id] }))['records'] as unknown[]
  assert.equal(said(await use('delete', ask('project', 'launch', rev))), read.length ? WORKS : OUT_OF_SIGHT)
})
