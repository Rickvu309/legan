import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { LANES, PAGES_STORIES, SERVER_PARTS, changes, landedLanes, storiesReason } from './changes.mjs'
import { MAX_SHARDS, describe, plan, selectStories } from './stories.mjs'
import { recordPass } from './checked.mjs'
import { artifactsDir, reportLaneFailure } from './fail-artifacts.mjs'
import { blockLines } from './failing-lines.mjs'
import { packDependencies, quickParts, quickPlan, testCount } from './quick.mjs'
import { heavySlot } from '../app/scripts/heavy-slot.mjs'
import { DEV_TESTS, selectTests, testFiles } from './tests.mjs'
import { serverTestPath, storyPattern } from './remote/tasks.mjs'
import { FACTORY } from './factory-lane.mjs'
import { GROUPS as JOURNEY_GROUPS, groupsFor, runnable as journeyRuns } from './journeys-lane.mjs'
import { HALVED as STATIC_HALVES, filesOf as staticFiles, partsOf as staticParts, runnable as staticRuns } from './static-lane.mjs'
import { HALF as STACK_HALF, PARTS as SITE_PARTS, runnable as siteRuns } from './site-lane.mjs'
import { runnable as docsRuns } from './docs-lane.mjs'
import { UI_SLOW, UI_TEST_FILES, noUiTest, uiTestsNamed } from './remote/ui-tests.mjs'
import { noteShaky } from '../app/scripts/retry-once.mjs'
import { SHAKY_DIR, inCode, readShaky, rerunFailures, shakyAnnotation } from './shaky.mjs'

const root = resolve(import.meta.dirname, '..')
if (!process.env.CI_ARTIFACTS_DIR) {
  const dir = artifactsDir(process.env, root)
  if (dir) process.env.CI_ARTIFACTS_DIR = dir
}
const app = join(root, 'app')
const MODES = [
  'quick', 'changed', 'preflight', 'all', 'static', 'ui', 'ui:slow', 'ui:rest',
  'stories', 'stories:all', 'stories:pages', 'a11y', 'parity',
  'cli-unit', 'cli:unit', 'cli:stories', 'cli',
  'server', 'server:static', 'server:sandbox', 'runner', 'site', 'docs', 'image', 'journeys', 'factory', 'install', 'windows', 'storybook',
]
const OWN_PACKAGE = { server: 'server', runner: 'runner', 'server:static': 'server', 'server:sandbox': 'server', site: 'site', docs: 'docs-site', image: '.railway', install: 'runner', windows: 'runner' }
const PARALLEL_LANES = new Set(['comments', 'static', 'server:static'])
const LIGHT_LANES = new Set(['comments', 'static', 'cli-unit', 'server:static'])
const STORYBOOK = ['stories', 'a11y', 'parity']
const INSTALL_PARTS = ['service', 'programs', 'build', 'sources', 'rest', 'tests-builds', 'tests-rest']

function usage() {
  console.error(`Usage: node ci/run.mjs ${MODES.join('|')} [--part runner|rest] [--json] [--shard k/n] [--only <story id pattern>|<static part>|<journey or journey group>|<factory group>|<site part>|<docs part>|<ui test name pattern>|<install part>] [--no-build] [--full] [--install] [--fresh] [--since <commit>] | server [<server test file>...]`)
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
      since: { type: 'string' },
      part: { type: 'string' },
      fresh: { type: 'boolean' },
    },
    allowPositionals: true,
  })
} catch {
  usage()
}

const { values: { json, shard, only, 'no-build': noBuild, full, install, fresh, since }, positionals: [mode, ...extra] } = args
const { part } = args.values
if (part !== undefined && (mode !== 'quick' || !['runner', 'rest'].includes(part))) usage()
const [k, n] = shard?.match(/^(\d+)\/(\d+)$/)?.slice(1).map(Number) ?? []
if (!MODES.includes(mode)) usage()
const serverTests = extra.map(serverTestPath)
if (extra.length && (mode !== 'server' || serverTests.some(path => !path))) usage()
const onlyFits = mode === 'static' ? staticRuns(only) : mode === 'site' ? siteRuns(only) : mode === 'docs' ? docsRuns(only) : mode === 'journeys' ? journeyRuns(only) : mode === 'factory' ? Object.hasOwn(FACTORY, only ?? '') : mode === 'install' ? INSTALL_PARTS.includes(only) : ['stories', 'stories:all', 'a11y', 'parity', 'ui'].includes(mode) && storyPattern(only)
if (only !== undefined && !onlyFits) usage()
if (mode === 'ui' && only !== undefined && !uiTestsNamed(only).length) {
  console.error(noUiTest(only))
  process.exit(2)
}
if (json && (only !== undefined || extra.length)) usage()
if (shard !== undefined && !((mode.startsWith('stories') || mode === 'a11y' || mode === 'parity' || mode === 'windows' || mode === 'runner' || (mode === 'server' && !extra.length)) && k >= 1 && k <= n)) usage()
if (noBuild && mode === 'storybook') usage()
if (full && mode !== 'changed') usage()
if (since !== undefined && mode !== 'all') usage()

