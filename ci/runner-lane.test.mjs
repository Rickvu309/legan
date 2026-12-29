import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

const workflow = readFileSync(join(resolve(import.meta.dirname, '..'), '.github/workflows/ci.yml'), 'utf8')
const job = workflow.slice(workflow.indexOf('\n  runner:\n'), workflow.indexOf('\n  site:\n'))

test('a part is marked as passed only after its tests ran in the same job, and under its own number', () => {
  const steps = job.slice(job.indexOf('    steps:\n')).split(/\n(?= {6}- )/).slice(1)
  const at = text => steps.findIndex(step => step.includes(text))
  assert.ok(at('actions/cache/restore@') < at('node ci/run.mjs runner --shard'))
  assert.ok(at('node ci/run.mjs runner --shard') < at('> runner-passed'))
  assert.ok(at('> runner-passed') < at('actions/cache/save@'))
  assert.ok(at('actions/cache/save@') < at('upload-failures'))
  assert.equal(at('upload-failures'), steps.length - 1)
  for (const step of steps.slice(at('actions/cache/restore@') + 1, at('upload-failures'))) assert.match(step, /if: steps\.passed\.outputs\.cache-hit != 'true'(?: &&|\n)/)
  assert.match(steps[at('upload-failures')], /if: failure\(\)/)
  assert.match(job, /key: runner-passed-\$\{\{ runner\.os \}\}-\$\{\{ runner\.arch \}\}-\$\{\{ matrix\.part \}\}-of-\$\{\{ strategy\.job-total \}\}-\$\{\{ steps\.content\.outputs\.hash \}\}\n/)
  assert.ok(!job.includes('always()') && !job.includes('continue-on-error') && !job.includes('restore-keys'))
})
