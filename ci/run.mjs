import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { LANES, PAGES_STORIES, changes, storiesReason } from './changes.mjs'
import { MAX_SHARDS, describe, plan, selectStories } from './stories.mjs'
import { recordPass } from './checked.mjs'
import { blockLines } from './failing-lines.mjs'
import { packDependencies, quickPlan } from './quick.mjs'
import { heavySlot } from '../app/scripts/heavy-slot.mjs'
import { TEST_GLOBS, selectTests } from './tests.mjs'
import { serverTestPath, storyPattern } from './remote/tasks.mjs'
import { LANE as JOURNEYS } from './journeys-lane.mjs'
import { UI_TEST_FILES, noUiTest, uiTestsNamed } from './remote/ui-tests.mjs'
import { noteShaky } from '../app/scripts/retry-once.mjs'
import { SHAKY_DIR, passedOnRetry, readShaky, shakyAnnotation } from './shaky.mjs'

const root = resolve(import.meta.dirname, '..')
const app = join(root, 'app')
const MODES = [
  'quick', 'changed', 'preflight', 'all', 'static', 'ui',
  'stories', 'stories:all', 'stories:pages', 'a11y', 'parity',
  'cli-unit', 'cli:unit', 'cli:stories', 'cli',
  'server', 'site', 'image', 'journeys', 'install', 'windows', 'storybook',
]
const OWN_PACKAGE = { server: 'server', 'server:static': 'server', site: 'site', image: '.railway', install: 'runner', windows: 'runner' }
const PARALLEL_LANES = new Set(['static', 'server:static'])
const LIGHT_LANES = new Set(['comments', 'static', 'cli-unit', 'server:static'])
const STORYBOOK = ['stories', 'a11y', 'parity']

function usage() {
  console.error(`Usage: node ci/run.mjs ${MODES.join('|')} [--json] [--shard k/n] [--only <story id pattern>|<journey>|<ui test name pattern>] [--no-build] [--full] [--install] | server [<server test file>...]`)
  process.exit(2)
}

let args
try {
  args = parseArgs({
    options: {
      json: { type: 'boolean' },
      shard: { type: 'string' },
      only: { type: 'string' },
      'no-build': { type: 'boolean' },
      full: { type: 'boolean' },
      install: { type: 'boolean' },
    },
    allowPositionals: true,
  })
} catch {
  usage()
}

const { values: { json, shard, only, 'no-build': noBuild, full, install }, positionals: [mode, ...extra] } = args
const [k, n] = shard?.match(/^(\d+)\/(\d+)$/)?.slice(1).map(Number) ?? []
if (!MODES.includes(mode)) usage()
const serverTests = extra.map(serverTestPath)
if (extra.length && (mode !== 'server' || serverTests.some(path => !path))) usage()
const onlyFits = mode === 'journeys' ? JOURNEYS.includes(only) : ['stories', 'stories:all', 'a11y', 'parity', 'ui'].includes(mode) && storyPattern(only)
if (only !== undefined && !onlyFits) usage()
if (mode === 'ui' && only !== undefined && !uiTestsNamed(only).length) {
  console.error(noUiTest(only))
  process.exit(2)
}
if (json && (only !== undefined || extra.length)) usage()
if (shard !== undefined && !((mode.startsWith('stories') || mode === 'a11y' || mode === 'parity') && k >= 1 && k <= n)) usage()
if (noBuild && mode === 'storybook') usage()
if (full && mode !== 'changed') usage()

const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const list = out => out.split('\0').filter(Boolean)

const changedPaths = () => {
  const base = git('merge-base', 'origin/main', 'HEAD').trim()
  const fields = list(git('diff', '--name-status', '--no-renames', '-z', base))
  const statuses = fields.flatMap((field, i) => (i % 2 ? [] : [{ status: field, path: fields[i + 1] }]))
  const untracked = list(git('ls-files', '--others', '--exclude-standard', '-z'))
  const paths = [...new Set([...statuses.map(s => s.path), ...untracked])]
  const reshaped = [...new Set([...statuses.filter(s => s.status === 'A' || s.status === 'D').map(s => s.path), ...untracked])]
  return { base, paths, reshaped }
}