const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const list = out => out.split('\0').filter(Boolean)

const landedPaths = commit => {
  try {
    return list(git('diff', '--name-only', '--no-renames', '-z', '--end-of-options', commit, 'HEAD'))
  } catch {
    return null
  }
}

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
  const lockHash = dir => createHash('sha256').update(readFileSync(join(root, dir, 'bun.lock'))).digest('hex')
  const stamped = dir => existsSync(join(root, dir, LOCK_STAMP)) && readFileSync(join(root, dir, LOCK_STAMP), 'utf8').trim() === lockHash(dir)
  if (!install) {
    const missing = dirs.filter(dir => !existsSync(join(root, dir, 'node_modules')))
    if (!missing.length) return
    console.log(`Install first: node ci/run.mjs ${mode} --install, or ${missing.map(dir => `bun install --frozen-lockfile --cwd ${dir}`).join(' && ')}`)
    process.exit(1)
  }
  for (const dir of dirs) {
    if (stamped(dir)) {
      console.log(`have  ${dir.padEnd(9)}  installed from this lockfile already`)
      continue
    }
    const start = performance.now()
    const r = spawnSync('bun', ['install', '--frozen-lockfile', '--cwd', dir], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 2 ** 28 })
    const secs = ((performance.now() - start) / 1000).toFixed(1)
    if (r.status !== 0) {
      console.log(`fail  ${dir.padEnd(9)}  ${secs}s  bun install --frozen-lockfile --cwd ${dir}`)
      const output = `${r.stdout ?? ''}${r.stderr ?? r.error?.message ?? ''}`
      console.log(output.trimEnd().split('\n').slice(-20).map(l => '    ' + l).join('\n'))
      reportLaneFailure('install', [{ name: dir, cmd: `bun install --frozen-lockfile --cwd ${dir}`, output }])
      process.exit(1)
    }
    writeFileSync(join(root, dir, LOCK_STAMP), lockHash(dir) + '\n')
    console.log(`inst  ${dir.padEnd(9)}  ${secs}s  bun install --frozen-lockfile --cwd ${dir}`)
  }
}

function runQuickStep({ name, cwd, cmd }, env) {
  const start = performance.now()
  return new Promise(resolveStep => {
    const child = spawn(`${cmd} 2>&1`, { cwd: join(root, cwd), env, shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks = []
    child.stdout?.on('data', chunk => chunks.push(chunk))
    child.stderr?.on('data', chunk => chunks.push(chunk))
    child.on('error', err => {
      resolveStep({ name, cmd, status: 1, ms: performance.now() - start, stdout: err.message })
    })
    child.on('close', (code, signal) => {
      const stdout = Buffer.concat(chunks).toString('utf8')
      resolveStep({ name, cmd, status: code ?? (signal ? 1 : 0), ms: performance.now() - start, stdout })
    })
  })
}

async function quick() {
  let empty = false
  if (part) process.once('exit', code => {
    const result = code ? 'failed' : empty ? 'had nothing to run' : 'passed'
    console.log(`${part} ${result}. Still owed: ${part === 'rest' ? 'runner' : 'rest'}.`)
  })
  let base, paths
  try {
    ({ base, paths } = changedPaths())
  } catch (e) {
    console.log(`Could not read the diff (${(e.stderr?.trim() || e.message).split('\n')[0]}). Run node ci/run.mjs changed.`)
    process.exit(2)
  }
  const files = [...new Set([...list(git('ls-files', '-z')), ...list(git('ls-files', '--others', '--exclude-standard', '-z'))])].filter(f => existsSync(join(root, f)))
  const packs = Object.fromEntries(files.filter(f => /^server\/src\/(.+\/)?pack\.yml$/.test(f)).map(f => [f.slice(0, -'/pack.yml'.length), packDependencies(readFileSync(join(root, f), 'utf8'))]))
  let { steps, skipped } = quickPlan(paths, { files, packs, fresh })
  if (part) {
    try {
      const selected = quickParts(steps)[part]
      console.log(`${part}: ${testCount(selected)} of ${testCount(steps)} test files`)
      steps = selected
    } catch (error) {
      console.error(error.message)
      process.exit(1)
    }
    empty = !steps.length
    if (empty) process.exit(0)
  }
  console.log(`${paths.length} changed path${paths.length === 1 ? '' : 's'} since ${base.slice(0, 7)}`)
  ensureInstalled([
    'app',
    ...(steps.some(step => step.name.startsWith('server')) ? ['server'] : []),
    ...(steps.some(step => step.name === 'runner tests') && existsSync(join(root, 'runner/bun.lock')) ? ['runner'] : []),
  ])
  const env = { ...process.env, LEGAN_REUSE_PERSONA: fresh ? '0' : '1', LEGAN_REUSE_SCANS: fresh ? '0' : '1', PATH: join(app, 'node_modules/.bin') + delimiter + process.env.PATH }
  const total = performance.now()
  const concurrency = Math.max(1, Math.min(steps.length, availableParallelism()))
  const results = Array.from({ length: steps.length })
  let next = 0
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < steps.length) {
      const i = next++
      results[i] = await runQuickStep(steps[i], env)
    }
  }))
  let failed = false
  for (const r of results) {
    const secs = (r.ms / 1000).toFixed(1)
    const tag = r.name.padEnd(12)
    if (r.status === 0) {
      console.log(`pass  ${tag}  ${secs}s`)
      continue
    }
    failed = true
    console.log(`fail  ${tag}  ${secs}s  ${r.cmd.length > 120 ? r.cmd.slice(0, 117) + '...' : r.cmd}`)
    if (part) {
      const files = new Set(Array.from((r.stdout || '').matchAll(/^\s*test at (.+):\d+:\d+\s*$/gm), m => m[1]))
      console.log('Failed files: ' + ([...files].join(', ') || 'no file was named'))
    }
    console.log(blockLines((r.stdout || '').split('\n').map(l => l.trim())).map(l => '    ' + l).join('\n'))
  }
  for (const line of skipped) console.log(`skip  ${line}`)
  if (!part) console.log(`${failed ? 'Failed' : 'Passed'} in ${((performance.now() - total) / 1000).toFixed(1)}s. CI runs the lanes this change selects.`)
  process.exit(failed ? 1 : 0)
}

