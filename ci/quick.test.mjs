import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { checkParts, quickParts, quickPlan } from './quick.mjs'

const base = 'server/src/modules/base'
const child = 'server/src/modules/child'
const leaf = 'server/src/modules/leaf'
const other = 'server/src/modules/other'
const packs = { [base]: [], [child]: [base], [leaf]: [child], [other]: [] }
const first = `${base}/a.test.ts`
const second = `${base}/b.test.ts`
const direct = `${child}/child.test.ts`
const transitive = `${leaf}/leaf.test.ts`
const platform = 'server/src/platform/http.test.ts'
const root = 'server/src/main.test.ts'
const files = [first, second, direct, transitive, `${other}/other.test.ts`, platform, root, `${base}/a.ts`, 'server/src/platform/http.ts', 'ci/quick.test.mjs']
const withDatabase = "import { testApp } from '../../platform/testing/index.ts'"
const plan = (...paths) => quickPlan(paths, { files, packs, read: () => withDatabase })
const step = ({ steps }) => steps.find(s => s.name === 'server tests')
const shared = (...paths) => ({ name: 'server tests', cwd: 'server', cmd: 'node scripts/test.mjs ' + paths.map(p => p.slice(7)).join(' ') })

test('a single server test runs directly and keeps the checks of the server', () => {
  const run = plan(first)
  assert.deepEqual(step(run), { name: 'server tests', cwd: 'server', cmd: 'node --test src/modules/base/a.test.ts' })
  assert.ok(run.steps.some(s => s.name === 'server lint'))
  assert.ok(run.steps.some(s => s.name === 'server tsc'))
  assert.ok(run.skipped.some(reason => reason.includes('other server tests')))
})

test('edits to several server tests run just those files together, once each', () => {
  const run = plan(platform, direct, first, root, direct, 'ci/quick.test.mjs')
  assert.deepEqual(step(run), shared(root, first, direct, platform))
  assert.equal(run.steps.find(s => s.name === 'ci tests').cmd, 'node --test ci/quick.test.mjs')
  assert.equal(step(plan('ci/quick.test.mjs')), undefined)
  const timed = plan(first, direct, 'server/scripts/seconds.json')
  assert.deepEqual(step(timed), shared(first, direct))
  assert.equal(timed.steps.find(s => s.name === 'ci tests').cmd, 'node --test ci/server-parts.test.mjs')
})

test('editing runner tests alongside a server test keeps both focused on the edited files', () => {
  const runner = 'runner/test/builds.test.mjs'
  const select = (...more) => quickPlan([first, runner, ...more], { files: [...files, runner], packs, read: () => withDatabase })
  const run = select()
  assert.deepEqual(step(run), step(plan(first)))
  assert.equal(run.steps.find(s => s.name === 'runner tests').cmd, 'node --test test/builds.test.mjs')
  assert.deepEqual(step(select(direct)), shared(first, direct))
  for (const path of ['runner/test/removed.test.mjs', 'runner/test/only-made-up.cjs', 'runner/api.mjs', 'shared/router.ts', `${base}/a.ts`, `${base}/gone.test.ts`]) {
    assert.deepEqual(step(select(path)), shared(first, second, direct, transitive), path)
  }
})

test('source changes and deleted tests keep the module and its dependents', () => {
  for (const paths of [[`${base}/a.ts`], [first, `${base}/a.ts`], [first, `${base}/gone.test.ts`], [first, 'server/package.json'], [first, 'shared/router.ts'], [first, 'runner/api.mjs']]) {
    const run = plan(...paths)
    assert.deepEqual(step(run), shared(first, second, direct, transitive))
    assert.ok(run.skipped.includes('server tests of other: they do not depend on what changed'))
  }
})

test('a platform edit keeps the test next to it together with any affected module tests', () => {
  const run = plan('server/src/platform/http.ts', first)
  assert.deepEqual(step(run), shared(first, second, direct, transitive, platform))
  assert.ok(run.skipped.some(reason => reason.includes('every module uses the platform')))
  assert.equal(step(plan('server/src/platform/http.ts')).cmd, 'node --test src/platform/http.test.ts')
})

test('quick runs a database-free group directly and leaves mixed groups on the shared database', () => {
  const sources = {
    [first]: "import { test } from 'node:test'",
    [second]: "import { prep } from './prep.ts'",
    [direct]: "import { setup } from './testing/setup.ts'",
    [platform]: "import { testPlatform } from './testing/index.ts'",
  }
  const run = (...paths) => step(quickPlan(paths, { files, packs, read: path => sources[path] }))
  assert.equal(run(first, second).cmd, 'node --test src/modules/base/a.test.ts src/modules/base/b.test.ts')
  assert.deepEqual(run(direct, first, direct), shared(first, direct))
  assert.deepEqual(run(direct, first, platform), shared(first, direct, platform))
})

test('a test in the testing directory can use a database through a sibling', () => {
  const sibling = 'server/src/platform/testing/databases.test.ts'
  const read = path => path === sibling ? "import { testPlatform } from './index.ts'" : ''
  const run = quickPlan([first, sibling], { files: [...files, sibling], packs, read })
  assert.deepEqual(step(run), shared(first, sibling))
})