const LOCK_STAMP = 'node_modules/.legan-lockfile-sha256'
function ensureInstalled(dirs) {
  const lockHash = dir => createHash('sha256').update(readFileSync(join(root, dir, 'package-lock.json'))).digest('hex')
  const stamped = dir => existsSync(join(root, dir, LOCK_STAMP)) && readFileSync(join(root, dir, LOCK_STAMP), 'utf8').trim() === lockHash(dir)
  if (!install) {
    const missing = dirs.filter(dir => !existsSync(join(root, dir, 'node_modules')))
    if (!missing.length) return
    console.log(`Install first: node ci/run.mjs ${mode} --install, or ${missing.map(dir => `npm ci --prefix ${dir}`).join(' && ')}`)
    process.exit(1)
  }
  for (const dir of dirs) {
    if (stamped(dir)) {
      console.log(`have  ${dir.padEnd(9)}  installed from this lockfile already`)
      continue
    }
    const start = performance.now()
    const r = spawnSync('npm', ['ci', '--prefix', dir], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 2 ** 28 })
    const secs = ((performance.now() - start) / 1000).toFixed(1)
    if (r.status !== 0) {
      console.log(`fail  ${dir.padEnd(9)}  ${secs}s  npm ci --prefix ${dir}`)
      console.log(`${r.stdout ?? ''}${r.stderr ?? r.error?.message ?? ''}`.trimEnd().split('\n').slice(-20).map(l => '    ' + l).join('\n'))
      process.exit(1)
    }
    writeFileSync(join(root, dir, LOCK_STAMP), lockHash(dir) + '\n')
    console.log(`inst  ${dir.padEnd(9)}  ${secs}s  npm ci --prefix ${dir}`)
  }
}

function quick() {
  let base, paths
  try {
    ({ base, paths } = changedPaths())
  } catch (e) {
    console.log(`Could not read the diff (${(e.stderr?.trim() || e.message).split('\n')[0]}). Run node ci/run.mjs changed.`)
    process.exit(2)
  }
  const files = [...new Set([...list(git('ls-files', '-z')), ...list(git('ls-files', '--others', '--exclude-standard', '-z'))])].filter(f => existsSync(join(root, f)))
  const packs = Object.fromEntries(files.filter(f => /^server\/src\/(.+\/)?pack\.yml$/.test(f)).map(f => [f.slice(0, -'/pack.yml'.length), packDependencies(readFileSync(join(root, f), 'utf8'))]))
  const { steps, skipped } = quickPlan(paths, { files, packs })
  console.log(`${paths.length} changed path${paths.length === 1 ? '' : 's'} since ${base.slice(0, 7)}`)
  ensureInstalled([
    'app',
    ...(steps.some(step => step.name.startsWith('server')) ? ['server'] : []),
    ...(steps.some(step => step.name === 'runner tests') && existsSync(join(root, 'runner/package-lock.json')) ? ['runner'] : []),
  ])
  const env = { ...process.env, PATH: join(app, 'node_modules/.bin') + delimiter + process.env.PATH }
  let failed = false
  const total = performance.now()
  for (const { name, cwd, cmd } of steps) {
    const start = performance.now()
    const r = spawnSync(`${cmd} 2>&1`, { cwd: join(root, cwd), env, shell: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 2 ** 28 })
    const secs = ((performance.now() - start) / 1000).toFixed(1)
    const tag = name.padEnd(12)
    if (r.status === 0) {
      console.log(`pass  ${tag}  ${secs}s`)
      continue
    }
    failed = true
    console.log(`fail  ${tag}  ${secs}s  ${cmd.length > 120 ? cmd.slice(0, 117) + '...' : cmd}`)
    console.log(blockLines((r.stdout || r.error?.message || '').split('\n').map(l => l.trim())).map(l => '    ' + l).join('\n'))
  }
  for (const line of skipped) console.log(`skip  ${line}`)
  console.log(`${failed ? 'Failed' : 'Passed'} in ${((performance.now() - total) / 1000).toFixed(1)}s. quick is not the bar: before you push, run node ci/run.mjs changed.`)
  process.exit(failed ? 1 : 0)
}