if (mode === 'quick') {
  if (json || shard || noBuild || full) usage()
  await quick()
}

const preflight = mode === 'preflight' || (mode === 'changed' && !full && !process.env.CI)
let selection, header, picked, baseText, paths = null
let ciTests = process.env.LEGAN_CI_TESTS ? JSON.parse(process.env.LEGAN_CI_TESTS) : { tests: 'all', why: [] }
if (mode === 'changed' || mode === 'preflight') {
  paths = null
  ciTests = { tests: 'all', why: ['the diff could not be read'] }
  try {
    const diff = changedPaths()
    paths = diff.paths
    baseText = path => {
      try {
        return git('ls-tree', '--name-only', diff.base, '--', path).trim() ? git('show', `${diff.base}:${path}`) : null
      } catch {
        return undefined
      }
    }
    ciTests = selectTests(root, paths, diff.reshaped)
    selection = changes(paths)
    header = `${paths.length} changed path${paths.length === 1 ? '' : 's'} since ${diff.base.slice(0, 7)}`
  } catch (e) {
    const line = (e.stderr?.trim() || e.message).split('\n')[0]
    selection = changes(null)
    selection.reason += ` (${line})`
  }
  if (!preflight || json) {
    if (selection.stories === 'all') picked = { all: true, reason: selection.reason ?? storiesReason(paths) }
    if (selection.stories === 'affected') picked = selectStories(paths, root, undefined, baseText)
  }
} else if (mode === 'all') {
  ciTests = { tests: 'all', why: [] }
  selection = { lanes: since === undefined ? LANES : landedLanes(landedPaths(since)), stories: 'all' }
  picked = { all: true, reason: 'every push to main and node ci/run.mjs all run every story' }
} else if (mode.startsWith('stories')) {
  selection = { lanes: ['stories'], stories: mode === 'stories:pages' ? 'pages' : 'all' }
} else if (mode === 'ui:slow' || mode === 'ui:rest') {
  selection = { lanes: ['ui'], stories: null }
} else if (mode === 'cli:unit') {
  selection = { lanes: ['cli-unit'], stories: null }
} else if (mode === 'cli:stories') {
  selection = { lanes: ['cli'], stories: null }
} else if (mode === 'server:static' || mode === 'server:sandbox') {
  selection = { lanes: ['server'], stories: null }
} else {
  selection = { lanes: mode === 'storybook' ? [] : [mode], stories: null }
}
const planned = mode === 'changed' || mode === 'preflight' || mode === 'all'
const shards = picked ? (picked.all ? MAX_SHARDS : plan(picked, root)) : { stories: 0, parity: 0 }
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
    ? { lanes, stories, shards: Object.fromEntries(Object.entries(shards).map(([lane, n]) => [lane, matrix(n)])), static: staticParts(ciTests.tests === 'all' ? testFiles(root) : ciTests.tests), journeys: mode === 'all' ? Object.keys(JOURNEY_GROUPS) : groupsFor(paths, path => changes([path]).lanes.includes('journeys')), factory: Object.keys(FACTORY), site: SITE_PARTS, server: ['static', 'sandbox', ...matrix(SERVER_PARTS).map(k => `${k}/${SERVER_PARTS}`)], selection: picked ?? null, tests: ciTests }
    : { lanes, stories }))
  process.exit(0)
}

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
    lanes.includes('parity') && 'parity',
    lanes.includes('cli') && 'cli:stories',
    lanes.includes('server') && 'server (full tests)',
    lanes.includes('runner') && 'runner',
    lanes.includes('site') && 'site',
    lanes.includes('docs') && 'docs',
    lanes.includes('image') && 'image',
    lanes.includes('journeys') && 'journeys',
    lanes.includes('factory') && 'factory',
    lanes.includes('install') && 'install',
    lanes.includes('windows') && 'windows',
  ].filter(Boolean)
} else if (mode === 'cli:stories' || mode === 'server:static' || mode === 'server:sandbox') {
  order = [mode]
} else {
  const build = mode === 'storybook' || (!noBuild && lanes.some(l => STORYBOOK.includes(l)))
  const runs = new Set([...lanes, build && 'storybook', (mode === 'changed' || mode === 'all') && 'comments'])
  order = [
    'comments', 'static', 'ui', 'cli-unit', 'cli', 'server', 'runner', 'site', 'docs',
    'image', 'journeys', 'factory', 'install', 'windows', 'storybook', 'stories', 'a11y', 'parity',
  ].filter(name => runs.has(name))
}

