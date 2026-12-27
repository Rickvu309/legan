import assert from 'node:assert/strict'
import test from 'node:test'
import { scanSource } from './no-secret-leaks.mjs'

test('flags unredacted presigned URLs, tokens, and secrets in logs and thrown Errors', () => {
  const bad = `
    export function fail(downloadUrl: string, apiKey: string) {
      log.warn('download.failed', { downloadUrl })
      throw new Error(\`request failed with \${apiKey}\`)
    }
  `
  const hits = scanSource('server/src/example.ts', bad)
  assert.equal(hits.length, 2)
  assert.match(hits[0], /secret-leak/)
  assert.match(hits[1], /secret-leak/)
})

test('allows redacted values and ordinary non-secret fields', () => {
  const good = `
    export function fail(downloadUrl: string, fileId: string) {
      log.warn('download.failed', { fileId, detail: redact(downloadUrl) })
      throw new Error(\`could not fetch file \${fileId}\`)
    }
  `
  assert.deepEqual(scanSource('server/src/example.ts', good), [])
})