if (mode === 'quick') {
  if (json || shard || noBuild || full) usage()
  quick()
}

let selection, header, picked
let ciTests = process.env.LEGAN_CI_TESTS ? JSON.parse(process.env.LEGAN_CI_TESTS) : { tests: 'all', why: [] }
if (mode === 'changed' || mode === 'preflight') {
  let paths = null
  ciTests = { tests: 'all', why: ['the diff could not be read'] }
  try {
    const diff = changedPaths()
    paths = diff.paths
    ciTests = selectTests(root, paths, diff.reshaped)
    selection = changes(paths)
    header = `${paths.length} changed path${paths.length === 1 ? '' : 's'} since ${diff.base.slice(0, 7)}`
  } catch (e) {
    const line = (e.stderr?.trim() || e.message).split('\n')[0]
    selection = changes(null)
    selection.reason += ` (${line})`
  }
  if (selection.stories === 'all') picked = { all: true, reason: selection.reason ?? storiesReason(paths) }
  if (selection.stories === 'affected') picked = selectStories(paths, root)
} else if (mode === 'all') {
  ciTests = { tests: 'all', why: [] }
  selection = { lanes: LANES, stories: 'all' }
  picked = { all: true, reason: 'every push to main and node ci/run.mjs all run every story' }
} else if (mode.startsWith('stories')) {
  selection = { lanes: ['stories'], stories: mode === 'stories:pages' ? 'pages' : 'all' }
} else if (mode === 'cli:unit') {
  selection = { lanes: ['cli-unit'], stories: null }
} else if (mode === 'cli:stories') {
  selection = { lanes: ['cli'], stories: null }
} else {
  selection = { lanes: mode === 'storybook' ? [] : [mode], stories: null }
}
const planned = mode === 'changed' || mode === 'preflight' || mode === 'all'
const shards = picked ? (picked.all ? MAX_SHARDS : plan(picked, root)) : { stories: 0, a11y: 0, parity: 0 }
if (picked && !picked.all) {
  selection = { ...selection, lanes: selection.lanes.filter(lane => !(lane in shards) || shards[lane] > 0) }
}
const { lanes, stories, reason } = selection

