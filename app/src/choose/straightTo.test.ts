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

test('a small product opens when remembered and never counts as a second one: Office still opens by default when Factory is off', () => {
  const small = { ...bot, minor: true }
  const apps = [...both, { id: 'router', minor: true }, small]
  assert.equal(straightTo(apps, 'bot', null), small)
  assert.equal(straightTo(apps, 'bot', false), small)
  assert.equal(straightTo(apps, null, false), task)
  assert.equal(straightTo(apps, null, true), null)
})