const sharded = `${only ? ` --only ${only}` : ''}${shard ? ` ${shard}` : ''}`
const label = lane => lane === 'stories' ? `stories:${stories}${sharded}` : [...STORYBOOK, 'static', 'site', 'journeys', 'factory', 'server', 'install'].includes(lane) || (lane === 'ui' && only) ? lane + sharded : lane
if (header) console.log(header)
if (reason) console.log(`Runs everything: ${reason}`)
if (picked && lanes.some(l => STORYBOOK.includes(l))) console.log(describe(picked))
if (mode === 'storybook') console.log('Builds Storybook into app/storybook-static.')
else console.log(lanes.length ? `Lanes: ${lanes.map(label).join(', ')}` : 'No lanes for this change.')
if (preflight && ciOnly.length) {
  console.log(`Preflight: ${order.join(', ')}`)
}
if (order.includes('static') && only !== 'checks') {
  if (ciTests.tests === 'all') console.log(`ci:tests: every ci and skill test${ciTests.why.length ? `, because ${ciTests.why.join('; ')}` : ''}`)
  else console.log(`ci:tests: ${ciTests.tests.length ? `${ciTests.tests.length} test file${ciTests.tests.length === 1 ? '' : 's'} the diff reaches` : 'none, no ci or skill test reaches the diff'}${ciTests.why.length ? `, because ${ciTests.why.join('; ')}` : ''}`)
}

