import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('the page and server agree on the names in page error reports', () => {
  const app = readFileSync(new URL('../app/src/lib/remote/pageError.ts', import.meta.url), 'utf8')
  const server = readFileSync(new URL('../server/src/modules/needs/pageError.ts', import.meta.url), 'utf8')
  const names = (source, pattern) => {
    const list = pattern.exec(source)?.[1]
    assert.ok(list)
    return list.split(',').map(name => name.trim()).sort()
  }
  assert.deepEqual(names(app, /const pages = new Set\(\[([^\]]+)\]/), names(server, /page: z\.enum\(\[([^\]]+)\]/))
})
