import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { after, test } from 'node:test'
import { dependents, packDependencies, quickPlan } from './quick.mjs'

const root = join(import.meta.dirname, '..')
const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).trim().split('\n')
const packs = Object.fromEntries(tracked.filter(f => /^server\/src\/(.+\/)?pack\.yml$/.test(f)).map(f => [f.slice(0, -'/pack.yml'.length), packDependencies(readFileSync(join(root, f), 'utf8'))]))
const plan = paths => quickPlan(paths, { files: tracked, packs })
const step = (result, name) => result.steps.find(s => s.name === name)
const MODULE_ORDER = ['identity', 'workspace', 'files', 'machines', 'runs', 'documents', 'factory', 'channels']

test('pack dependencies are read from list and inline forms, without the public-folder suffix', () => {
  assert.deepEqual(packDependencies('layer: x\ndependencies:\n  - server/src/platform#runtime\n  - server/src/modules/identity\npublic: [index.ts]\n'), ['server/src/platform', 'server/src/modules/identity'])
  assert.deepEqual(packDependencies('dependencies: [a, b#c]\n'), ['a', 'b'])
})

test('every later module and the entry depend on identity, read from the pack.yml files', () => {
  const reached = dependents(packs, ['server/src/modules/identity'])
  for (const name of MODULE_ORDER) assert.ok(reached.includes(`server/src/modules/${name}`), name)
  assert.ok(reached.includes('server/src'))
})

