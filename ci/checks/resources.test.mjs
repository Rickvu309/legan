import assert from 'node:assert/strict'
import test from 'node:test'
import { scanSource } from './resources.mjs'

test('flags global fetch() without signal and allows explicit signal or spread init', () => {
  const bad = `export const ping = (url: string) => fetch(url, { method: 'GET' })`
  const hits = scanSource('server/src/example.ts', bad)
  assert.equal(hits.length, 1)
  assert.match(hits[0], /fetch-signal/)

  const good = `
    export const a = (url: string, signal: AbortSignal) => fetch(url, { method: 'GET', signal })
    export const b = (url: string) => fetch(url, { signal: AbortSignal.timeout(5000) })
    export const c = (url: string, init: RequestInit) => fetch(url, init)
  `
  assert.deepEqual(scanSource('server/src/example.ts', good), [])
})

test('flags new pg.Client() without error listener and allows client.on("error", ...)', () => {
  const bad = `import pg from 'pg'; export const c = () => new pg.Client({ connectionString: 'x' })`
  const hits = scanSource('server/src/db.ts', bad)
  assert.equal(hits.length, 1)
  assert.match(hits[0], /pg-client-error/)

  const good = `import pg from 'pg'; export const c = () => { const client = new pg.Client(); client.on('error', () => {}); return client }`
  assert.deepEqual(scanSource('server/src/db.ts', good), [])
})