const hasSite = existsSync(join(root, 'site/package.json'))
const hasDocs = existsSync(join(root, 'docs-site/package.json'))
const hasDocker = order.includes('image') && spawnSync('docker', ['version'], { stdio: 'ignore' }).status === 0
const nodeOnly = (mode === 'static' && (only === 'dev-tests' || only === 'move-tests')) || (mode === 'parity' && noBuild)
ensureInstalled([
  !nodeOnly && order.some(name => !OWN_PACKAGE[name] || name === 'site' || name === 'docs') && 'app',
  (order.includes('server') || order.includes('server:static') || order.includes('server:sandbox') || order.includes('site') || order.includes('journeys') || order.includes('factory')) && 'server',
  order.includes('runner') && existsSync(join(root, 'runner/bun.lock')) && 'runner',
  order.includes('site') && existsSync(join(root, 'site/bun.lock')) && 'site',
  order.includes('docs') && existsSync(join(root, 'docs-site/bun.lock')) && 'docs-site',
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
const cached = (id, step) => ({ ...step, nx: id })
const atOnce = (...chains) => ({ chains })
const REGISTRY = join(root, 'ci/nx/projects.json')
const tagged = tag => existsSync(REGISTRY) ? JSON.parse(readFileSync(REGISTRY, 'utf8')).projects.filter(p => (p.tags ?? []).includes(tag)) : []
const taggedSteps = tag => tagged(tag).flatMap(p => Object.entries(p.targets ?? {})
  .filter(([, spec]) => spec.cache === true)
  .map(([target, spec]) => cached(`${p.name}:${target}`, atRoot(`${p.name}:${target}`, spec.command))))
const serverStatic = [
  cached('server:typecheck', atRoot('server:typecheck', 'bun run --cwd server --silent typecheck')),
  cached('server:lint', atRoot('server:lint', 'bun run --cwd server --silent lint')),
  cached('ci:boundaries', atRoot('server:boundaries', 'bun run --cwd server --silent check:boundaries')),
]
const SITE = {
  pages: [
    atRoot('site:build', 'bun run --cwd site build:preview'),
    atRoot('site:build:lab', 'bun run --cwd site build:lab'),
    atOnce(
      [atRoot('site:test', 'bun run --cwd site test'), atRoot('bundle:budget', 'node app/scripts/check-bundle.mjs site/dist/assets/app')],
      [atRoot('site:browser:public', 'bun run --cwd site check:browser public')],
      [atRoot('site:browser:app', 'bun run --cwd site check:browser app')],
    ),
  ],
  stack: [
    atRoot('runner:release-check', 'node runner/install/release-check.mjs'),
    atOnce(
      [testsIn('.', atRoot('dev:stack:named', `node --test --test-name-pattern='${STACK_HALF}' ${DEV_TESTS}`))],
      [testsIn('.', atRoot('dev:stack:rest', `node --test --test-skip-pattern='${STACK_HALF}' ${DEV_TESTS}`))],
      [testsIn('site', atRoot('site:server', 'bun run --cwd site test:server'))],
    ),
  ],
}
const ciFiles = ciTests.tests === 'all' ? testFiles(root) : ciTests.tests
const ciSteps = part => {
  const files = staticFiles(part, ciFiles).join(' ')
  if (!files) return []
  const half = STATIC_HALVES[part]?.half
  if (!half) return [atRoot('ci:tests', `node --test ${files}`)]
  return [
    atRoot(`ci:${part}:named`, `node --test --test-name-pattern='${half}' ${files}`),
    atRoot(`ci:${part}:rest`, `node --test --test-skip-pattern='${half}' ${files}`),
  ]
}
const STATIC = {
  checks: [
    cached('app:tokens', inApp('check:tokens', 'bun run --silent check:tokens')),
    cached('app:icons', inApp('check:icons', 'bun run --silent check:icons')),
    cached('app:harness', inApp('check:harness', 'bun run --silent check:harness')),
    cached('app:ds-audit', atRoot('ds:audit', 'node cli/legan-ds.js audit app/src/pages --quiet')),
    cached('ci:boundaries', inApp('check:boundaries', 'bun run --silent check:boundaries')),
    cached('app:lint', inApp('lint', 'bun run --silent lint')),
    cached('app:typecheck', inApp('typecheck', 'bun run --silent typecheck')),
    cached('app:test-contracts', inApp('test:contracts', 'bun run --silent test:contracts')),
    ...taggedSteps('lane:static'),
  ],
  tests: ciSteps('tests'),
  'dev-tests': ciSteps('dev-tests'),
  'move-tests': ciSteps('move-tests'),
}
const STEPS = {
  comments: [atRoot('comments', 'node ci/comments.mjs'), atRoot('checks', 'node ci/checks.mjs')],
  static: only ? STATIC[only] : Object.values(STATIC).flat(),
  ui: only
    ? [testsIn('.', atRoot('verify:drive', `node --test --test-name-pattern="$LEGAN_ONLY" ${UI_TEST_FILES}`))]
    : mode === 'ui:slow'
      ? [testsIn('.', atRoot('verify:drive:slow', `node --test --test-name-pattern='${UI_SLOW}' ${UI_TEST_FILES}`))]
      : mode === 'ui:rest'
        ? [inApp('check:ui', 'bun run --silent check:ui'), testsIn('.', atRoot('verify:drive:rest', `node --test --test-skip-pattern='${UI_SLOW}' ${UI_TEST_FILES}`))]
        : [inApp('check:ui', 'bun run --silent check:ui'), testsIn('.', atRoot('verify:drive', `node --test ${UI_TEST_FILES}`))],
  'cli-unit': [cached('cli:test', testsIn('cli', atRoot('cli:unit', 'bun run --cwd cli test')))],
  'cli:stories': [testsIn('cli', atRoot('cli:stories', 'bun run --cwd cli test:stories'))],
  cli: [
    cached('cli:test', testsIn('cli', atRoot('cli:unit', 'bun run --cwd cli test'))),
    testsIn('cli', atRoot('cli:stories', 'bun run --cwd cli test:stories')),
  ],
  'server:static': serverStatic,
  'server:sandbox': [atRoot('server:sandbox', 'node ci/sandbox-tests.mjs')],
  server: serverTests.length ? [
    ...serverStatic,
    testsIn('server', atRoot('server:test', `bun run --cwd server test -- ${serverTests.join(' ')}`)),
  ] : shard ? [
    testsIn('server', atRoot('server:test', `bun run --cwd server test --shard ${shard}`)),
  ] : [
    ...serverStatic,
    testsIn('server', atRoot('server:test', 'bun run --cwd server test')),
  ],
  runner: [shard ? atRoot('runner:test', `node ci/runner-tests.mjs ${shard}`) : cached('runner:test', atRoot('runner:test', 'bun run --cwd runner test'))],
  site: only ? SITE[only] : [atOnce(...Object.values(SITE))],
  docs: only === 'build'
    ? [atRoot('docs:build', 'bun run --cwd docs-site build'), atRoot('docs:test', 'bun run --cwd docs-site test')]
    : only
      ? [atRoot('docs:build', 'bun run --cwd docs-site build'), atRoot(`docs:browser:${only}`, `bun run --cwd docs-site check:browser ${only}`)]
      : [atRoot('docs:check', 'bun run --cwd docs-site check')],
  image: [
    cached('railway:typecheck', atRoot('railway:typecheck', 'bun run --cwd .railway --silent typecheck')),
    atRoot('image:check', 'node ci/image.mjs'),
  ],
  journeys: [atRoot('journeys', `node ci/journeys.mjs${only ? ' "$LEGAN_ONLY"' : ''}`)],
  factory: [atRoot('factory', `node ci/factory.mjs${only ? ' "$LEGAN_ONLY"' : ''}`)],
  install: [
    ...(!only?.startsWith('tests') ? [atRoot('install:check', `node runner/install/check.mjs${only ? ` --part ${only}` : ''}`)] : []),
    ...(only?.startsWith('tests') || (!only && process.platform === 'darwin') ? [atRoot('runner:test:builds', `node --test --test-concurrency=3 ${['builds', 'code', 'copy', 'deliver', 'hub-job', 'hub-run', 'keeper', 'open-input', 'proxy', 'real-files', 'real-gh', 'run-machine', 'transfers', 'wiring'].filter(name => !only || (only === 'tests-builds') === (name === 'builds')).map(name => `runner/test/${name}.test.mjs`).join(' ')}`)] : []),
  ],
  windows: [
    atRoot('runner:test', shard ? `node ci/runner-tests.mjs ${shard}` : 'bun run --cwd runner test'),
    ...(k === n ? [atRoot('windows:check', 'node runner/install/check-windows.mjs')] : []),
  ],
  storybook: [inApp('storybook:build', 'LEGAN_CHECK_FLOWS=1 storybook build -o storybook-static --quiet')],
  stories: [inApp('stories', `node scripts/check-stories.mjs storybook-static --narrow --with-a11y${only ? ' --only "$LEGAN_ONLY"' : stories === 'pages' ? ` --only '${PAGES_STORIES}'` : ''}${shard ? ` --shard ${shard}` : ''}`)],
  a11y: [inApp('check:a11y', `bun run --silent check:a11y${shard || only ? ' --' : ''}${shard ? ` --shard ${shard}` : ''}${only ? ' --only "$LEGAN_ONLY"' : ''}`)],
  parity: [inApp('check:parity', `node scripts/check-linear-parity.mjs storybook-static${shard ? ` --shard ${shard}` : ''}`)],
}
const shakyFile = process.env.CI && process.env.GITHUB_WORKFLOW === 'ci' ? join(root, SHAKY_DIR, 'shaky.jsonl') : null
const REMOTE_CACHE = /^NX_SELF_HOSTED_REMOTE_CACHE_/
const remoteCache = Object.fromEntries(Object.entries(process.env).filter(([name]) => REMOTE_CACHE.test(name)))
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !REMOTE_CACHE.test(name))),
  LEGAN_REUSE_SCANS: preflight && !fresh ? '1' : '0',
  LEGAN_REUSE_PERSONA: preflight && !fresh ? '1' : '0',
  ...(shakyFile ? { LEGAN_SHAKY_FILE: shakyFile } : {}),
  PATH: join(app, 'node_modules/.bin') + delimiter + process.env.PATH,
  ...(picked && !picked.all ? { LEGAN_STORIES: JSON.stringify(picked) } : {}),
  ...(only && !['static', 'site'].includes(mode) ? { LEGAN_ONLY: only, ONLY: only } : {}),
}
const formatSecs = ms => `${(ms / 1000).toFixed(1)}s`
const tailLines = process.env.CI ? 200 : 40