test('a change in one module runs its tests and those of the modules that depend on it, and lists the rest as skipped', () => {
  const result = plan(['server/src/modules/runs/index.ts'])
  const tests = step(result, 'server tests').cmd
  assert.match(tests, /src\/modules\/runs\//)
  assert.match(tests, /src\/modules\/documents\//)
  assert.match(tests, /src\/modules\/channels\//)
  assert.match(tests, /src\/main\.test\.ts/)
  assert.doesNotMatch(tests, /src\/modules\/(identity|workspace|files|machines)\//)
  assert.ok(step(result, 'server tsc'))
  assert.match(step(result, 'server lint').cmd, /server\/src\/modules\/runs\/index\.ts$/)
  assert.ok(result.skipped.includes('server tests of files, identity, machines, workspace: they do not depend on what changed'))
})

test('an app source change typechecks the app and lints its .ts and .tsx files; a server change leaves the app typecheck out', () => {
  const result = plan(['app/src/lib/remote/api.ts', 'app/src/design-system/components/brand/LeganLogo/LeganLogo.tsx'])
  assert.equal(step(result, 'app tsc').cmd, 'bun run --silent typecheck')
  assert.equal(step(result, 'app lint').cmd, 'oxlint src/lib/remote/api.ts src/design-system/components/brand/LeganLogo/LeganLogo.tsx')
  assert.equal(step(result, 'app tests').cmd, 'node --test src/lib/remote/api.test.ts')
  assert.equal(step(plan(['server/src/modules/runs/index.ts']), 'app tsc'), undefined)
})

test('a shared types change typechecks both the app and the server', () => {
  const result = plan(['shared/synced.ts'])
  assert.equal(step(result, 'app tsc').cmd, 'bun run --silent typecheck')
  assert.equal(step(result, 'server tsc').cmd, 'bun run --silent typecheck')
})

test('a migration counts as a change to its module', () => {
  const result = plan(['server/src/modules/channels/migrations/009_x.sql'])
  assert.match(step(result, 'server tests').cmd, /src\/modules\/channels\//)
  assert.doesNotMatch(step(result, 'server tests').cmd, /modules\/documents/)
})

test('a platform change runs only the test next to it, and says the modules were skipped', () => {
  const result = plan(['server/src/platform/outbox.ts'])
  assert.equal(step(result, 'server tests').cmd, 'node --test src/platform/outbox.test.ts')
  assert.match(result.skipped[0], /^server\/src\/platform\/outbox\.ts: every module uses the platform/)
})

test('runner, site, cli and ci changes run the test files next to the changed files', () => {
  assert.equal(step(plan(['runner/launch.mjs']), 'runner tests').cmd, 'node --test test/launch.test.mjs')
  assert.equal(step(plan(['runner/install/release-check.mjs']), 'runner tests').cmd, 'node --test test/release-check.test.mjs')
  assert.equal(step(plan(['site/worker/email.js']), 'site tests').cmd, 'node --test worker/email.test.mjs')
  assert.equal(step(plan(['ci/changes.mjs', 'ci/dev/land.mjs']), 'ci tests').cmd, 'node --test ci/changes.test.mjs ci/dev/land.test.mjs')
  assert.equal(step(plan(['ci/changes.test.mjs']), 'ci tests').cmd, 'node --test ci/changes.test.mjs')
  const cli = plan(['cli/check.js'])
  assert.equal(step(cli, 'cli tests'), undefined)
  assert.deepEqual(cli.skipped, ['cli/check.js: no test next to it'])
})

test('every plan starts with the comment, rule and pack checks, and Markdown alone runs nothing else', () => {
  const result = plan(['docs/LEGAN-DEPLOY.md', 'server/AGENTS.md'])
  assert.deepEqual(result.steps.map(s => s.name), ['comments', 'checks', 'packs'])
  assert.deepEqual(result.skipped, [])
})

test('an app change runs the fast app checks and lints only the changed files', () => {
  const result = plan(['app/src/lib/remote/client.ts'])
  assert.ok(step(result, 'app checks'))
  assert.equal(step(result, 'app lint').cmd, 'oxlint src/lib/remote/client.ts')
})

const scratch = mkdtempSync(join(tmpdir(), 'legan-install-test-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

test('--install installs a missing package before the lane, and skips it while its lockfile is unchanged', () => {
  const dir = join(scratch, 'repo')
  const bin = join(scratch, 'bin')
  mkdirSync(join(dir, 'ci'), { recursive: true })
  mkdirSync(join(dir, 'server'))
  mkdirSync(bin)
  for (const file of ['changes.mjs', 'checked.mjs', 'failing-lines.mjs', 'quick.mjs', 'run.mjs', 'diff.mjs', 'checks.mjs', 'stories.mjs', 'tests.mjs', 'journeys-lane.mjs', 'shaky.mjs']) cpSync(join(import.meta.dirname, file), join(dir, 'ci', file))
  cpSync(join(import.meta.dirname, 'remote'), join(dir, 'ci/remote'), { recursive: true })
  cpSync(join(import.meta.dirname, 'proof'), join(dir, 'ci/proof'), { recursive: true })
  for (const file of ['annotate.mjs', 'steps.mjs']) cpSync(join(import.meta.dirname, 'verify/core', file), join(dir, 'ci/verify/core', file))
  mkdirSync(join(dir, 'app/scripts'), { recursive: true })
  cpSync(join(import.meta.dirname, '../app/scripts/heavy-slot.mjs'), join(dir, 'app/scripts/heavy-slot.mjs'))
  cpSync(join(import.meta.dirname, '../app/scripts/retry-once.mjs'), join(dir, 'app/scripts/retry-once.mjs'))
  writeFileSync(join(dir, 'server/bun.lock'), '{"v":1}')
  const log = join(scratch, 'bun.log')
  writeFileSync(join(bin, 'bun'), `#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(log)}, args.join(' ') + '\\n')
if (args[0] === 'install') fs.mkdirSync(path.join(process.cwd(), args[args.indexOf('--cwd') + 1], 'node_modules'), { recursive: true })
`)
  chmodSync(join(bin, 'bun'), 0o755)
  const env = { ...process.env, PATH: bin + delimiter + process.env.PATH, LEGAN_HEAVY_DIR: join(scratch, 'slots'), LEGAN_LOCAL: 'the test runs a fake server lane' }
  const run = (...args) => spawnSync(process.execPath, ['ci/run.mjs', 'server', ...args], { cwd: dir, env, encoding: 'utf8' })
  const calls = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []

  const without = run()
  assert.equal(without.status, 1)
  assert.match(without.stdout, /Install first: node ci\/run\.mjs server --install, or bun install --frozen-lockfile --cwd server/)
  assert.deepEqual(calls(), [])

  const first = run('--install')
  assert.equal(first.status, 0, first.stdout)
  assert.deepEqual(calls(), ['install --frozen-lockfile --cwd server', '--cwd server run --silent typecheck', '--cwd server run --silent lint', '--cwd server run --silent check:boundaries', '--cwd server run test'], 'a checkout with no nx.json runs each server step itself')
  assert.match(first.stdout, /^inst {2}server/m)

  const again = run('--install')
  assert.equal(again.status, 0)
  assert.match(again.stdout, /^have {2}server {5}installed from this lockfile already/m)
  assert.equal(calls().filter(c => c.startsWith('install ')).length, 1)

  writeFileSync(join(dir, 'server/bun.lock'), '{"v":2}')
  assert.equal(run('--install').status, 0)
  assert.equal(calls().filter(c => c.startsWith('install ')).length, 2)

  const files = run('server/src/modules/work/work.test.ts', 'src/a.test.ts')
  assert.equal(files.status, 0, files.stdout)
  assert.deepEqual(calls().slice(-4), ['--cwd server run --silent typecheck', '--cwd server run --silent lint', '--cwd server run --silent check:boundaries', '--cwd server run test -- src/modules/work/work.test.ts src/a.test.ts'])
  assert.equal(run('src/../../x.test.ts').status, 2)
  assert.equal(run('--only', 'x').status, 2)
})
