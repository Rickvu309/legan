import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { keyPatterns } from './keyShapes.ts'

test('the Factory and runner use the same key patterns and flags in order', () => {
  const runner = new URL('../../../../runner/redact.mjs', import.meta.url).href
  const script = `import { keyPatterns } from '${runner}'\nconsole.log(JSON.stringify(keyPatterns))`
  const patterns = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' })
  assert.deepEqual(keyPatterns, JSON.parse(patterns))
})
