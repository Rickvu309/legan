import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { HALF, PARTS, runnable } from './site-lane.mjs'

const root = join(import.meta.dirname, '..')
const read = path => readFileSync(join(root, path), 'utf8')
const run = read('ci/run.mjs')
const start = run.indexOf('\nconst SITE = {\n')
const body = run.slice(start, run.indexOf('\n}\n', start))

test('the lane without --only is its parts and nothing else, so no step is lost or runs twice', () => {
  assert.deepEqual([...body.matchAll(/^ {2}(\w+):/gm)].map(([, part]) => part), PARTS)
  assert.ok(run.includes('\n  site: only ? SITE[only] : [atOnce(...Object.values(SITE))],\n'))
  const steps = [...body.matchAll(/atRoot\('([^']+)'/g)].map(([, name]) => name)
  assert.equal(new Set(steps).size, steps.length, steps.join(' '))
  assert.ok(PARTS.every(runnable))
  assert.ok(!runnable('no-such-part'))
})

test('the pages part runs every script of the check of site/, and each group of its browser check', () => {
  const commands = JSON.parse(read('site/package.json')).scripts
  const steps = name => {
    const parts = commands[name].split(' && ').map(command => /^bun run ([\w:]+)$/.exec(command)?.[1])
    return parts.every(Boolean) ? parts.flatMap(steps) : [name]
  }
  const scripts = [...new Set([...body.matchAll(/bun run --cwd site ([\w:]+)/g)].map(([, name]) => name))]
  assert.deepEqual(scripts.filter(name => name !== 'test:server'), steps('check'))
  const browser = read('site/scripts/check-browser.mjs')
  const groups = [...body.matchAll(/check:browser (\w+)/g)].map(([, name]) => name)
  assert.deepEqual(groups, [...browser.match(/const GROUPS = \[(.+)\]/)[1].matchAll(/'(\w+)'/g)].map(([, name]) => name))
  assert.ok(browser.includes(`const checks = { ${groups.map(name => `${name}: ${name}Checks`).join(', ')} }`))
  assert.ok(browser.includes('of group ? checks[group] : Object.values(checks).flat()'))
})

test('the two halves of the stack tests take the same files and the same pattern, one the names that match it and one the rest', () => {
  assert.ok(body.includes("`node --test --test-name-pattern='${STACK_HALF}' ${DEV_TESTS}`"))
  assert.ok(body.includes("`node --test --test-skip-pattern='${STACK_HALF}' ${DEV_TESTS}`"))
  const texts = readdirSync(join(root, 'ci/dev')).filter(name => name.endsWith('.test.mjs')).map(name => [name, read(`ci/dev/${name}`)])
  for (const [name, text] of texts) assert.doesNotMatch(text, /\bt\.test\(|\b(?:describe|suite)\(/, `${name} nests tests, and a nested name that matches the pattern inside a parent that does not would run in both halves`)
  const names = texts.flatMap(([, text]) => [...text.matchAll(/^test\((['"`])(.+?)\1/gm)].map(([, , title]) => title))
  const named = names.filter(name => new RegExp(HALF).test(name)).length
  assert.ok(named > names.length / 4 && named < names.length * 3 / 4, `${named} of ${names.length}`)
})

test('the browser check refuses a group it does not have', () => {
  const refused = spawnSync(process.execPath, [join(root, 'site/scripts/check-browser.mjs'), 'no-such-group'], { encoding: 'utf8' })
  assert.deepEqual([refused.status, refused.stdout], [2, ''], refused.stderr)
  assert.match(refused.stderr, /^Usage: .*\[landing\|home\|lab\|legal\|products\|held\|sign\|skew\|parts\|move\]/)
})

test('the site job takes its parts from the change map', () => {
  const workflow = read('.github/workflows/ci.yml')
  const start = workflow.indexOf('\n  site:\n')
  const job = workflow.slice(start, workflow.indexOf('\n\n  ', start + 1))
  assert.ok(job.includes('part: ${{ fromJSON(needs.changes.outputs.lanes).site }}'))
  assert.ok(job.includes('run: exec node ci/run.mjs site --only "$PART"'))
  assert.ok(job.includes('PART: ${{ matrix.part }}'))
  assert.ok(job.includes('fail-fast: false'))
  assert.ok(job.includes("browser: ${{ matrix.part != 'stack' && matrix.part != 'pages' && 'true' || 'false' }}"))
  for (const part of PARTS) {
    const start = body.indexOf(`\n  ${part}: [\n`)
    const steps = body.slice(start, body.indexOf('\n  ],', start))
    assert.equal(steps.includes('check:browser'), part !== 'pages' && part !== 'stack', part)
  }
})
