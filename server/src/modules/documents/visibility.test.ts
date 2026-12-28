import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { setup } from './testing/documents.ts'
import { documentScope } from './visibility.ts'

const put = (collection: string, id: string, data: Record<string, unknown>) => ({ mutationId: collection + id, collection, id, op: 'put', data })

test('a new document in a project shows the name of its team, or of the project', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const teams = ['Issue team', 'Project team', 'Only you', 'Restricted', 'Workspace']
  const cases: [Record<string, unknown>, string][] = [
    [{ name: '  Launch  ', members: [] }, 'Launch'],
    [{ name: 'Launch', team: null, members: ['member'] }, 'Launch'],
    [{ name: 'Launch', team: 'missing', members: [] }, 'Launch'],
    [{ name: 'Launch', team: 'deleted', members: [] }, 'Launch'],
    [{ name: 'Launch' }, 'Restricted'],
    [{ name: 'Launch', members: null }, 'Restricted'],
    [{ name: 'Launch', members: 'member' }, 'Restricted'],
    [{ name: 'Launch', members: ['member', 1] }, 'Restricted'],
    [{ name: 'Launch', members: [' '] }, 'Restricted'],
    [{ name: 'Launch', members: [], team: 7 }, 'Restricted'],
    [{ name: ' ', members: [] }, 'Restricted'],
    [{ name: 1, members: [] }, 'Restricted'],
  ]
  for (const [i, name] of teams.entries()) {
    cases.push([{ name: 'Launch', team: 'team-' + i }, name])
    if (i >= 2) cases.push([{ name: ' ' + name + ' ', members: [] }, 'Restricted'])
  }
  const results = await s.sync(browser, [
    ...teams.map((name, i) => put('teams', 'team-' + i, { name })),
    ...cases.map(([data], i) => put('projects', 'project-' + i, data)),
    put('teams', 'deleted', { name: 'Former team' }),
    put('projects', 'deleted', { name: 'Former project', members: [] }),
  ])
  assert.ok(results.every(result => result.status === 'applied'))
  await s.sync(browser, ['teams', 'projects'].map(collection => ({ mutationId: 'remove-' + collection, collection, id: 'deleted', op: 'delete', baseRev: 1 })))
  const scope = (project: string) => documentScope(s.records, browser.accountId, { project, team: 'team-0' })
  for (const [i, [data, visibility]] of cases.entries()) {
    assert.deepEqual(await scope('project-' + i), { visibility }, JSON.stringify(data))
  }
  for (const id of ['deleted', 'missing']) assert.deepEqual(await scope(id), { visibility: 'Restricted' })
  assert.deepEqual(await scope(''), { team: 'team-0', visibility: 'Issue team' })
})

const inProject = { title: 'Plan', owner: 'one', access: [{ person: 'one', role: 'Owner' }, { person: 'two', role: 'Can view' }], project: 'launch', team: 'mkt', visibility: 'Marketing', draft: false }
const placeOf = (data: Record<string, unknown> | null | undefined) => [data?.['project'] ?? null, data?.['team'] ?? null, data?.['visibility'] ?? null]
const RESTRICTED = [null, null, 'Restricted']

async function places() {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const send = async (...mutations: Record<string, unknown>[]) => s.sync(browser, mutations)
  let n = 0
  const write = async (id: string, op: 'put' | 'patch', data: Record<string, unknown>, more: Record<string, unknown> = {}) => (await send({ mutationId: `w-${++n}`, collection: 'documents', id, op, data, ...more }))[0]
  const stored = async (id: string) => (await s.doc(browser.accountId, id)).data
  const start = async (id: string, data: Record<string, unknown> = {}) => assert.equal((await write(id, 'put', { ...inProject, ...data }))?.status, 'applied')
  await send(
    put('teams', 'mkt', { name: 'Marketing', access: 'private', members: ['one'] }),
    put('teams', 'ops', { name: 'Operations', access: 'open' }),
    put('teams', 'old', { name: 'Former team', archived: true }),
    put('teams', 'gone', { name: 'Deleted team' }),
    put('projects', 'launch', { name: 'Launch', team: 'mkt', members: ['two'] }),
    put('projects', 'next', { name: 'Next', team: 'ops', members: [] }),
  )
  await send({ mutationId: 'gone-team', collection: 'teams', id: 'gone', op: 'delete' })
  return { ...s, browser, send, write, stored, start }
}