if (json) {
  if (planned && process.env.GITHUB_STEP_SUMMARY) {
    const told = picked ? `\n\n${describe(picked)}. Shards: ${Object.entries(shards).map(([lane, n]) => `${lane} ${n}`).join(', ')}.` : ''
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Lanes: ${lanes.join(', ') || 'none'}${told}\n`)
  }
  const matrix = n => Array.from({ length: Math.max(1, n) }, (_, i) => i + 1)
  console.log(JSON.stringify(planned
    ? { lanes, stories, shards: Object.fromEntries(Object.entries(shards).map(([lane, n]) => [lane, matrix(n)])), journeys: JOURNEYS, selection: picked ?? null, tests: ciTests }
    : { lanes, stories }))
  process.exit(0)
}

const preflight = mode === 'preflight' || (mode === 'changed' && !full && !process.env.CI)
let order
let ciOnly = []
if (preflight) {
  const runs = new Set([
    'comments',
    lanes.includes('static') && 'static',
    (lanes.includes('cli-unit') || lanes.includes('cli')) && 'cli-unit',
    lanes.includes('server') && 'server:static',
  ])
  order = ['comments', 'static', 'cli-unit', 'server:static'].filter(name => runs.has(name))
  ciOnly = [
    lanes.includes('ui') && 'ui',
    lanes.some(l => STORYBOOK.includes(l)) && 'storybook',
    lanes.includes('stories') && `stories:${stories}`,
    lanes.includes('a11y') && 'a11y',
    lanes.includes('parity') && 'parity',
    lanes.includes('cli') && 'cli:stories',
    lanes.includes('server') && 'server (full tests)',
    lanes.includes('site') && 'site',
    lanes.includes('image') && 'image',
    lanes.includes('journeys') && 'journeys',
    lanes.includes('install') && 'install',
    lanes.includes('windows') && 'windows',
  ].filter(Boolean)
} else if (mode === 'cli:stories') {
  order = ['cli:stories']
} else {
  const build = mode === 'storybook' || (!noBuild && lanes.some(l => STORYBOOK.includes(l)))
  const runs = new Set([...lanes, build && 'storybook', (mode === 'changed' || mode === 'all') && 'comments'])
  order = [
    'comments', 'static', 'ui', 'cli-unit', 'cli', 'server', 'site',
    'image', 'journeys', 'install', 'windows', 'storybook', 'stories', 'a11y', 'parity',
  ].filter(name => runs.has(name))
}

const sharded = `${only ? ` --only ${only}` : ''}${shard ? ` ${shard}` : ''}`
const label = lane => lane === 'stories' ? `stories:${stories}${sharded}` : STORYBOOK.includes(lane) || lane === 'journeys' || (lane === 'ui' && only) ? lane + sharded : lane
if (header) console.log(header)
if (reason) console.log(`Runs everything: ${reason}`)
if (picked && lanes.some(l => STORYBOOK.includes(l))) console.log(describe(picked))
if (mode === 'storybook') console.log('Builds Storybook into app/storybook-static.')
else console.log(lanes.length ? `Lanes: ${lanes.map(label).join(', ')}` : 'No lanes for this change.')
if (preflight && ciOnly.length) {
  console.log(`Preflight: ${order.join(', ')}`)
}
if (order.includes('static')) {
  if (ciTests.tests === 'all') console.log(`ci:tests: every ci and skill test${ciTests.why.length ? `, because ${ciTests.why.join('; ')}` : ''}`)
  else console.log(`ci:tests: ${ciTests.tests.length ? `${ciTests.tests.length} test file${ciTests.tests.length === 1 ? '' : 's'} the diff reaches` : 'none, no ci or skill test reaches the diff'}${ciTests.why.length ? `, because ${ciTests.why.join('; ')}` : ''}`)
}

const hasSite = existsSync(join(root, 'site/package.json'))
const hasRunner = existsSync(join(root, 'runner/package.json'))
const hasDocker = spawnSync('docker', ['version'], { stdio: 'ignore' }).status === 0
ensureInstalled([
  order.some(name => !OWN_PACKAGE[name] || name === 'site') && 'app',
  (order.includes('server') || order.includes('server:static') || order.includes('site') || order.includes('journeys')) && 'server',
  order.includes('server') && existsSync(join(root, 'runner/package-lock.json')) && 'runner',
  order.includes('site') && existsSync(join(root, 'site/package-lock.json')) && 'site',
  order.includes('image') && '.railway',
].filter(Boolean))
if (!preflight && noBuild && lanes.some(l => STORYBOOK.includes(l)) && !existsSync(join(app, 'storybook-static/index.json'))) {
  console.log('No Storybook build at app/storybook-static. Run node ci/run.mjs storybook first.')
  process.exit(1)
}

if (order.some(name => !LIGHT_LANES.has(name))) await heavySlot(`node ci/run.mjs ${mode}${full ? ' --full' : ''}`)

const inApp = (name, cmd) => ({ name, cmd, cwd: app })
const atRoot = (name, cmd) => ({ name, cmd, cwd: root })
const testsIn = (dir, step) => ({ ...step, tests: dir })
const STEPS = {
  comments: [atRoot('comments', 'node ci/comments.mjs'), atRoot('checks', 'node ci/checks.mjs')],
  static: [
    inApp('check:tokens', 'npm run -s check:tokens'),
    inApp('check:icons', 'npm run -s check:icons'),
    inApp('check:harness', 'npm run -s check:harness'),
    atRoot('ds:audit', 'node cli/legan-ds.js audit app/src/pages --quiet'),
    inApp('check:boundaries', 'npm run -s check:boundaries'),
    inApp('lint', 'npm run -s lint'),
    inApp('test:contracts', 'npm run -s test:contracts'),
    ...(ciTests.tests === 'all' || ciTests.tests.length ? [atRoot('ci:tests', `node --test ${ciTests.tests === 'all' ? TEST_GLOBS.join(' ') : ciTests.tests.join(' ')}`)] : []),
  ],
  ui: only
    ? [testsIn('.', atRoot('verify:drive', `node --test --test-name-pattern="$LEGAN_ONLY" ${UI_TEST_FILES}`))]
    : [inApp('check:ui', 'npm run -s check:ui'), testsIn('.', atRoot('verify:drive', `node --test ${UI_TEST_FILES}`))],
  'cli-unit': [testsIn('cli', atRoot('cli:unit', 'npm --prefix cli test'))],
  'cli:stories': [testsIn('cli', atRoot('cli:stories', 'npm --prefix cli run test:stories'))],
  cli: [
    testsIn('cli', atRoot('cli:unit', 'npm --prefix cli test')),
    testsIn('cli', atRoot('cli:stories', 'npm --prefix cli run test:stories')),
  ],
  'server:static': [
    atRoot('server:typecheck', 'npm --prefix server run -s typecheck'),
    atRoot('server:lint', 'npm --prefix server run -s lint'),
    atRoot('server:boundaries', 'npm --prefix server run -s check:boundaries'),
  ],
  server: serverTests.length ? [
    atRoot('server:typecheck', 'npm --prefix server run -s typecheck'),
    atRoot('server:lint', 'npm --prefix server run -s lint'),
    atRoot('server:boundaries', 'npm --prefix server run -s check:boundaries'),
    testsIn('server', atRoot('server:test', `npm --prefix server test -- ${serverTests.join(' ')}`)),
  ] : [
    testsIn('server', atRoot('server:check', 'npm --prefix server run -s check')),
    ...(hasRunner ? [atRoot('runner:test', 'npm --prefix runner test')] : []),
  ],
  site: [
    atRoot('runner:release-check', 'node runner/install/release-check.mjs'),
    atRoot('site:check', 'npm --prefix site run check'),
    atRoot('bundle:budget', 'node app/scripts/check-bundle.mjs site/dist/assets/app'),
    testsIn('.', atRoot('dev:stack', 'node --test ci/dev/*.test.mjs')),
  ],
  image: [
    atRoot('railway:typecheck', 'npm --prefix .railway run -s typecheck'),
    atRoot('image:check', 'node ci/image.mjs'),
  ],
  journeys: [atRoot('journeys', `node ci/journeys.mjs${only ? ' "$LEGAN_ONLY"' : ''}`)],
  install: [atRoot('install:check', 'node runner/install/check.mjs')],
  windows: [
    atRoot('runner:test', 'npm --prefix runner test'),
    atRoot('windows:check', 'node runner/install/check-windows.mjs'),
  ],
  storybook: [inApp('storybook:build', 'LEGAN_CHECK_FLOWS=1 storybook build -o storybook-static --quiet')],
  stories: [inApp('stories', `node scripts/check-stories.mjs storybook-static --narrow${only ? ' --only "$LEGAN_ONLY"' : stories === 'pages' ? ` --only '${PAGES_STORIES}'` : ''}${shard ? ` --shard ${shard}` : ''}`)],
  a11y: [inApp('check:a11y', `npm run -s check:a11y${shard || only ? ' --' : ''}${shard ? ` --shard ${shard}` : ''}${only ? ' --only "$LEGAN_ONLY"' : ''}`)],
  parity: [inApp('check:parity', `npm run -s check:parity${shard ? ` -- --shard ${shard}` : ''}`)],
}
const shakyFile = process.env.CI && process.env.GITHUB_WORKFLOW === 'ci' ? join(root, SHAKY_DIR, 'shaky.jsonl') : null
const env = {
  ...process.env,
  ...(shakyFile ? { LEGAN_SHAKY_FILE: shakyFile } : {}),
  PATH: join(app, 'node_modules/.bin') + delimiter + process.env.PATH,
  ...(picked && !picked.all ? { LEGAN_STORIES: JSON.stringify(picked) } : {}),
  ...(only ? { LEGAN_ONLY: only, ONLY: only } : {}),
}
const formatSecs = ms => `${(ms / 1000).toFixed(1)}s`
const tailLines = process.env.CI ? 200 : 40

function runOne({ name, cmd, cwd }, stepEnv = env) {
  const start = performance.now()
  return new Promise(resolveStep => {
    const child = spawn(`${cmd} 2>&1`, { cwd, env: stepEnv, shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks = []
    child.stdout.on('data', chunk => chunks.push(chunk))
    child.stderr.on('data', chunk => chunks.push(chunk))
    child.on('error', err => {
      resolveStep({ name, cmd, ok: false, ms: performance.now() - start, output: err.message })
    })
    child.on('close', (code, signal) => {
      const output = Buffer.concat(chunks).toString('utf8')
      resolveStep({
        name,
        cmd,
        ok: code === 0,
        ms: performance.now() - start,
        output: output || `exited with ${code ?? signal}`,
      })
    })
  })
}

async function runTests(lane, step) {
  if (!shakyFile || step.tests === undefined) return runOne(step)
  const state = join(tmpdir(), `legan-rerun-${process.pid}-${step.name.replace(/\W+/g, '-')}.json`)
  rmSync(state, { force: true })
  const stepEnv = { ...env, NODE_OPTIONS: `${env.NODE_OPTIONS ?? ''} --test-rerun-failures=${state}`.trim() }
  const first = await runOne(step, stepEnv)
  if (first.ok || !existsSync(state)) return first
  const second = await runOne(step, stepEnv)
  const ms = first.ms + second.ms
  if (!second.ok) return { ...first, ms, output: `${first.output.trimEnd()}\nRan the failed tests once more, and they failed again.\n` }
  const lines = first.output.split('\n').map(line => line.trim())
  for (const test of passedOnRetry(JSON.parse(readFileSync(state, 'utf8')))) {
    const at = lines.findIndex(line => line.startsWith(`✖ ${test.name} (`))
    const error = at === -1 ? 'the first run\'s log names it' : lines.slice(at + 1).find(Boolean)
    noteShaky({ lane, name: test.name, files: [join(step.tests, test.file)], error }, env)
  }
  return { ...second, ms }
}

async function runSteps(lane, steps) {
  if (PARALLEL_LANES.has(lane)) {
    return Promise.all(steps.map(step => runTests(lane, step)))
  }
  const results = []
  for (const step of steps) {
    const result = await runTests(lane, step)
    results.push(result)
    if (!result.ok) break
  }
  return results
}

const runLane = (name, steps) => {
  const start = performance.now()
  return runSteps(name, steps).then(results => ({ results, ms: performance.now() - start }))
}
const together = preflight ? Object.fromEntries(order.map(name => [name, runLane(name, STEPS[name])])) : {}

const tagWidth = Math.max(9, ...order.map(name => name.length))
const recorded = []
let failed = false
let built = true

for (const name of order) {
  const tag = name.padEnd(tagWidth)
  if (STORYBOOK.includes(name) && !built) {
    console.log(`fail  ${tag}  not run, the Storybook build failed`)
    failed = true
    continue
  }
  if (name === 'image' && !hasDocker) {
    console.log(`skip  ${tag}  docker is not on this machine, so only CI runs this lane`)
    continue
  }
  if (name === 'install' && process.platform === 'darwin' && !process.env.CI) {
    console.log(`skip  ${tag}  on a Mac it would load a LaunchAgent into your session, so only CI runs this lane here`)
    continue
  }
  if (name === 'windows' && process.platform !== 'win32') {
    console.log(`skip  ${tag}  only a Windows machine runs this lane, so CI runs it on windows-latest`)
    continue
  }
  if (name === 'site' && !hasSite) {
    console.log(`pass  ${tag}  nothing to check: site/package.json does not exist yet`)
    continue
  }
  const laneSteps = name === 'cli' && order.includes('cli-unit') ? STEPS['cli:stories'] : STEPS[name]
  const { results, ms } = await (together[name] ?? runLane(name, laneSteps))
  const elapsed = formatSecs(ms)
  for (const r of results) recorded.push({ lane: name, ...r })
  const failures = results.filter(r => !r.ok)
  const breakdown = results.length > 1
    ? `  (${[...results].sort((a, b) => b.ms - a.ms).map(r => `${r.name} ${formatSecs(r.ms)}`).join(', ')})`
    : ''
  if (!failures.length) {
    console.log(`pass  ${tag}  ${elapsed}${breakdown}`)
    if (STORYBOOK.includes(name)) for (const r of results) for (const line of r.output.split('\n').filter(l => / ran \d+ of \d+ entries\./.test(l))) console.log('      ' + line)
    continue
  }
  console.log(`fail  ${tag}  ${elapsed}  ${failures.map(f => f.cmd).join('; ')}`)
  for (const failure of failures) {
    if (failures.length > 1) console.log(`  step ${failure.name} (${formatSecs(failure.ms)}): ${failure.cmd}`)
    console.log(failure.output.trimEnd().split('\n').slice(-tailLines).map(l => '    ' + l).join('\n'))
  }
  failed = true
  if (name === 'storybook') built = false
}

const shaky = shakyFile ? readShaky(join(root, SHAKY_DIR)) : []
for (const record of shaky) {
  console.log(`shaky ${record.lane}: ${record.name} failed, then passed when run once more. The ci check decides if it is this PR's own.`)
  console.log(shakyAnnotation(`${record.lane} ${record.name} failed, then passed when run once more. First failure: ${record.error}`))
}
if (process.env.GITHUB_STEP_SUMMARY && shaky.length) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n### Shaky\n\nFailed, then passed when run once more:\n\n${shaky.map(record => `- ${record.lane} \`${record.name}\`: ${record.error}`).join('\n')}\n`)
}

if (process.env.GITHUB_STEP_SUMMARY && recorded.length) {
  const rows = [...recorded]
    .sort((a, b) => b.ms - a.ms)
    .map(r => `| \`${r.lane === r.name ? r.name : `${r.lane} / ${r.name}`}\` | ${r.ok ? 'pass' : 'fail'} | ${formatSecs(r.ms)} |`)
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `\n### Step timings\n\n| Step | Status | Duration |\n| --- | --- | --- |\n${rows.join('\n')}\n`,
  )
}

