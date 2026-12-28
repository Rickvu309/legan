import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setup } from './testing/bench.ts'

test('project module settings survive a rename and leave other projects and records unchanged', async () => {
  const t = await setup()
  const who = await t.person('modules@legan.test')
  const project = (id: string) => t.record(who, 'projects', id)
  const patch = (mutationId: string, data: object) => t.sync(who, { mutationId, collection: 'projects', id: 'portal', op: 'patch', data })
  const other = await t.sync(who, { mutationId: 'other', collection: 'projects', id: 'other', op: 'put', data: { id: 'other', name: 'Other' } })
  assert.equal(other?.status, 'applied')
  const before = await project('other')
  assert.ok(before)
  const requirement = await t.requirement(who)
  const record = await t.record(who, 'requirements', requirement.id)
  assert.ok(record)
  const original = await project('portal')
  assert.ok(original?.data)
  assert.equal(original.data['factoryModules'], undefined)
  const factoryModules = { order: ['tests', 'requirements', 'reports'], hidden: ['requirements', 'reports'] }
  assert.equal((await patch('modules', { factoryModules }))?.status, 'applied')
  assert.equal((await patch('rename', { name: 'Renamed' }))?.status, 'applied')
  const renamed = await project('portal')
  assert.ok(renamed?.data)
  assert.equal(renamed.data['name'], 'Renamed')
  assert.deepEqual(renamed.data['factoryModules'], factoryModules)
  assert.deepEqual(await project('other'), before)
  assert.deepEqual(await t.record(who, 'requirements', requirement.id), record)
})