test('quick checks the runner version first for additions, edits and deletions, including the installer', () => {
  const plan = (path, files) => quickPlan([path], { files, packs: {} }).steps.map(step => step.cmd)
  const check = 'node runner/install/release-check.mjs'
  for (const path of ['runner/git.mjs', 'runner/package.json', 'runner/install/install.sh', 'runner/install/node.json', 'runner/install/build.mjs', 'runner/install/build-v1.mjs']) {
    assert.equal(plan(path, [path])[0], check)
    assert.equal(plan(path, [])[0], check)
  }
  for (const path of ['runner/test/git.test.mjs', 'runner/bench/run.mjs', 'server/readme.md']) {
    assert.ok(!plan(path, [path]).includes(check))
  }
})

test('quick keeps separate TypeScript build information in each package, bypasses it with --fresh, and runs server tsc on server/tsconfig.json', () => {
  const checks = fresh => quickPlan(['shared/types.ts'], { files, packs, fresh }).steps.filter(s => s.name.endsWith(' tsc'))
  assert.deepEqual(checks(false).map(s => s.cwd), ['server', 'app'])
  for (const check of checks(false)) assert.equal(check.cmd, 'bun run --silent typecheck --incremental --tsBuildInfoFile ./node_modules/.cache/legan-quick.tsbuildinfo')
  assert.deepEqual(checks(true).map(s => s.cmd), ['bun run --silent typecheck', 'bun run --silent typecheck'])
  assert.ok(quickPlan(['server/tsconfig.json'], { files, packs }).steps.some(s => s.name === 'server tsc'))
})

const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: import.meta.dirname + '/..', encoding: 'utf8' }).split('\0').filter(path => path && existsSync(import.meta.dirname + '/../' + path))
const tests = tracked.filter(path => /\.test\.(m?js|ts)$/.test(path))
const whole = quickPlan([...tests, 'runner/api.mjs'], { files: tracked, packs: {} }).steps
const units = steps => steps.flatMap(({ name, cwd, cmd }) => {
  if (!name.endsWith(' tests')) return [[name, cwd, cmd]]
  const [node, command, ...names] = cmd.split(' ')
  return names.map(file => [name, cwd, node, command, file])
}).sort()

test('the two parts preserve every planned command, folder and file exactly once', () => {
  const { runner, rest } = quickParts(whole)
  assert.deepEqual(units([...rest, ...runner]), units(whole))
  assert.ok(runner.every(s => s.name.endsWith(' tests')))
  const names = units(runner).map(row => row.at(-1))
  for (const path of tests.filter(path => path.startsWith('runner/test/'))) assert.ok(names.includes(path.slice(7)), path)
  for (const path of ['channels/real-runner', 'documents/real-runner', 'machines/real-runner', 'runs/real-runner', 'runs/hub-guest-runner', 'runs/hub-heard-runner', 'machines/accounts-runner', 'machines/network-runner', 'machines/hub-requests-runner', 'machines/tailscale-sign-in-runner', 'factory/proxied-build']) {
    assert.ok(names.includes(`src/modules/${path}.test.ts`), path)
  }
  assert.ok(names.includes('src/runnerRefusal.test.ts'))
  assert.ok(!names.includes('src/modules/bot/entries.test.ts'))
  assert.ok(!names.includes('ci/quick.test.mjs'))
})

for (const fault of ['missing', 'duplicated']) {
  test(`a ${fault} file invalidates the split before execution`, () => {
    const steps = plan(first).steps
    const rest = steps.filter(s => !s.name.endsWith(' tests'))
    const runner = steps.filter(s => s.name.endsWith(' tests'))
    if (fault === 'missing') runner.pop()
    else rest.push(...runner)
    assert.throws(() => checkParts(steps, { runner, rest }), /plan mismatch/)
  })
}

test('indirect runner starts and unresolved loads belong to runner', () => {
  const sources = {
    'a.test.ts': "import './helper.ts'",
    'helper.ts': "export * from './runner/start.mjs'",
    'runner/start.mjs': 'export {}',
    'b.test.ts': "import './gone.ts'",
    'c.test.ts': "import './late.ts'",
    'late.ts': 'import' + '(path)',
    'd.test.ts': "import './safe.ts'",
    'safe.ts': "import './d.test.ts'\nconst store = { async require(id) {} }\nstore.require(id)",
  }
  const cmd = 'node --test a.test.ts b.test.ts c.test.ts d.test.ts'
  const parts = quickParts([{ name: 'ci tests', cwd: '.', cmd }], path => sources[path])
  assert.equal(parts.runner[0].cmd, 'node --test a.test.ts b.test.ts c.test.ts')
  assert.equal(parts.rest[0].cmd, 'node --test d.test.ts')
})

test('fixture URLs stay in rest while an unknown path from the repository root needs runner', () => {
  const cmd = 'node --test ci/root.test.mjs'
  const source = 'new URL' + '(`../${path}`, import.meta.url)'
  assert.equal(quickParts([{ name: 'ci tests', cwd: '.', cmd }], () => source).runner[0].cmd, cmd)
  const rest = units(quickParts(whole).rest).map(row => row.at(-1))
  for (const path of ['channels/replies', 'files/http', 'runs/runs']) assert.ok(rest.includes(`src/modules/${path}.test.ts`), path)
})

