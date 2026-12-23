import assert from 'node:assert/strict'
import { test } from 'node:test'
import { data } from '../../demo.ts'
import { blueprintStatus, requirementStatus } from './useStates.ts'

const { requirements, blueprints, factoryRevisions } = data()
const requirement = (key: string) => requirementStatus(requirements.find(one => one.key === key)!, factoryRevisions)
const blueprint = (key: string) => blueprintStatus(blueprints.find(one => one.key === key)!, requirements, factoryRevisions)

test('a requirement says if its text is a kept revision, and never asks by itself', () => {
  assert.deepEqual([requirement('REQ-1'), requirement('REQ-2'), requirement('REQ-3')].map(one => [one.icon, one.label, one.attention]), [
    ['checkCircle', 'Revision 2', false], ['edit', 'Edited since revision 1', false], ['', 'Draft', false],
  ])
})

test('a blueprint asks for you only when it can be approved', () => {
  assert.deepEqual([blueprint('BP-1'), blueprint('BP-2'), blueprint('BP-5')].map(one => [one.icon, one.attention]), [['checkCircle', false], ['edit', true], ['clock', true]])
  assert.equal(blueprintStatus({ ...blueprints.find(one => one.key === 'BP-5')!, requirements: [] }, requirements, factoryRevisions).attention, false)
})