if (preflight && ciOnly.length) {
  console.log(`CI will run on push: ${ciOnly.join(', ')}. To run one on CI now, before a PR: node ci/dev.mjs remote <lane> (such as remote stories --only <story id pattern>). Pass --full only to diagnose locally a failure CI already showed.`)
}

const skipped = LANES.flatMap(l => {
  if (!lanes.includes(l)) return [l === 'stories' ? 'stories:all' : l]
  if (l === 'a11y' || l === 'parity') return shard ? [`${l} other shards`] : []
  if (l === 'journeys') return only ? ['other journeys'] : []
  if (l !== 'stories') return []
  if (stories === 'affected') return ['stories no changed file reaches']
  return stories === 'pages' ? ['stories:all'] : shard ? ['stories:all other shards'] : []
})
const lead = mode === 'changed' || mode === 'preflight' ? 'Skipped for this change' : 'Not run here'
if (skipped.length) {
  console.log(`${lead}: ${skipped.join(', ')}. Main runs every lane after merge.`)
} else if (!preflight || !ciOnly.length) {
  console.log('Every lane ran.')
}
if (mode === 'changed' && !failed) {
  const id = recordPass(root)
  console.log(`Passed as run ${id}. Land it without checking again: node ci/dev.mjs land --checked ${id}`)
}
process.exit(failed ? 1 : 0)
