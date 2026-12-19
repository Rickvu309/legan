import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

test('throwaway proof: this test fails the first time on purpose', () => {
  const mark = join(tmpdir(), `legan-shaky-proof-${process.env.GITHUB_RUN_ID ?? 'local'}`)
  if (!existsSync(mark)) {
    writeFileSync(mark, '1')
    assert.fail('fails the first time on purpose')
  }
})
