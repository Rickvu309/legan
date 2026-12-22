import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const read = path => readFileSync(join(import.meta.dirname, '..', path), 'utf8')
const TABLE = 'app/src/lib/remote/runReads.ts'
const LISTS = ['server/src/modules/runs/promptReads.json', 'server/src/modules/documents/promptReads.json']

const tableOf = text => Object.fromEntries([...text.matchAll(/^ {2}(\w+): \[(.*)\],$/gm)].map(([, collection, fields]) => [collection, [...fields.matchAll(/'(\w+)'/g)].map(m => m[1])]))
const advice = (table, lists) => lists.flatMap(list => Object.entries(list).flatMap(([collection, fields]) => fields.filter(field => !table[collection]?.includes(field))
  .map(field => `A run’s prompt reads ${collection}.${field}, and Send does not wait for it. Add '${field}' to ${collection} in ${TABLE}.`)))

test('Send waits for every field the server says a run’s prompt reads', () => {
  const table = tableOf(read(TABLE))
  assert.ok(Object.keys(table).length >= 5, `${TABLE} holds one line for each collection`)
  const missing = advice(table, LISTS.map(path => JSON.parse(read(path))))
  assert.equal(missing.length, 0, missing.join('\n'))
})

test('a field missing from the table is named, with the place to add it', () => {
  assert.deepEqual(advice({ issues: ['title'] }, [{ issues: ['priority', 'title'] }]), [`A run’s prompt reads issues.priority, and Send does not wait for it. Add 'priority' to issues in ${TABLE}.`])
})
