import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { PARTS, runnable } from './docs-lane.mjs'

test('the docs job takes its parts from the workflow matrix', () => {
  assert.deepEqual(PARTS, ['build', '1/3', '2/3', '3/3', 'frame'])
  assert.equal(runnable('build'), true)
  assert.equal(runnable('pages'), false)
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/ci.yml'), 'utf8')
  const start = workflow.indexOf('\n  docs:\n')
  const job = workflow.slice(start, workflow.indexOf('\n\n  ', start + 1))
  assert.ok(job.includes('part: [build, 1/3, 2/3, 3/3, frame]\n'))
  assert.ok(job.includes('- run: exec node ci/run.mjs docs --only "$PART"\n'))
  const parts = readFileSync(join(import.meta.dirname, '../docs-site/scripts/browser-parts.mjs'), 'utf8')
  assert.ok(parts.includes("export const PARTS = ['build', '1/3', '2/3', '3/3', 'frame']\n"))
  const run = readFileSync(join(import.meta.dirname, 'run.mjs'), 'utf8')
  assert.ok(run.includes("mode === 'docs' ? docsRuns(only)"))
  assert.ok(run.includes('bun run --cwd docs-site check:browser ${only}'))
})
