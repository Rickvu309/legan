import test from 'node:test'
import assert from 'node:assert/strict'
import { factoryAccess, straightTo } from './straightTo.ts'

const [task, factory, bot] = [{ id: 'task' }, { id: 'factory' }, { id: 'bot' }]
const both = [task, factory]

test('with one usable product a person goes straight in', () => {
  assert.equal(straightTo(both, null, factoryAccess({ enabled: false })), task)
  assert.equal(straightTo([task], null, factoryAccess({ enabled: true })), task)
  assert.equal(straightTo(both, 'factory', factoryAccess({ enabled: false })), task)
})

test('with several a person chooses the first time, and after that the remembered one opens', () => {
  assert.equal(straightTo(both, null, factoryAccess({ enabled: true })), null)
  assert.equal(straightTo(both, 'factory', factoryAccess({ enabled: true })), factory)
  assert.equal(straightTo(both, 'task', factoryAccess({ enabled: true })), task)
  assert.equal(straightTo(both, 'gone', factoryAccess({ enabled: true })), null)
  assert.equal(straightTo([...both, bot], null, factoryAccess({ enabled: false })), null)
})

test('before the answer about the Factory only a remembered other product opens', () => {
  assert.equal(straightTo(both, 'task', null), task)
  assert.equal(straightTo(both, 'factory', null), null)
  assert.equal(straightTo(both, null, null), null)
})

test('a small product opens when remembered and never counts as a second one: Office still opens by default when Factory is off', () => {
  const small = { ...bot, minor: true }
  const apps = [...both, { id: 'router', minor: true }, small]
  assert.equal(straightTo(apps, 'bot', null), small)
  assert.equal(straightTo(apps, 'bot', factoryAccess({ enabled: false })), small)
  assert.equal(straightTo(apps, null, factoryAccess({ enabled: false })), task)
  assert.equal(straightTo(apps, null, factoryAccess({ enabled: true })), null)
})

test('the chooser distinguishes personal access from the workspace switch', () => {
  const on = factoryAccess({ enabled: true, mayUse: true })
  const denied = factoryAccess({ enabled: true, mayUse: false })
  const off = factoryAccess({ enabled: false, mayUse: true })
  const unknown = factoryAccess()
  for (const [access, canSee, target] of [
    [on, true, factory], [denied, false, task], [off, true, task], [unknown, true, factory],
  ] as const) {
    assert.equal(access.mayUse, canSee)
    assert.equal(straightTo(both, 'factory', access), target)
  }
  assert.deepEqual(factoryAccess({ enabled: false }), off)
  assert.equal(factoryAccess({ enabled: true, mayEnable: false }).mayUse, false)
})
