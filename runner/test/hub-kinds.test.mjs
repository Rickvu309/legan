import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const listed = (path, list) => {
  const found = list.exec(readFileSync(new URL(path, import.meta.url), 'utf8'))?.[1] ?? ''
  const kinds = [...found.matchAll(/'([^']+)'/g)].map(([, kind]) => kind).sort()
  assert.notDeepEqual(kinds, [], `No kinds of work were found in ${path}.`)
  return kinds
}

test('the hub counts exactly the kinds of work that the shared list names', () => {
  assert.deepEqual(listed('../hub-count.mjs', /^const KINDS = new Set\(\[([^\]]*)\]\)/m), listed('../../shared/router.ts', /^export type WorkKind =([^\n]*(?:\n +\|[^\n]*)*)/m))
})