test('a document or deck that leaves its project without a new place is Restricted, and keeps its owner, access and draft state', async () => {
  const s = await places()
  const { project: _project, ...rest } = inProject
  const cases: [string, 'put' | 'patch', Record<string, unknown>, Record<string, unknown>, unknown[]][] = [
    ['the project is cleared', 'patch', {}, { project: null }, RESTRICTED],
    ['the whole document', 'put', {}, rest, RESTRICTED],
    ['an empty project', 'patch', {}, { project: '' }, ['', null, 'Restricted']],
    ['a deck', 'patch', { kind: 'deck', slides: [] }, { project: null }, RESTRICTED],
    ['a draft', 'patch', { draft: true }, { project: null }, RESTRICTED],
    ['a project without a team', 'patch', { project: 'unknown', team: undefined, visibility: 'Launch' }, { project: null }, RESTRICTED],
    ['Only you', 'patch', { visibility: 'Only you' }, { project: null }, [null, null, 'Only you']],
    ['Workspace', 'patch', { visibility: 'Workspace', team: undefined }, { project: null }, RESTRICTED],
    ['a deleted team', 'patch', {}, { project: null, team: 'gone', visibility: 'Deleted team' }, RESTRICTED],
    ['an archived team', 'patch', {}, { project: null, team: 'old', visibility: 'Former team' }, RESTRICTED],
    ['an unknown team', 'patch', {}, { project: null, team: 'none', visibility: 'Marketing' }, RESTRICTED],
    ['a visibility and no team', 'patch', {}, { project: null, team: null, visibility: 'Operations' }, RESTRICTED],
  ]
  for (const [i, [name, op, before, data, expected]] of cases.entries()) {
    await s.start(`doc-${i}`, before)
    const result = await s.write(`doc-${i}`, op, data)
    const doc = await s.stored(`doc-${i}`)
    assert.deepEqual(placeOf(doc), expected, name)
    assert.ok(result?.status === 'applied' && result.record.data)
    assert.deepEqual(placeOf(result.record.data), expected, name)
    assert.deepEqual([doc['owner'], doc['access'], doc['draft'], doc['title']], ['one', inProject.access, before['draft'] ?? false, 'Plan'], name)
  }
})

test('a team pin goes with the place, and a move keeps the pin that the page sent', async () => {
  const s = await places()
  const cases: [string, Record<string, unknown>, Record<string, unknown>, unknown][] = [
    ['a pinned document', { pinnedToTeam: 'mkt' }, { project: null }, null],
    ['a document without a pin', {}, { project: null }, undefined],
    ['a move to a named team', { pinnedToTeam: 'mkt' }, { project: null, team: 'ops', visibility: 'Operations', pinnedToTeam: 'ops' }, 'ops'],
    ['a pinned document in its project', { pinnedToTeam: 'mkt' }, { title: 'Plan' }, 'mkt'],
  ]
  for (const [i, [name, before, data, expected]] of cases.entries()) {
    await s.start(`doc-${i}`, before)
    await s.write(`doc-${i}`, 'patch', data)
    assert.equal((await s.stored(`doc-${i}`))['pinnedToTeam'], expected, name)
  }
})

test('a move that names a live team, another project or the workspace in the same write is kept', async () => {
  const s = await places()
  const cases: [string, Record<string, unknown>, Record<string, unknown>, unknown[]][] = [
    ['another team', {}, { project: null, team: 'ops', visibility: 'Operations' }, [null, 'ops', 'Operations']],
    ['another project', {}, { project: 'next', team: 'ops', visibility: 'Operations' }, ['next', 'ops', 'Operations']],
    ['the workspace', {}, { project: null, team: null, visibility: 'Workspace' }, [null, null, 'Workspace']],
    ['the team of the project', {}, { project: null, movedAt: 5 }, [null, 'mkt', 'Marketing']],
    ['the team of the project, a second time', { movedAt: 5 }, { project: null, movedAt: 6 }, [null, 'mkt', 'Marketing']],
    ['the workspace, for a Workspace document', { visibility: 'Workspace', team: undefined }, { project: null, movedAt: 5 }, [null, null, 'Workspace']],
    ['a change of the title', {}, { title: 'Plan', pinned: true }, ['launch', 'mkt', 'Marketing']],
  ]
  for (const [i, [name, before, data, expected]] of cases.entries()) {
    await s.start(`doc-${i}`, before)
    await s.write(`doc-${i}`, 'patch', data)
    assert.deepEqual(placeOf(await s.stored(`doc-${i}`)), expected, name)
  }
})

