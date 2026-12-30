import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, type MutationResult } from './index.ts'
import { syncRead } from './read.ts'

test('a shared project keeps file text through a patch, a whole save, removal and Undo without returning it', async t => {
  const { app, platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const { accountId: owner, headers } = await testSignIn(app, platform)
  assert.equal((await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
  const { accountId: member } = await testSignIn(app, platform)
  const members = membersFor(platform.db, owner)
  await members.allowSeveral()
  await members.join(member, 'Member')
  const people = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const records = workspace.start(platform, <H extends object>() => people as unknown as H)
  const reader = { workspace: owner, person: owner }
  const brief = { id: 'brief', fileId: 'brief', name: 'Brief.docx', usedByLegan: true }
  const budget = { id: 'budget', fileId: 'budget', name: 'Budget.docx', usedByLegan: true }
  const project = { id: 'launch', name: 'Launch', team: null, members: [owner, member] }
  const full = (files: typeof brief[]) => files.map(file => ({ ...file, text: 'ok', excerpt: [`Confidential ${file.id}`] }))
  const stored = async () => (await records.get<string>(owner, 'projects', project.id))?.data
  const files = [brief, budget]
  const data = { ...project, files: full(files) }
  await records.mutate<string>(owner, 'browser', [{ mutationId: 'seed', collection: 'projects', id: project.id, op: 'put', data }])
  assert.deepEqual(await stored(), data)
  const snapshot = await syncRead(platform.db, people, reader).snapshot()
  const listed = snapshot?.value.records.find(row => row.collection === 'projects' && row.id === project.id)?.data
  assert.deepEqual(listed, { ...project, files })
  const save = async (mutationId: string, name: string, next: typeof files, from?: typeof files) => {
    const sent = from ? { op: 'patch', data: { files: next }, from: { files: from } } : { op: 'put', data: { ...listed, name, files: next } }
    const mutations = [{ mutationId, collection: 'projects', id: project.id, ...sent }]
    const response = await app.request('/api/sync/mutations', { method: 'POST', headers, body: JSON.stringify({ mutations }) })
    const text = await response.text()
    assert.equal(response.status, 200, text)
    assert.doesNotMatch(text, /"text"|"excerpt"|Confidential/)
    const { results } = JSON.parse(text) as { results: MutationResult[] }
    assert.equal(results.length, 1)
    const result = results[0]
    assert.equal(result?.status, 'applied', text)
    assert.deepEqual(result.record.data?.['files'], next)
    assert.deepEqual(await stored(), { ...project, name, files: full(next) })
  }
  const changed = [{ ...brief, usedByLegan: false }, budget]
  await save('patch', project.name, changed, files)
  await save('whole', 'Second launch', files)
  await save('remove', 'Second launch', [brief], files)
  await save('undo', 'Second launch', files, [brief])
})
