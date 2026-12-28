import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { PARTS, runnable } from './cli-lane.mjs'

test('the CLI stories check builds once and checks each generated template in its own job', () => {
  const examples = readFileSync(join(import.meta.dirname, '../cli/test/stories-examples.js'), 'utf8')
  assert.deepEqual(PARTS, ['build', 'qa-collection', 'qa-issues', 'qa-settings', 'qa-table', 'qa-detail', 'qa-board'])
  for (const slug of PARTS.slice(1)) assert.ok(examples.includes(`['${slug}'`), slug)
  assert.equal(runnable('build'), true)
  assert.equal(runnable('qa-board'), true)
  assert.equal(runnable('stories'), false)
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/ci.yml'), 'utf8')
  const build = workflow.slice(workflow.indexOf('\n  cli-build:\n'), workflow.indexOf('\n\n  ', workflow.indexOf('\n  cli-build:\n') + 1))
  const job = workflow.slice(workflow.indexOf('\n  cli:\n'), workflow.indexOf('\n\n  ', workflow.indexOf('\n  cli:\n') + 1))
  assert.ok(build.includes('run: exec node ci/run.mjs cli:stories --only build\n'))
  assert.ok(build.includes('name: cli-stories\n'))
  assert.ok(build.includes('include-hidden-files: true\n'))
  assert.ok(job.includes('needs: [changes, cli-build]\n'))
  assert.ok(job.includes('part: [qa-collection, qa-issues, qa-settings, qa-table, qa-detail, qa-board]\n'))
  assert.ok(job.includes('name: cli-stories\n'))
  assert.ok(job.includes('- run: exec node ci/run.mjs cli:stories --only "$PART"\n'))
  const run = readFileSync(join(import.meta.dirname, 'run.mjs'), 'utf8')
  assert.ok(run.includes("mode === 'cli:stories' ? cliRuns(only)"))
  assert.ok(run.includes('node cli/test/stories-ci.mjs ${only}'))
})
