import test from 'node:test'
import assert from 'node:assert/strict'
import { straightTo } from './straightTo.ts'

const [task, factory, bot] = [{ id: 'task' }, { id: 'factory' }, { id: 'bot' }]
const both = [task, factory]

test('with one usable product a person goes straight in', () => {
  assert.equal(straightTo(both, null, false), task)
  assert.equal(straightTo([task], null, true), task)
  assert.equal(straightTo(both, 'factory', false), task)
})

test('with several a person chooses the first time, and after that the remembered one opens', () => {
  assert.equal(straightTo(both, null, true), null)
  assert.equal(straightTo(both, 'factory', true), factory)
  assert.equal(straightTo(both, 'task', true), task)
  assert.equal(straightTo(both, 'gone', true), null)
  assert.equal(straightTo([...both, bot], null, false), null)
})

test('before the answer about the Factory only a remembered other product opens', () => {
  assert.equal(straightTo(both, 'task', null), task)
  assert.equal(straightTo(both, 'factory', null), null)
  assert.equal(straightTo(both, null, null), null)
})

test('a small product with its own address opens when remembered, and never keeps a person from going straight into the one large product', () => {
  const minor = { ...bot, minor: true }
  assert.equal(straightTo([...both, minor], null, false), task)
  assert.equal(straightTo([...both, minor], 'bot', false), minor)
  assert.equal(straightTo([...both, minor], null, true), null)
})

test('an Office shortcut opens when remembered and still lets Office open by default when Factory is off', () => {
  const shortcut = { ...bot, shortcut: true }
  const apps = [...both, shortcut]
  assert.equal(straightTo(apps, 'bot', null), shortcut)
  assert.equal(straightTo(apps, 'bot', false), shortcut)
  assert.equal(straightTo(apps, null, false), task)
  assert.equal(straightTo(apps, null, true), null)
})