const long = 'v'.repeat(130) + '.test.mjs'
const fake = `
  import child from 'node:child_process'
  import { EventEmitter } from 'node:events'
  import fs from 'node:fs'
  import { syncBuiltinESMExports } from 'node:module'
  const paths = JSON.parse(process.argv.splice(2, 1)[0])
  fs.existsSync = () => true
  const read = fs.readFileSync
  fs.readFileSync = (file, ...args) => paths.some(path => String(file).endsWith(path)) ? 'export {}' : read(file, ...args)
  child.execFileSync = (_, [op]) => op === 'merge-base' ? 'abcd123' : op === 'diff' ? '' : paths.join('\\0')
  child.spawn = cmd => {
    console.log('ran', cmd)
    const proc = new EventEmitter()
    proc.stdout = new EventEmitter()
    proc.stderr = new EventEmitter()
    const failures = cmd.split(' ').filter(path => path.includes('${long}'))
    const stdout = failures.flatMap(path => ['test at ' + path + ':2:1', 'test at ' + path + ':4:1']).join('\\n')
    const status = Number(failures.length > 0 || cmd.includes('unnamed.test.mjs'))
    queueMicrotask(() => {
      if (stdout) proc.stdout.emit('data', Buffer.from(stdout))
      proc.emit('close', status, null)
    })
    return proc
  }
  syncBuiltinESMExports()
`
function invoke(paths, ...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(fake), 'run.mjs', JSON.stringify(paths), ...args], { cwd: import.meta.dirname, encoding: 'utf8' })
  return { status, stdout, stderr, last: stdout.trimEnd().split('\n').at(-1) }
}

for (const [part, other, folder] of [['runner', 'rest', 'runner/test'], ['rest', 'runner', 'ci']]) {
  test(`a failed ${part} part names only the failing file and never retries it`, () => {
    const result = invoke([`${folder}/a.test.mjs`, `${folder}/${long}`, `${folder}/z.test.mjs`], 'quick', '--part', part)
    assert.equal(result.status, 1, result.stderr)
    assert.equal(result.stdout.split('\n').filter(line => line.startsWith('ran ') && line.includes(long)).length, 1)
    const lines = result.stdout.split('\n')
    assert.equal(lines.find(line => line.startsWith('Failed files:')), `Failed files: ${part === 'runner' ? 'test' : folder}/${long}`)
    assert.ok(lines.find(line => line.startsWith('fail ')).endsWith('...'))
    assert.equal(result.last, `${part} failed. Still owed: ${other}.`)
  })
}

test('a failed step lists all failing files beyond the excerpt or says none were named', () => {
  const paths = Array.from({ length: 14 }, (_, i) => `ci/${100 + i}${long}`)
  const result = invoke(paths, 'quick', '--part', 'rest')
  assert.equal(result.stdout.split('\n').find(line => line.startsWith('Failed files:')), 'Failed files: ' + paths.join(', '))
  assert.match(invoke(['ci/unnamed.test.mjs'], 'quick', '--part', 'rest').stdout, /^Failed files: no file was named$/m)
})

test('each part reports its share of the planned files before the first step', () => {
  for (const [part, count] of [['runner', 1], ['rest', 2]]) {
    const result = invoke(['ci/a.test.mjs', 'ci/b.test.mjs', 'runner/test/c.test.mjs'], 'quick', '--part', part)
    assert.equal(result.stdout.split('\n')[0], `${part}: ${count} of 3 test files`)
  }
})

test('a passing or empty part leaves the other part outstanding', () => {
  assert.equal(invoke([], 'quick', '--part', 'rest').last, 'rest passed. Still owed: runner.')
  const empty = invoke([], 'quick', '--part', 'runner')
  assert.equal(empty.status, 0)
  assert.equal(empty.last, 'runner had nothing to run. Still owed: rest.')
  assert.doesNotMatch(empty.stdout, /^ran /m)
})

test('plain quick runs independent steps concurrently while keeping deterministic output and exit status', () => {
  const result = invoke([], 'quick')
  assert.equal(result.status, 0, result.stderr)
  const steps = plan().steps
  assert.deepEqual(result.stdout.trim().replace(/\d+\.\ds/g, 'TIME').split('\n'), [
    '0 changed paths since abcd123',
    ...steps.map(({ cmd }) => `ran ${cmd} 2>&1`),
    ...steps.map(({ name }) => `pass  ${name.padEnd(12)}  TIME`),
    'Passed in TIME. CI runs the lanes this change selects.',
  ])
})

test('only quick accepts a named runner or rest part', () => {
  for (const args of [['quick', '--part'], ['quick', '--part', 'unknown'], ['changed', '--part', 'rest']]) {
    const result = invoke([], ...args)
    assert.equal(result.status, 2)
    assert.match(result.stderr, /Usage: .*--part/)
  }
})
