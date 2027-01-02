import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deskOf, factOf, issue } from './testing/office.ts'

for (const [kind, collection, id, field] of [
  ['issue', 'issues', 'one', 'title'],
  ['project', 'projects', 'launch', 'name'],
  ['document', 'documents', 'plan', 'title'],
] as const) test(`repeating delete and undo keeps the restored ${kind} and its latest name in Settings`, async t => {
  const { c, owner, place, put, patch, records, connect } = await deskOf(t)
  if (kind === 'issue') await put(place, [['issues', id, issue('First', { team: 'crew', project: 'launch' })]])
  if (kind === 'document') await put(place, [['documents', id, { title: 'First', owner: 'mv', visibility: 'Workspace', body: [] }]])
  const agent = await connect(owner)
  const remove = { kind, id, revision: 1, request_id: 'remove' }
  const restore = { target: 'remove', request_id: 'restore' }
  const removed = await agent.use('delete', remove)
  factOf(removed)
  assert.equal(await records.get(place, collection, id), null)
  const restored = await agent.use('undo', restore)
  factOf(restored)
  await patch(place, collection, id, { [field]: 'Later' })
  const edited = await records.get<string>(place, collection, id)
  assert.equal(edited?.data?.[field], 'Later')
  assert.deepEqual(await agent.use('delete', remove), removed)
  assert.deepEqual(await agent.use('undo', restore), restored)
  assert.deepEqual(await records.get(place, collection, id), edited)
  const { body } = await c.page(owner, 'GET', `/connections/${agent.id}/actions`)
  assert.equal(body.length, 2)
  const deleted = body.find((row: { id: string }) => row.id === 'remove')
  assert.deepEqual(deleted.link, { path: `/${kind}/${id}`, title: 'Later' })
  assert.equal(deleted.note, 'Undone')
  assert.equal(deleted.canUndo, false)
})
