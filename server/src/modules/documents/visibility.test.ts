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
