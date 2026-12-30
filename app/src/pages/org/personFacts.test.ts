import assert from 'node:assert/strict'
import { test } from 'node:test'
import { personFacts } from './personFacts.ts'

const people = [{ id: 'td', name: 'Tuấn Đỗ' }, { id: 'hp', name: 'Hana Pham' }]

test('a person’s page says when somebody joined and whom they report to, as stored', () => {
  assert.deepEqual(personFacts({}, { joined: 'Jan 2027', reportsTo: 'hp' }, people), { joined: 'Jan 2027', reportsTo: people[1] })
  assert.deepEqual(personFacts({}, { joined: 'Jan 2027', reportsTo: null }, people), { joined: 'Jan 2027', reportsTo: 'None' })
  assert.deepEqual(personFacts({ joined: 'Dec 2026' }, undefined, people), { joined: 'Dec 2026', reportsTo: null })
})

test('what isn’t stored isn’t said', () => {
  assert.deepEqual(personFacts({}, undefined, people), { joined: null, reportsTo: null })
  assert.deepEqual(personFacts({}, { joined: '' }, people), { joined: null, reportsTo: null })
  assert.deepEqual(personFacts({}, { reportsTo: 'gone' }, people), { joined: null, reportsTo: null })
})

test('a membership day is shown as a short calendar date', () => {
  assert.equal(personFacts({ joined: '2026-01-02' }, undefined, people).joined, 'Jan 2, 2026')
})
