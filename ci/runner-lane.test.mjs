import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, normalize, resolve } from 'node:path'
import { test } from 'node:test'

const root = resolve(import.meta.dirname, '..')
const read = path => readFileSync(join(root, path), 'utf8')
const workflow = read('.github/workflows/ci.yml')
const job = workflow.slice(workflow.indexOf('\n  runner:\n'), workflow.indexOf('\n  site:\n'))
const keyed = job.match(/git rev-parse (.+)\)/)[1].split(' ').map(ref => ref.replace(/^HEAD:/, ''))
const OUTSIDE = /['"`]\.\.\/\.\.\/((?:app|ci|cli|docs-site|server|shared|site)\/[^'"`]+)['"`]/g

test('a part of the runner lane is skipped only for the same runner folder, tools, division and files read outside it', () => {
  const outside = readdirSync(join(root, 'runner/test')).filter(name => name.endsWith('.mjs'))
    .flatMap(name => [...read(`runner/test/${name}`).matchAll(OUTSIDE)].map(([, path]) => normalize(path)))
  assert.ok(outside.length)
  assert.deepEqual([...keyed].sort(), [...new Set(['runner', '.node-version', '.bun-version', 'ci/runner-tests.mjs', ...outside])].sort())
  const { inputs } = JSON.parse(read('ci/nx/projects.json')).projects.find(project => project.name === 'runner').targets.test
  assert.deepEqual([...inputs].sort(), [...new Set(['toolchain', '{workspaceRoot}/runner/**/*', ...outside.map(path => `{workspaceRoot}/${path}`)])].sort())
})

test('a part is marked as passed only after its tests ran in the same job, and under its own number', () => {
  const steps = job.slice(job.indexOf('    steps:\n')).split(/\n(?= {6}- )/).slice(1)
  const at = text => steps.findIndex(step => step.includes(text))
  assert.ok(at('actions/cache/restore@') < at('node ci/run.mjs runner --shard'))
  assert.ok(at('node ci/run.mjs runner --shard') < at('> runner-passed'))
  assert.equal(at('actions/cache/save@'), steps.length - 1)
  for (const step of steps.slice(at('actions/cache/restore@') + 1)) assert.match(step, /if: steps\.passed\.outputs\.cache-hit != 'true'(?: &&|\n)/)
  assert.match(job, /key: runner-passed-\$\{\{ runner\.os \}\}-\$\{\{ runner\.arch \}\}-\$\{\{ matrix\.part \}\}-of-\$\{\{ strategy\.job-total \}\}-\$\{\{ steps\.content\.outputs\.hash \}\}\n/)
  assert.ok(!job.includes('always()') && !job.includes('continue-on-error') && !job.includes('restore-keys'))
})