test('a move is kept with the place it names', async () => {
  const s = await places()
  const cases: [string, Record<string, unknown>, Record<string, unknown>, unknown[]][] = [
    ['the same time', { movedAt: 5 }, { project: null, movedAt: 5 }, RESTRICTED],
    ['an earlier time', { movedAt: 5 }, { project: null, movedAt: 4 }, RESTRICTED],
    ['a word as the time', {}, { project: null, movedAt: 'now' }, RESTRICTED],
    ['a list as the time', {}, { project: null, movedAt: [5] }, RESTRICTED],
    ['a deleted team', { team: 'gone' }, { project: null, movedAt: 5 }, RESTRICTED],
    ['no team', { team: undefined }, { project: null, movedAt: 5 }, RESTRICTED],
    ['the time alone', {}, { movedAt: 5 }, ['launch', 'mkt', 'Marketing']],
    ['the time alone, on a Restricted document', { visibility: 'Restricted', team: undefined }, { movedAt: 5 }, ['launch', null, 'Restricted']],
  ]
  for (const [i, [name, before, data, expected]] of cases.entries()) {
    await s.start(`doc-${i}`, before)
    await s.write(`doc-${i}`, 'patch', data)
    assert.deepEqual(placeOf(await s.stored(`doc-${i}`)), expected, name)
  }
})

test('a document that left its project stays Restricted', async () => {
  const s = await places()
  await s.start('doc')
  const leave = { mutationId: 'leave', collection: 'documents', id: 'doc', op: 'patch', data: { project: null } }
  const [first, twin] = await s.send(leave, leave)
  const [again] = await s.send(leave)
  assert.deepEqual([first?.status, twin?.status, again?.status], ['applied', 'duplicate', 'duplicate'])
  assert.ok(again?.status === 'duplicate' && again.first.status === 'applied')
  assert.deepEqual(placeOf(again.first.record.data), RESTRICTED)
  assert.equal((await s.write('doc', 'patch', { project: null }))?.status, 'applied')
  const { project: _project, ...stale } = inProject
  assert.equal((await s.write('doc', 'put', stale, { baseRev: 1 }))?.status, 'conflict')
  assert.deepEqual(placeOf(await s.stored('doc')), RESTRICTED)

  await s.start('moved', { movedAt: 5 })
  await s.write('moved', 'put', { ...stale, movedAt: 5 })
  assert.deepEqual(placeOf(await s.stored('moved')), RESTRICTED)
})

test('a document of a deleted project is Restricted', async () => {
  const s = await places()
  await s.start('doc')
  await s.start('kept')
  await s.send({ mutationId: 'delete-doc', collection: 'documents', id: 'doc', op: 'delete' }, { mutationId: 'delete-launch', collection: 'projects', id: 'launch', op: 'delete' })
  const { project: _project, ...rest } = inProject
  await s.write('doc', 'put', rest)
  await s.write('kept', 'patch', { project: null })
  assert.deepEqual([placeOf(await s.stored('doc')), placeOf(await s.stored('kept'))], [RESTRICTED, RESTRICTED])

  await s.send({ ...put('projects', 'launch', { name: 'Launch', team: 'mkt', members: ['two'] }), mutationId: 'launch-back' })
  await s.write('kept', 'patch', { project: 'launch' })
  assert.deepEqual(placeOf(await s.stored('kept')), ['launch', null, 'Restricted'])
  await s.write('kept', 'patch', { project: 'launch', team: 'mkt', visibility: 'Marketing' })
  assert.deepEqual(placeOf(await s.stored('kept')), ['launch', 'mkt', 'Marketing'])
})

test('a write by the server follows the same rule as a page', async () => {
  const s = await places()
  await s.start('doc')
  await s.start('named')
  const results = await s.records.mutate(s.browser.accountId, 'server:documents', [
    { mutationId: 'documents:leave', collection: 'documents', id: 'doc', op: 'patch', data: { project: null } },
    { mutationId: 'documents:named', collection: 'documents', id: 'named', op: 'patch', data: { project: null, team: 'ops', visibility: 'Operations' } },
  ])
  assert.deepEqual(results.map(result => result.status), ['applied', 'applied'])
  assert.deepEqual([placeOf(await s.stored('doc')), placeOf(await s.stored('named'))], [RESTRICTED, [null, 'ops', 'Operations']])
})