const running = new Set()
const keep = name => {
  const step = { name, chunks: [] }
  running.add(step)
  return step
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    const kept = [...running].map(({ name, chunks }) => {
      const output = Buffer.concat(chunks).toString('utf8').trimEnd()
      return `stop  ${name}  still ran when ${signal} came. ${output ? `What it had printed:\n${output.split('\n').map(l => '    ' + l).join('\n')}` : 'It had printed nothing.'}\n`
    })
    process.stdout.write(kept.join(''), () => process.kill(process.pid, signal))
  })
}

function runOne({ name, cmd, cwd }, stepEnv = env) {
  const start = performance.now()
  return new Promise(resolveStep => {
    const child = spawn(`${cmd} 2>&1`, { cwd, env: stepEnv, shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const step = keep(name)
    const { chunks } = step
    child.stdout.on('data', chunk => chunks.push(chunk))
    child.stderr.on('data', chunk => chunks.push(chunk))
    child.on('error', err => {
      running.delete(step)
      resolveStep({ name, cmd, cwd, ok: false, ms: performance.now() - start, output: err.message })
    })
    child.on('close', (code, signal) => {
      running.delete(step)
      const output = Buffer.concat(chunks).toString('utf8')
      resolveStep({
        name,
        cmd,
        cwd,
        ok: code === 0,
        ms: performance.now() - start,
        output: output || `exited with ${code ?? signal}`,
      })
    })
  })
}

const viaNx = existsSync(join(root, 'nx.json'))
const nxClaims = new Map()
let nx
const retried = step => Boolean(shakyFile) && step.tests !== undefined

async function runTests(lane, step) {
  const viaCache = viaNx && Boolean(step.nx)
  if (!retried(step)) return [await runOne(step)]
  if (viaCache && ['pending', 'passed'].includes(nxClaims.get(step.nx))) return []
  const attempt = viaCache
    ? async (stepEnv, { retry }) => (await runCached([step], { stepEnv, live: retry || Boolean(fresh) }))[0]
    : stepEnv => runOne(step, stepEnv)
  return [await rerunFailures({ lane, step, env, attempt, note: noteShaky })]
}

async function runCached(steps, { stepEnv = env, live = Boolean(fresh) } = {}) {
  const claimed = steps.filter(step => !['pending', 'passed'].includes(nxClaims.get(step.nx)))
  if (!claimed.length) return []
  for (const step of claimed) nxClaims.set(step.nx, 'pending')
  const start = performance.now()
  let tasks = []
  let error = null
  const kept = keep(claimed.map(step => step.name).join(', '))
  try {
    nx ??= await import('./nx.mjs')
    const batches = nx.planBatches(nx.readRegistry(root), claimed.map(step => step.nx))
    const done = await Promise.all(batches.map(batch => nx.runNxBatch(root, batch, { fresh: live, env: { ...stepEnv, ...remoteCache }, onOutput: chunk => kept.chunks.push(chunk) })))
    tasks = done.flat()
  } catch (e) {
    error = e
  } finally {
    running.delete(kept)
  }
  const ms = performance.now() - start
  return claimed.map(step => {
    const task = tasks.find(t => t.id === step.nx)
    nxClaims.set(step.nx, task?.ok ? 'passed' : 'failed')
    if (!task) return { name: step.name, cmd: step.cmd, cwd: step.cwd, ok: false, ms, output: `Nx could not run ${step.nx}: ${error?.message ?? 'no result'}` }
    return { name: step.name, cmd: step.cmd, cwd: step.cwd, ok: task.ok, cache: task.cacheHit, ms: task.ms, output: task.output || `exited with ${task.code}` }
  })
}

async function runSteps(lane, steps) {
  const batched = viaNx ? steps.filter(step => step.nx && !retried(step)) : []
  if (PARALLEL_LANES.has(lane)) {
    return (await Promise.all([runCached(batched), ...steps.filter(step => !batched.includes(step)).map(step => runTests(lane, step))])).flat()
  }
  const results = []
  for (let i = 0; i < steps.length;) {
    const group = []
    while (i < steps.length && batched.includes(steps[i])) group.push(steps[i++])
    const step = group.length ? null : steps[i++]
    const done = group.length ? await runCached(group) : step.chains ? (await Promise.all(step.chains.map(chain => runSteps(lane, chain)))).flat() : await runTests(lane, step)
    results.push(...done)
    if (done.some(result => !result.ok)) break
  }
  return results
}

const runLane = (name, steps) => {
  const start = performance.now()
  return runSteps(name, steps).then(results => ({ results, ms: performance.now() - start }))
}
const together = preflight ? Object.fromEntries(order.map(name => [name, runLane(name, STEPS[name])])) : {}

async function skipsOf(lane, results) {
  if (!['runner', 'server'].includes(lane)) return { told: [], nowhere: [] }
  const { sandboxSkips } = await import('../runner/install/sandbox-tests.mjs')
  return sandboxSkips(results.map(r => `${r.earlier ?? ''}\n${r.output}`).join('\n'))
}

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
  if (name === 'docs' && !hasDocs) {
    console.log(`pass  ${tag}  nothing to check: docs-site/package.json does not exist yet`)
    continue
  }
  const laneSteps = name === 'cli' && order.includes('cli-unit') ? STEPS['cli:stories'] : STEPS[name]
  const { results, ms } = await (together[name] ?? runLane(name, laneSteps))
  const skips = await skipsOf(name, results)
  if (skips.nowhere.length) results.push({ name: `${name}:sandbox`, cmd: 'the list in runner/install/sandbox-tests.mjs', cwd: root, ok: false, ms: 0, output: skips.nowhere.join('\n') })
  const elapsed = formatSecs(ms)
  for (const r of results) recorded.push({ lane: name, ...r })
  const failures = results.filter(r => !r.ok)
  const breakdown = results.length > 1
    ? `  (${[...results].sort((a, b) => b.ms - a.ms).map(r => `${r.name} ${formatSecs(r.ms)}${r.cache ? ' cache' : ''}`).join(', ')})`
    : ''
  if (!failures.length) {
    console.log(`pass  ${tag}  ${elapsed}${breakdown}`)
    if (name === 'install') for (const r of results) for (const line of r.output.split('\n').filter(l => /^(Tested with |pass {2}|The (build|escape) check passed\.$)/.test(l))) console.log('      ' + line)
    if (name === 'server' && process.env.CI) for (const r of results) for (const line of r.output.split('\n').filter(l => /^ran [\d.]+s src\//.test(l))) console.log('      ' + line)
    if (name === 'cli' || name === 'cli:stories') for (const r of results) for (const line of r.output.split('\n').filter(l => /^cli-check /.test(l))) console.log('      ' + line)
    if (name === 'factory') for (const r of results) for (const line of r.output.split('\n').filter(l => /^stack |^ok  |^factory /.test(l))) console.log('      ' + line)
    if (name === 'windows' || name === 'runner') for (const r of results) for (const line of r.output.split('\n').filter(l => /^Part \d+\/\d+ runs |^ℹ (tests|skipped) /.test(l))) console.log('      ' + line)
    if (name === 'server:sandbox') for (const r of results) for (const line of r.output.split('\n').filter(l => l.startsWith('Tested with '))) console.log('      ' + line)
    for (const line of skips.told) console.log('      ' + line)
    if (STORYBOOK.includes(name)) for (const r of results) for (const line of r.output.split('\n').filter(l => / ran \d+ of \d+ entries\.| to the stories lane, /.test(l))) console.log('      ' + line)
    continue
  }
  console.log(`fail  ${tag}  ${elapsed}  ${failures.map(f => f.cmd).join('; ')}`)
  for (const failure of failures) {
    if (failures.length > 1) console.log(`  step ${failure.name} (${formatSecs(failure.ms)}): ${failure.cmd}`)
    const cause = blockLines((failure.output || '').split('\n'))
    if (cause.length) console.log(cause.map(l => '    ' + l).join('\n'))
    console.log(failure.output.trimEnd().split('\n').slice(-tailLines).map(l => '    ' + l).join('\n'))
    if (process.env.GITHUB_ACTIONS === 'true' && existsSync(join(import.meta.dirname, 'annotations.mjs'))) {
      const { cwdOfStep, emitAnnotations, parseStepFaults } = await import('./annotations.mjs')
      emitAnnotations(parseStepFaults(failure.output, { cwd: cwdOfStep(failure, root), root, title: failure.name }))
    }
  }
  reportLaneFailure(name, failures)
  failed = true
  if (name === 'storybook') built = false
}

const shaky = shakyFile ? readShaky(join(root, SHAKY_DIR)) : []
for (const record of shaky) {
  console.log(`shaky ${record.lane}: ${record.name} failed, then passed when run once more. The ci check decides if it is this PR's own.`)
  console.log(shakyAnnotation(`${record.lane} ${record.name} failed, then passed when run once more. First failure: ${record.error}`))
}
if (process.env.GITHUB_STEP_SUMMARY && shaky.length) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n### Shaky\n\nFailed, then passed when run once more:\n\n${shaky.map(record => `- ${record.lane} ${inCode(record.name)}: ${inCode(record.error)}`).join('\n')}\n`)
}

if (process.env.GITHUB_STEP_SUMMARY && recorded.length) {
  const rows = [...recorded]
    .sort((a, b) => b.ms - a.ms)
    .map(r => `| \`${r.lane === r.name ? r.name : `${r.lane} / ${r.name}`}\` | ${r.ok ? 'pass' : 'fail'}${r.cache ? ', cache hit' : ''} | ${formatSecs(r.ms)} |`)
  const hits = recorded.filter(r => r.cache).length
  const viaCache = recorded.filter(r => 'cache' in r).length
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `\n### Step timings\n\n| Step | Status | Duration |\n| --- | --- | --- |\n${rows.join('\n')}\n${viaCache ? `\nNx cache: ${hits} of ${viaCache} cached step${viaCache === 1 ? '' : 's'} replayed${fresh ? ', --fresh ran every one live' : ''}.\n` : ''}`,
  )
}

if (preflight && ciOnly.length) {
  console.log(`CI will run on push: ${ciOnly.join(', ')}. To run one on CI now, before a PR: node ci/dev.mjs remote <lane> (such as remote stories --only <story id pattern>). Pass --full only to diagnose locally a failure CI already showed.`)
}

const skipped = LANES.flatMap(l => {
  if (!lanes.includes(l)) return [l === 'stories' ? 'stories:all' : l]
  if (l === 'server') return mode === 'server:static' || mode === 'server:sandbox' ? ['server tests'] : shard ? ['server:static', 'server other shards'] : []
  if (l === 'parity') return shard ? [`${l} other shards`] : []
  if (l === 'static') return only ? ['other static parts'] : []
  if (l === 'ui') return mode === 'ui' ? [] : ['the other ui part']
  if (l === 'site') return only ? ['other site parts'] : []
  if (l === 'journeys') return only ? ['other journeys'] : []
  if (l === 'factory') return only ? ['other factory groups'] : []
  if (l !== 'stories') return []
  if (stories === 'affected') return ['stories no changed file reaches']
  return stories === 'pages' ? ['stories:all'] : shard ? ['stories:all other shards'] : []
})
const lead = mode === 'changed' || mode === 'preflight' ? 'Skipped for this change' : 'Not run here'
if (skipped.length) {
  console.log(`${lead}: ${skipped.join(', ')}. Main runs every lane after merge, but install and windows only when what they check changed.`)
} else if (!preflight || !ciOnly.length) {
  console.log('Every lane ran.')
}
if (mode === 'changed' && !failed) {
  const id = recordPass(root)
  console.log(`Passed as run ${id}. Land it without checking again: node ci/dev.mjs land --checked ${id}`)
}
process.exit(failed ? 1 : 0)
