import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { NEVER_CACHED_IDS, tagProblems, unregisteredProblems } from './checks/nx.mjs'
import { lanes as testLanes, packageDirs } from './checks/lanes.mjs'
import { findSeams } from './seams.mjs'
import { CACHE_HIT_STATUSES, INSTALL_LOCK, INSTALLATION, LOCK_STAMP, MODES, REFUSED_COMMANDS, REMOTE_CACHE_ENV, RUNTIME_MODES, STRIPPED_ENV, TELEMETRY, batchPlan, ensureNx, installedFingerprint, isCacheHit, lockfileHash, nxEnv, packwerkVersion, planBatches, recordTelemetry, refusal, runNx, runNxBatch, staleLock, taskOutcomes, utcDate, withInstallLock } from './nx.mjs'
import { closedEnv, exitCodeOf, PASSED_ENV, taskDirectory } from './nx/task.mjs'
import { PACKWERK_BINARIES, packwerkBinary } from './nx/boundaries.mjs'
import { judgeServerFiles } from './ops/release/image.mjs'
import { partsAt } from './ops/release/state.mjs'
import { runnerFiles } from '../runner/install/build.mjs'
import { readShaky, rerunFailures, rerunStateFile } from './shaky.mjs'
import { noteShaky } from '../app/scripts/retry-once.mjs'
import nxCacheWorker from '../services/nx-cache/src/worker.mjs'

const root = resolve(import.meta.dirname, '..')
const registry = JSON.parse(readFileSync(join(import.meta.dirname, 'nx/projects.json'), 'utf8'))
const nxJson = JSON.parse(readFileSync(join(import.meta.dirname, '../nx.json'), 'utf8'))
const plugin = createRequire(import.meta.url)('./nx/plugin.cjs')
const EXPECTED_PROJECTS = ['app', 'ci', 'cli', 'docs', 'nx-cache', 'railway', 'runner', 'server', 'shared', 'site']
const CHECK_IDS = ['app:tokens', 'app:icons', 'app:lint', 'app:typecheck', 'app:harness', 'app:ds-audit', 'server:typecheck', 'server:lint', 'railway:typecheck', 'ci:boundaries']
const TEST_IDS = ['app:test-contracts', 'runner:test', 'cli:test', 'nx-cache:test']
const CACHED_IDS = [...CHECK_IDS, ...TEST_IDS]
const STATIC_IDS = ['app:tokens', 'app:icons', 'app:lint', 'app:typecheck', 'app:harness', 'app:ds-audit', 'ci:boundaries']
const SERVER_IDS = ['server:typecheck', 'server:lint', 'ci:boundaries']
const PR2_FILES = [
  'nx.json',
  '.github/workflows/ci.yml',
  '.github/workflows/nx-fresh.yml',
  ...['projects.json', 'plugin.cjs', 'boundaries.mjs', 'audit.mjs', 'audit.test.mjs'].map(file => `ci/nx/${file}`),
  ...['nx', 'run', 'changes', 'tests'].map(stem => `ci/${stem}.mjs`),
  ...['nx', 'changes', 'quick'].map(stem => `ci/${stem}.test.mjs`),
]
const PR1_FILES = [
  '.gitignore',
  'nx.json',
  ...['package.json', 'bun.lock', 'projects.json', 'plugin.cjs', 'task.mjs'].map(file => `ci/nx/${file}`),
  ...['nx', 'checks/nx'].flatMap(stem => [`ci/${stem}.mjs`, `ci/${stem}.test.mjs`]),
  ...['changes', 'tests'].map(stem => `ci/${stem}.test.mjs`),
]
const PR3_FILES = [
  'ci/nx/projects.json',
  'ci/nx/audit.test.mjs',
  ...['run', 'shaky', 'changes'].map(stem => `ci/${stem}.mjs`),
  ...['nx', 'changes', 'shaky'].map(stem => `ci/${stem}.test.mjs`),
]
const PR4_FILES = [
  ...['package.json', 'wrangler.jsonc', 'src/worker.mjs', 'src/worker.test.mjs'].map(file => `services/nx-cache/${file}`),
  '.github/workflows/ci.yml',
  'ci/nx/projects.json',
  'ci/nx/audit.test.mjs',
  ...['nx', 'run', 'changes', 'seams', 'checks/lanes'].map(stem => `ci/${stem}.mjs`),
  ...['nx', 'changes', 'checks/lanes', 'checks/nx'].map(stem => `ci/${stem}.test.mjs`),
]
const PR5_FILES = [
  ...['projects.json', 'plugin.cjs'].map(file => `ci/nx/${file}`),
  ...['run', 'changes', 'seams', 'checks/nx', 'checks/seams'].map(stem => `ci/${stem}.mjs`),
  ...['nx', 'changes', 'seams', 'checks/nx'].map(stem => `ci/${stem}.test.mjs`),
]
const PR_FILES = [...PR1_FILES, ...PR2_FILES, ...PR3_FILES, ...PR4_FILES, ...PR5_FILES]
const PRODUCT_FILES = [
  ...['app', 'server', 'site', '.railway'].flatMap(dir => [`${dir}/package.json`, `${dir}/bun.lock`]),
  ...['Dockerfile', '.dockerignore'].map(file => `server/${file}`),
  ...['runner', 'cli'].map(dir => `${dir}/package.json`),
]
const mode = (...args) => spawnSync(process.execPath, [join(root, 'ci/nx.mjs'), ...args], { cwd: root, encoding: 'utf8' })
const scratch = t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-nx-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const write = (dir, path, text) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), text)
}

test('nxEnv strips every variable that moves, skips or poisons the cache and forces Nx offline without a daemon', () => {
  for (const name of ['NX_CACHE_DIRECTORY', 'NX_WORKSPACE_DATA_DIRECTORY', 'NX_PROJECT_GRAPH_CACHE_DIRECTORY', 'NX_DAEMON', 'NX_SKIP_NX_CACHE', 'NX_DISABLE_NX_CACHE', 'NX_REJECT_UNKNOWN_LOCAL_CACHE', 'NX_MAX_CACHE_SIZE', 'NX_CLOUD_ACCESS_TOKEN', 'NX_INFER_ALL_PACKAGE_JSONS', 'NX_CACHE_FAILURES', 'NX_SKIP_REMOTE_CACHE', 'NX_DISABLE_REMOTE_CACHE', 'NX_WORKSPACE_REPO_KEY']) {
    assert.ok(STRIPPED_ENV.includes(name), name)
  }
  const dirty = Object.fromEntries(STRIPPED_ENV.map(name => [name, 'true']))
  const input = { ...dirty, PATH: '/bin', HOME: '/home/x', NX_TUI: 'true' }
  const out = nxEnv(input)
  for (const name of STRIPPED_ENV.filter(name => name !== 'NX_DAEMON')) assert.equal(out[name], undefined, name)
  assert.equal(out.NX_DAEMON, 'false')
  assert.equal(out.NX_NO_CLOUD, 'true')
  assert.equal(out.NX_TUI, 'false')
  assert.equal(out.PATH, '/bin')
  assert.equal(out.HOME, '/home/x')
  assert.equal(input.NX_CACHE_DIRECTORY, 'true', 'the caller env is left alone')
})

test('nxEnv keeps the remote cache only on CI with both a server and a token', () => {
  const [server, token] = REMOTE_CACHE_ENV
  const both = { [server]: 'https://cache.example', [token]: 'secret' }
  const kept = env => REMOTE_CACHE_ENV.filter(name => name in env)
  assert.deepEqual(kept(nxEnv({ ...both, CI: 'true' })), REMOTE_CACHE_ENV)
  assert.deepEqual(kept(nxEnv({ [server]: 'https://cache.example', CI: 'true' })), [], 'a server with no token answers 401, which fails the run')
  assert.deepEqual(kept(nxEnv({ [server]: 'https://cache.example', [token]: '', CI: 'true' })), [])
  assert.deepEqual(kept(nxEnv({ [token]: 'secret', CI: 'true' })), [])
  assert.deepEqual(kept(nxEnv(both)), [], 'a laptop never talks to the remote cache')
  assert.deepEqual(kept(nxEnv({ ...both, CI: 'false' })), [])
  assert.deepEqual(kept(nxEnv(both, { allowRemoteCache: true })), REMOTE_CACHE_ENV)
  assert.deepEqual(kept(nxEnv({ ...both, CI: 'true' }, { isolatedDir: '/tmp/iso' })), [], 'a scratch run on CI never reads or writes the shared remote cache')
  assert.deepEqual(kept(nxEnv({ ...both, CI: 'true' }, { isolatedDir: '/tmp/iso', allowRemoteCache: true })), REMOTE_CACHE_ENV)
  assert.deepEqual(kept(nxEnv({ [server]: 'https://cache.example', [token]: '' }, { allowRemoteCache: true })), [], 'a fork PR gets an empty token, so Nx runs local-only and never sends a request that answers 401')
})

test('nxEnv with isolatedDir points the cache and the workspace data at two folders inside it', () => {
  const out = nxEnv({ NX_CACHE_DIRECTORY: '/elsewhere' }, { isolatedDir: '/tmp/iso' })
  assert.equal(out.NX_CACHE_DIRECTORY, join('/tmp/iso', 'cache'))
  assert.equal(out.NX_WORKSPACE_DATA_DIRECTORY, join('/tmp/iso', 'workspace-data'))
  assert.notEqual(out.NX_CACHE_DIRECTORY, out.NX_WORKSPACE_DATA_DIRECTORY)
})

test('isCacheHit is true only for the three cache statuses', () => {
  assert.deepEqual(CACHE_HIT_STATUSES, ['local-cache', 'local-cache-kept-existing', 'remote-cache'])
  for (const status of CACHE_HIT_STATUSES) assert.equal(isCacheHit(status), true, status)
  for (const status of ['success', 'failure', 'skipped', 'stopped', undefined]) assert.equal(isCacheHit(status), false, String(status))
})

test('every runtime mode prints one line and exits 0, and the commands check can read the modes', () => {
  assert.deepEqual(MODES, ['toolchain', 'installed', 'utc-date', 'packwerk-version', 'audit', 'status'])
  assert.deepEqual(RUNTIME_MODES, ['toolchain', 'installed', 'utc-date', 'packwerk-version'])
  assert.match(readFileSync(join(import.meta.dirname, 'nx.mjs'), 'utf8'), /const MODES = \['toolchain', 'installed', 'utc-date', 'packwerk-version', 'audit', 'status'\]/)
  for (const args of [['toolchain'], ['installed', 'app'], ['installed', 'no-such-folder'], ['installed'], ['utc-date'], ['packwerk-version']]) {
    const r = mode(...args)
    assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`)
    assert.equal(r.stdout.trim().split('\n').length, 1, args.join(' '))
    assert.equal(r.stderr, '', args.join(' '))
  }
  assert.match(mode('toolchain').stdout, /^node v\d+\.\d+\.\d+ bun \S+ \w+-\w+\n$/)
  assert.equal(mode('installed', 'no-such-folder').stdout, 'none\n')
  assert.equal(mode('installed').stdout, 'none\n')
  assert.match(mode('utc-date').stdout, /^\d{4}-\d{2}-\d{2}\n$/)
  assert.equal(mode('status').status, 0)
  assert.match(mode('status').stdout, /^nx 24\.1\.1: /)
  const unknown = mode('nope')
  assert.equal(unknown.status, 2)
  assert.match(unknown.stderr, /Usage: node ci\/nx\.mjs toolchain\|installed\|utc-date\|packwerk-version\|audit\|status/)
  const audit = mode('audit', '--target', 'no:such')
  assert.equal(audit.status, 2)
  assert.match(audit.stdout, /no:such is not a cached target; the cached ones are app:tokens, /)
})

test('installed fingerprints what is really in node_modules, and says none when nothing is', t => {
  const dir = scratch(t)
  assert.equal(installedFingerprint(dir, 'pkg'), 'none')
  write(dir, 'pkg/node_modules/a/package.json', JSON.stringify({ version: '1.0.0' }))
  write(dir, 'pkg/node_modules/@s/b/package.json', JSON.stringify({ version: '2.0.0' }))
  write(dir, 'pkg/node_modules/.bin/a', '')
  const first = installedFingerprint(dir, 'pkg')
  assert.match(first, /^unstamped [0-9a-f]{16}$/)
  assert.equal(installedFingerprint(dir, 'pkg'), first)
  write(dir, 'pkg/node_modules/@s/b/package.json', JSON.stringify({ version: '2.0.1' }))
  const bumped = installedFingerprint(dir, 'pkg')
  assert.notEqual(bumped, first, 'a stale install hashes differently from a fresh one')
  write(dir, 'pkg/node_modules/.legan-lockfile-sha256', 'abc\n')
  assert.equal(installedFingerprint(dir, 'pkg'), `abc ${bumped.split(' ')[1]}`)
  rmSync(join(dir, 'pkg/node_modules'), { recursive: true })
  assert.equal(installedFingerprint(dir, 'pkg'), 'none')
})

test('utc-date is deterministic, and packwerk-version prints one version whichever of app and server installed it, so ci:boundaries hashes the same in the static and server jobs', t => {
  assert.equal(utcDate(new Date('2026-12-21T23:59:59Z')), '2026-12-21')
  assert.equal(utcDate(new Date('2026-12-22T00:00:00Z')), '2026-12-22')
  const appOnly = scratch(t)
  const serverOnly = scratch(t)
  const both = scratch(t)
  assert.equal(packwerkVersion(appOnly), 'none')
  write(appOnly, 'app/node_modules/ts-packwerk/package.json', JSON.stringify({ version: '0.3.1' }))
  write(serverOnly, 'server/node_modules/ts-packwerk/package.json', JSON.stringify({ version: '0.3.1' }))
  for (const dir of [appOnly, serverOnly]) write(both, `${dir === appOnly ? 'app' : 'server'}/node_modules/ts-packwerk/package.json`, JSON.stringify({ version: '0.3.1' }))
  assert.equal(packwerkVersion(appOnly), '0.3.1')
  assert.equal(packwerkVersion(serverOnly), '0.3.1')
  assert.equal(packwerkVersion(both), '0.3.1')
  write(both, 'app/node_modules/ts-packwerk/package.json', JSON.stringify({ version: '0.4.0' }))
  assert.equal(packwerkVersion(both), 'app 0.4.0 server 0.3.1')
})

test('runNx refuses nx reset and nx daemon before it installs or spawns anything', async () => {
  const nowhere = join(tmpdir(), 'legan-nx-no-such-repo')
  for (const args of [['reset'], ['--verbose', 'reset'], ['reset', '--only-cache'], ['daemon'], ['daemon', '--start']]) {
    await assert.rejects(runNx(nowhere, args), { message: REFUSED_COMMANDS[args.find(a => !a.startsWith('-'))] }, args.join(' '))
  }
  assert.equal(refusal(['run', 'app:tokens']), null)
  assert.equal(refusal(['show', 'projects', '--json']), null)
  assert.equal(existsSync(nowhere), false)
})

test('the task launcher passes only the allow-listed environment, stays inside the repo and forwards the exit code', () => {
  assert.deepEqual(PASSED_ENV, [
    'PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'CI', 'TZ', 'LANG', 'LC_ALL', 'OUTTRUE_BASELINE',
    'NODE_OPTIONS', 'FORCE_COLOR', 'NO_COLOR', 'TERM', 'USER', 'LOGNAME', 'XDG_CACHE_HOME', 'BUN_INSTALL',
    'LEGAN_LOCAL', 'LEGAN_HEAVY_HELD', 'LEGAN_HEAVY_WAIT', 'LEGAN_HEAVY_DIR', 'LEGAN_HEAVY_SLOTS', 'LEGAN_HEAVY_ADOPT',
  ])
  assert.deepEqual(
    closedEnv({ PATH: '/bin', CI: 'true', LEGAN_LOCAL: 'reproducing a CI failure', LEGAN_HEAVY_HELD: '1', GITHUB_TOKEN: 'x', NX_SELF_HOSTED_REMOTE_CACHE_ACCESS_TOKEN: 'y', LEGAN_NX_RESULTS_FILE: 'z' }),
    { PATH: '/bin', CI: 'true', LEGAN_LOCAL: 'reproducing a CI failure', LEGAN_HEAVY_HELD: '1' },
  )
  assert.equal(taskDirectory('app'), join(root, 'app'))
  assert.equal(taskDirectory('.'), root)
  assert.equal(taskDirectory('..'), null)
  assert.equal(taskDirectory('/tmp'), null)
  assert.equal(taskDirectory('no-such-folder'), null)
  assert.equal(exitCodeOf({ status: 3 }), 3)
  assert.equal(exitCodeOf({ status: null, signal: 'SIGTERM' }), 143)
  assert.equal(exitCodeOf({ error: new Error('ENOENT') }), 127)
  const launch = (args, env = {}) => spawnSync(process.execPath, [join(root, 'ci/nx/task.mjs'), ...args], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, ...env } })
  assert.equal(launch(['.', process.execPath, '-e', 'process.exit(7)']).status, 7)
  const seen = JSON.parse(launch(['ci', process.execPath, '-e', 'console.log(JSON.stringify({ cwd: process.cwd(), env: process.env }))'], { SECRET_TOKEN: 's', CI: 'true' }).stdout)
  assert.equal(seen.cwd, join(root, 'ci'))
  assert.equal(seen.env.SECRET_TOKEN, undefined)
  assert.equal(seen.env.CI, 'true')
  assert.equal(launch(['..', 'true']).status, 2)
  assert.equal(launch(['app']).status, 2)
  assert.equal(launch(['.', 'legan-no-such-command']).status, 127)
})

test('the plugin builds every registry project at its root, caching exactly the ten static checks and the four fast test suites', () => {
  assert.equal(plugin.name, 'legan-nx-plugin')
  assert.equal(plugin.createNodesV2, undefined)
  const [glob, create] = plugin.createNodes
  assert.equal(glob, 'ci/nx/projects.json')
  const [[file, { projects }]] = create(['ci/nx/projects.json'], undefined, { workspaceRoot: root, nxJsonConfiguration: nxJson })
  assert.equal(file, 'ci/nx/projects.json')
  assert.deepEqual(Object.values(projects).map(p => p.name).sort(), EXPECTED_PROJECTS)
  assert.equal(projects['.railway'].name, 'railway')
  for (const spec of registry.projects) assert.deepEqual(projects[spec.root].tags, spec.tags ?? [], `${spec.name} carries its registry tags`)
  assert.deepEqual(Object.values(projects).filter(p => p.tags.includes('lane:static')).map(p => p.name), ['nx-cache'])
  for (const project of Object.values(projects)) {
    for (const [name, target] of Object.entries(project.targets)) {
      assert.equal(target.executor, 'nx:run-commands', `${project.name}:${name}`)
      assert.equal(target.cache, CACHED_IDS.includes(`${project.name}:${name}`), `${project.name}:${name}`)
      assert.deepEqual(target.outputs, [], `${project.name}:${name}`)
      assert.match(target.options.command, /^node ci\/nx\/task\.mjs \S+ /, `${project.name}:${name}`)
    }
  }
})

test('the plugin writes task results atomically, and never fails the run when it cannot', async t => {
  const dir = scratch(t)
  const file = join(dir, 'results.json')
  const task = (id, status, code) => ({ task: { id, target: { project: id.split(':')[0], target: id.split(':')[1] }, startTime: 1, endTime: 2 }, status, code, terminalOutput: 'x' })
  const context = { startTime: 0, endTime: 3, taskResults: { 'b:t': task('b:t', 'local-cache-kept-existing', 0), 'a:t': task('a:t', 'failure', 1) } }
  const before = process.env.LEGAN_NX_RESULTS_FILE
  t.after(() => {
    if (before === undefined) delete process.env.LEGAN_NX_RESULTS_FILE
    else process.env.LEGAN_NX_RESULTS_FILE = before
  })
  delete process.env.LEGAN_NX_RESULTS_FILE
  await plugin.postTasksExecution(undefined, context)
  assert.deepEqual(readdirSync(dir), [])
  process.env.LEGAN_NX_RESULTS_FILE = file
  await plugin.postTasksExecution(undefined, context)
  assert.deepEqual(readdirSync(dir), ['results.json'])
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
    startTime: 0,
    endTime: 3,
    results: [
      { id: 'a:t', project: 'a', target: 't', status: 'failure', code: 1, cacheHit: false, startTime: 1, endTime: 2, terminalOutput: 'x' },
      { id: 'b:t', project: 'b', target: 't', status: 'local-cache-kept-existing', code: 0, cacheHit: true, startTime: 1, endTime: 2, terminalOutput: 'x' },
    ],
  })
  process.env.LEGAN_NX_RESULTS_FILE = join(dir, 'missing-folder', 'results.json')
  const written = []
  const write = process.stderr.write
  process.stderr.write = text => written.push(String(text))
  try {
    await plugin.postTasksExecution(undefined, context)
  } finally {
    process.stderr.write = write
  }
  assert.match(written.join(''), /legan-nx-plugin could not write the task results/)
  assert.deepEqual(readdirSync(dir), ['results.json'])
})

test('live: Nx 24 sees exactly the 10 registry projects, infers no package script, caches only the static checks and fast tests and reports results', { timeout: 300_000 }, async t => {
  const isolatedDir = scratch(t)
  const bin = ensureNx(root)
  assert.ok(existsSync(bin))
  assert.equal(readFileSync(join(root, INSTALLATION, LOCK_STAMP), 'utf8').trim(), lockfileHash(root))
  assert.equal(ensureNx(root), bin)
  const listed = await runNx(root, ['show', 'projects', '--json'], { isolatedDir })
  assert.equal(listed.code, 0, listed.stderr)
  assert.deepEqual(JSON.parse(listed.stdout).sort(), EXPECTED_PROJECTS)
  const graphFile = join(isolatedDir, 'graph.json')
  const graphed = await runNx(root, ['graph', `--file=${graphFile}`], { isolatedDir })
  assert.equal(graphed.code, 0, graphed.stderr)
  const { graph } = JSON.parse(readFileSync(graphFile, 'utf8'))
  for (const spec of registry.projects) {
    const project = graph.nodes[spec.name].data
    assert.equal(project.root, spec.root, spec.name)
    assert.deepEqual(project.tags, spec.tags ?? [], spec.name)
    assert.deepEqual(Object.keys(project.targets).sort(), Object.keys(spec.targets).sort(), `${spec.name} has a target its registry entry does not, so Nx inferred it`)
    for (const [name, target] of Object.entries(project.targets)) assert.equal(target.cache, CACHED_IDS.includes(`${spec.name}:${name}`), `${spec.name}:${name}`)
    assert.deepEqual(graph.dependencies[spec.name].map(d => d.target).sort(), [...spec.implicitDependencies].sort(), `${spec.name} depends on exactly its registry entry`)
  }
  for (const id of NEVER_CACHED_IDS) {
    const [name, target] = id.split(':')
    assert.ok(registry.projects.find(p => p.name === name)?.targets[target], `${id} is in the registry`)
  }
  const ran = await runNx(root, ['run', 'app:tokens', '--outputStyle=static'], { isolatedDir })
  assert.equal(ran.code, 0, ran.stdout + ran.stderr)
  assert.deepEqual(ran.results.results.map(({ id, project, target, status, code, cacheHit }) => ({ id, project, target, status, code, cacheHit })), [
    { id: 'app:tokens', project: 'app', target: 'tokens', status: 'success', code: 0, cacheHit: false },
  ])
  assert.ok(ran.results.results[0].endTime >= ran.results.results[0].startTime)
  const again = await runNx(root, ['run', 'app:tokens', '--outputStyle=static'], { isolatedDir })
  assert.equal(again.results.results[0].cacheHit, true, 'app:tokens is cached, so the second run replays it')
  assert.ok(isCacheHit(again.results.results[0].status), again.results.results[0].status)
  assert.ok(readdirSync(join(isolatedDir, 'workspace-data')).some(f => f.endsWith('.db')), 'Nx kept its database in the isolated folder, not in ~/.nx')
})

test('the PR 1 to PR 5 diffs deploy nothing: neither the site nor the backend, and no runner, product manifest or lockfile changes', t => {
  for (const file of PR_FILES) {
    assert.ok(!PRODUCT_FILES.includes(file), file)
    assert.ok(!['app/', 'server/', 'site/', 'runner/', '.railway/', 'shared/', 'cli/'].some(dir => file.startsWith(dir)), file)
  }
  const runnerShips = new Set(runnerFiles().map(name => `runner/${name}`))
  assert.deepEqual(PR_FILES.filter(file => runnerShips.has(file)), [])
  const dockerignore = readFileSync(join(root, 'server/.dockerignore'), 'utf8')
  assert.deepEqual(judgeServerFiles(PR_FILES, dockerignore).runtime, [])
  const dir = scratch(t)
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  write(dir, 'server/.dockerignore', dockerignore)
  write(dir, 'server/src/main.ts', '')
  write(dir, 'app/src/App.tsx', '')
  write(dir, 'site/src/worker.ts', '')
  git('add', '-A')
  git('commit', '-q', '-m', 'live')
  const live = git('rev-parse', 'HEAD')
  for (const file of PR_FILES) write(dir, file, `${file}\n`)
  git('add', '-A')
  git('commit', '-q', '-m', 'nx')
  const target = git('rev-parse', 'HEAD')
  git('update-ref', 'refs/remotes/origin/main', target)
  const parts = partsAt(dir, { site: { commit: live }, backend: { commit: live } }, target)
  for (const part of ['site', 'backend']) {
    assert.equal(parts[part].needs, false, part)
    assert.deepEqual(parts[part].touched, [], part)
    assert.equal(parts[part].runnerChanged, false, part)
  }
  assert.deepEqual(parts.backend.judged.runtime, [])
})

test('onboarding: a packages/demo project registered with lane:static and a cached test is picked up by changes, test lanes, seams and ci/run.mjs static, with no edit to run.mjs, changes.mjs, seams.mjs or ci.yml', { timeout: 120_000 }, async t => {
  const dir = scratch(t)
  const RUN_FILES = ['changes.mjs', 'checked.mjs', 'failing-lines.mjs', 'quick.mjs', 'run.mjs', 'stories.mjs', 'tests.mjs', 'journeys-lane.mjs', 'shaky.mjs', 'seams.mjs', 'nx/task.mjs']
  for (const file of RUN_FILES) cpSync(join(import.meta.dirname, file), join(dir, 'ci', file))
  for (const folder of ['remote', 'proof']) cpSync(join(import.meta.dirname, folder), join(dir, 'ci', folder), { recursive: true })
  for (const file of ['annotate.mjs', 'steps.mjs']) cpSync(join(import.meta.dirname, 'verify/core', file), join(dir, 'ci/verify/core', file))
  for (const file of ['heavy-slot.mjs', 'retry-once.mjs']) cpSync(join(root, 'app/scripts', file), join(dir, 'app/scripts', file))
  symlinkSync(join(root, 'app/node_modules'), join(dir, 'app/node_modules'))
  write(dir, '.github/workflows/ci.yml', readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8'))
  const demo = {
    name: 'demo',
    root: 'packages/demo',
    tags: ['lane:static'],
    implicitDependencies: [],
    targets: { test: { command: 'node ci/nx/task.mjs packages/demo node --test src/demo.test.mjs', cache: true, inputs: ['toolchain', '{workspaceRoot}/packages/demo/**/*'], outputs: [] } },
  }
  const registered = { ...registry, projects: [...registry.projects, demo] }
  write(dir, 'ci/nx/projects.json', JSON.stringify(registered, null, 2) + '\n')
  write(dir, 'packages/demo/package.json', JSON.stringify({ name: 'demo', private: true, type: 'module', scripts: { test: "node --test 'src/*.test.mjs'" } }) + '\n')
  write(dir, 'packages/demo/src/demo.mjs', 'export const demo = 1\n')
  write(dir, 'packages/demo/src/demo.test.mjs', "import { writeFileSync } from 'node:fs'\nimport test from 'node:test'\nimport { demo } from './demo.mjs'\ntest('demo', () => writeFileSync(new URL('../ran', import.meta.url), String(demo)))\n")
  write(dir, 'ci/peek.mjs', "import { demo } from '../packages/demo/src/demo.mjs'\nexport const peek = demo\n")
  for (const file of [...RUN_FILES.map(f => `ci/${f}`), '.github/workflows/ci.yml']) assert.equal(readFileSync(join(dir, file), 'utf8'), readFileSync(join(root, file), 'utf8'), `${file} is the repo's own, unedited`)

  const { changes: scratchChanges } = await import(pathToFileURL(join(dir, 'ci/changes.mjs')))
  const { changes: repoChanges } = await import('./changes.mjs')
  assert.match(repoChanges(['packages/demo/src/demo.mjs']).reason, /matches no row/, 'without the registry entry the repo runs everything for it')
  assert.deepEqual(scratchChanges(['packages/demo/src/demo.mjs']), { lanes: ['static'], stories: null, reason: null })
  for (const path of ['packages/demo/src/demo.test.mjs', 'packages/demo/package.json', 'packages/demo/bun.lock']) assert.deepEqual(scratchChanges([path]), { lanes: ['static', 'nx-audit'], stories: null, reason: null }, path)

  const files = ['ci/peek.mjs', 'packages/demo/package.json', 'packages/demo/src/demo.mjs', 'packages/demo/src/demo.test.mjs']
  assert.deepEqual(testLanes(dir, packageDirs(files)).find(lane => lane.name === 'packages/demo/package.json test')?.globs, ['packages/demo/src/*.test.mjs'])
  assert.deepEqual(findSeams({ root: dir, files }).map(f => `${f.file}:${f.line} ${f.rule}`), ['ci/peek.mjs:1 part'], 'ci does not list demo, so it may not import it')
  const ciReaches = { ...registered, projects: registered.projects.map(p => p.name === 'ci' ? { ...p, implicitDependencies: [...p.implicitDependencies, 'demo'] } : p) }
  assert.deepEqual(findSeams({ root: dir, files, projects: ciReaches.projects }), [])
  assert.deepEqual(tagProblems(demo), [])
  assert.deepEqual(unregisteredProblems(files, registered), [])
  assert.equal(unregisteredProblems(files, registry).length, 1, 'the nx check fails until the package is registered')

  const summary = join(dir, 'summary.md')
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_') && !name.startsWith('NX_') && !['CI', 'GITHUB_WORKFLOW'].includes(name)))
  const ran = spawnSync(process.execPath, [join(dir, 'ci/run.mjs'), 'static'], { cwd: dir, encoding: 'utf8', env: { ...env, GITHUB_STEP_SUMMARY: summary, LEGAN_CI_TESTS: JSON.stringify({ tests: [], why: [] }) } })
  assert.match(readFileSync(summary, 'utf8'), /^\| `static \/ demo:test` \| pass \| /m, ran.stdout + ran.stderr)
  assert.equal(readFileSync(join(dir, 'packages/demo/ran'), 'utf8'), '1', 'the static lane ran the demo test through the registry command')
})

test('ci:boundaries runs the ts-packwerk of app when app is installed, else the one of server, from one registry command', t => {
  const boundaries = registry.projects.find(p => p.name === 'ci').targets.boundaries
  assert.equal(boundaries.command, 'node ci/nx/task.mjs . node ci/nx/boundaries.mjs')
  assert.deepEqual(PACKWERK_BINARIES, ['app/node_modules/.bin/ts-packwerk', 'server/node_modules/.bin/ts-packwerk'])
  const dir = scratch(t)
  assert.equal(packwerkBinary(dir), null)
  write(dir, 'server/node_modules/.bin/ts-packwerk', '')
  assert.equal(packwerkBinary(dir), 'server/node_modules/.bin/ts-packwerk')
  write(dir, 'app/node_modules/.bin/ts-packwerk', '')
  assert.equal(packwerkBinary(dir), 'app/node_modules/.bin/ts-packwerk')
  assert.deepEqual(nxJson.namedInputs.packs.filter(input => input.runtime), [{ runtime: 'node ci/nx.mjs packwerk-version' }])
})

test('a batch is one nx run-many whose targets times projects are exactly the ids asked for', () => {
  assert.deepEqual(batchPlan(registry, STATIC_IDS), { ids: STATIC_IDS, projects: ['app', 'ci'], targets: ['tokens', 'icons', 'lint', 'typecheck', 'harness', 'ds-audit', 'boundaries'] })
  assert.deepEqual(batchPlan(registry, SERVER_IDS).projects, ['server', 'ci'])
  assert.deepEqual(batchPlan(registry, ['railway:typecheck']), { ids: ['railway:typecheck'], projects: ['railway'], targets: ['typecheck'] })
  assert.deepEqual(batchPlan(registry, CHECK_IDS).ids, CHECK_IDS, 'the ten cached checks form one exact batch')
  assert.deepEqual(batchPlan(registry, [...STATIC_IDS, 'app:test-contracts']), { ids: [...STATIC_IDS, 'app:test-contracts'], projects: ['app', 'ci'], targets: ['tokens', 'icons', 'lint', 'typecheck', 'harness', 'ds-audit', 'boundaries', 'test-contracts'] }, 'the static lane runs app:test-contracts in its one batch')
  for (const id of ['runner:test', 'cli:test']) assert.deepEqual(batchPlan(registry, [id]).ids, [id])
  assert.deepEqual(batchPlan(registry, [...STATIC_IDS, 'app:test-contracts', 'nx-cache:test']).projects, ['app', 'ci', 'nx-cache'], 'the static lane runs nx-cache:test in the same batch')
  assert.throws(() => batchPlan(registry, CACHED_IDS), /would also run server:test; split/, 'server:test is never cached, so no batch may pull it in')
  assert.throws(() => batchPlan(registry, ['app:typecheck', 'server:lint']), /would also run app:lint, server:typecheck; split/)
  assert.throws(() => batchPlan(registry, ['app:nope']), /has no target app:nope/)
  assert.throws(() => batchPlan(registry, ['nope']), /has no target nope/)
  assert.deepEqual(planBatches(registry, ['app:typecheck', 'server:lint']), [['app:typecheck'], ['server:lint']])
  assert.deepEqual(planBatches(registry, [...STATIC_IDS, 'server:typecheck']), [STATIC_IDS, ['server:typecheck']], 'app and server with typecheck and lint would also run server:lint')
  const sorted = groups => groups.map(group => [...group].sort())
  assert.deepEqual(sorted(planBatches(registry, [...STATIC_IDS, 'server:typecheck', 'railway:typecheck', 'server:lint'])), sorted([CHECK_IDS]), 'groups merge once a later id makes their union exact')
  assert.deepEqual(sorted(planBatches(registry, ['app:lint', 'server:typecheck', 'app:typecheck', 'server:lint'])), [['app:lint', 'app:typecheck', 'server:lint', 'server:typecheck']])
  assert.throws(() => planBatches(registry, ['app:lint', 'x:y']), /has no target x:y/)
})

test('a batch trusts only the code and status Nx reports per task, and fails when a task is missing or extra', () => {
  const result = (id, status, code, extra = {}) => ({ id, status, code, startTime: 10, endTime: 25, terminalOutput: `${id} said hi`, ...extra })
  const { tasks } = taskOutcomes(['a:t', 'b:t', 'c:t', 'd:t'], { results: [result('a:t', 'success', 0), result('b:t', 'local-cache', 0), result('c:t', 'failure', 2), result('d:t', 'skipped', 0, { startTime: null })] }, 99)
  assert.deepEqual(tasks.map(({ id, ok, cacheHit, code, ms, output }) => ({ id, ok, cacheHit, code, ms, output })), [
    { id: 'a:t', ok: true, cacheHit: false, code: 0, ms: 15, output: 'a:t said hi' },
    { id: 'b:t', ok: true, cacheHit: true, code: 0, ms: 15, output: 'b:t said hi' },
    { id: 'c:t', ok: false, cacheHit: false, code: 2, ms: 15, output: 'c:t said hi' },
    { id: 'd:t', ok: false, cacheHit: false, code: 0, ms: 99, output: 'd:t said hi' },
  ])
  assert.match(taskOutcomes(['a:t'], null, 1).error, /Nx wrote no task results/)
  assert.match(taskOutcomes(['a:t', 'b:t'], { results: [result('a:t', 'success', 0)] }, 1).error, /missing b:t/)
  assert.match(taskOutcomes(['a:t'], { results: [result('a:t', 'success', 0), result('z:t', 'success', 0)] }, 1).error, /extra z:t/)
})

test('telemetry appends one line per task to the git common dir, and never fails a run when it cannot write', t => {
  const dir = scratch(t)
  execFileSync('git', ['init', '-q'], { cwd: dir })
  const tasks = [{ id: 'a:t', status: 'local-cache', cacheHit: true, code: 0, ms: 1.4 }, { id: 'b:t', status: 'failure', cacheHit: false, code: 1, ms: 20 }]
  recordTelemetry(dir, tasks, new Date('2026-12-21T00:00:00Z'))
  const lines = readFileSync(join(dir, '.git', TELEMETRY), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(lines, [
    { ts: '2026-12-21T00:00:00.000Z', worktree: dir, id: 'a:t', status: 'local-cache', cacheHit: true, code: 0, ms: 1 },
    { ts: '2026-12-21T00:00:00.000Z', worktree: dir, id: 'b:t', status: 'failure', cacheHit: false, code: 1, ms: 20 },
  ])
  const outside = scratch(t)
  assert.doesNotThrow(() => recordTelemetry(outside, tasks))
  rmSync(join(dir, '.git', TELEMETRY))
  mkdirSync(join(dir, '.git', TELEMETRY))
  assert.doesNotThrow(() => recordTelemetry(dir, tasks))
})

test('ensureNx installs once when four processes race in one worktree, and takes over a lock its dead owner left', { timeout: 60_000 }, async t => {
  const dir = scratch(t)
  for (const file of ['package.json', 'bun.lock']) write(dir, `ci/nx/${file}`, readFileSync(join(root, 'ci/nx', file), 'utf8'))
  const bin = join(dir, 'bin')
  const log = join(dir, 'bun.log')
  write(dir, 'bin/bun', `#!${process.execPath}
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
const at = args[args.indexOf('--cwd') + 1]
fs.appendFileSync(${JSON.stringify(log)}, args.join(' ') + '\\n')
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400)
fs.mkdirSync(path.join(at, 'node_modules/nx/dist/bin'), { recursive: true })
fs.writeFileSync(path.join(at, 'node_modules/nx/dist/bin/nx.js'), '')
`)
  chmodSync(join(bin, 'bun'), 0o755)
  const ensure = () => new Promise(done => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', `import { ensureNx } from ${JSON.stringify(pathToFileURL(join(root, 'ci/nx.mjs')).href)}; ensureNx(${JSON.stringify(dir)})`], { env: { ...process.env, PATH: bin + delimiter + process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'] })
    let err = ''
    child.stderr.on('data', chunk => { err += chunk })
    child.on('close', code => done({ code, err }))
  })
  const installs = () => readFileSync(log, 'utf8').trim().split('\n').filter(line => line.startsWith('install '))
  const raced = await Promise.all([ensure(), ensure(), ensure(), ensure()])
  assert.deepEqual(raced.map(r => r.code), [0, 0, 0, 0], raced.map(r => r.err).join('\n'))
  assert.equal(installs().length, 1, 'the processes that waited found the install done and kept it')
  assert.ok(existsSync(join(dir, INSTALLATION, 'node_modules/nx/dist/bin/nx.js')))
  assert.equal(readFileSync(join(dir, INSTALLATION, LOCK_STAMP), 'utf8').trim(), lockfileHash(dir))
  assert.deepEqual(readdirSync(join(dir, '.nx')).sort(), ['installation'], 'no lock and no staging folder is left behind')
  writeFileSync(join(dir, 'ci/nx/bun.lock'), readFileSync(join(dir, 'ci/nx/bun.lock'), 'utf8') + '\n')
  const dead = spawnSync(process.execPath, ['-e', '']).pid
  mkdirSync(join(dir, INSTALL_LOCK))
  writeFileSync(join(dir, INSTALL_LOCK, 'owner'), `${dead}\n`)
  const after = await ensure()
  assert.equal(after.code, 0, after.err)
  assert.equal(installs().length, 2, 'a new lockfile reinstalls once the dead owner lock is taken over')
  assert.equal(existsSync(join(dir, INSTALL_LOCK)), false)
  mkdirSync(join(dir, INSTALL_LOCK))
  writeFileSync(join(dir, INSTALL_LOCK, 'owner'), `${process.pid}\n`)
  assert.equal(staleLock(join(dir, INSTALL_LOCK), Date.now() + 3_600_000), false, 'a living owner is never stale even after 10 minutes')
  assert.throws(() => withInstallLock(dir, () => 'never', { waitMs: 150 }), /installation\.lock is still held after 0s/)
  rmSync(join(dir, INSTALL_LOCK), { recursive: true })
  assert.equal(withInstallLock(dir, () => 'ran'), 'ran')
  withInstallLock(dir, () => {
    writeFileSync(join(dir, INSTALL_LOCK, 'owner'), '999999\n')
  })
  assert.equal(existsSync(join(dir, INSTALL_LOCK)), true, 'releasing the lock never removes another owner')
  rmSync(join(dir, INSTALL_LOCK), { recursive: true })
})

const DEMO_CHECK = `import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
appendFileSync(join(process.env.TMPDIR, 'runs.log'), process.argv[2] + '\\n')
process.exit(readFileSync('input.txt', 'utf8').trim() === 'fail' ? 1 : 0)
`
const FLAKY_TEST = `import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
appendFileSync(join(process.env.TMPDIR, 'runs.log'), 'unit\\n')
test('steady', () => {})
test('flaky once', () => {
  const seen = join(process.env.TMPDIR, 'flaky-seen')
  if (existsSync(seen)) return
  writeFileSync(seen, '')
  throw new Error('the first try fails')
})
`
const FAKE_TOMORROW = `const Real = Date
const shift = 86_400_000
globalThis.Date = class extends Real {
  constructor(...args) {
    if (args.length) super(...args)
    else super(Real.now() + shift)
  }
  static now() {
    return Real.now() + shift
  }
}
`

function demoWorkspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-nx-adversary-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const file of ['ci/nx.mjs', 'ci/nx/plugin.cjs', 'ci/nx/task.mjs', 'ci/nx/package.json', 'ci/nx/bun.lock']) cpSync(join(root, file), join(dir, file))
  write(dir, 'nx.json', JSON.stringify({ ...nxJson, namedInputs: { toolchain: nxJson.namedInputs.toolchain, demoInstalled: ['{workspaceRoot}/demo/package.json', { runtime: 'node ci/nx.mjs installed demo' }] } }, null, 2))
  const target = (name, inputs) => ({ command: `node ci/nx/task.mjs demo node check.mjs ${name}`, cache: true, inputs: ['toolchain', '{workspaceRoot}/demo/**/*', ...inputs], outputs: [] })
  const unit = { command: 'node ci/nx/task.mjs demo node --test unit.test.mjs', cache: true, inputs: ['toolchain', '{workspaceRoot}/demo/**/*'], outputs: [] }
  write(dir, 'ci/nx/projects.json', JSON.stringify({ cacheEpoch: 1, projects: [{ name: 'demo', root: 'demo', implicitDependencies: [], targets: { check: target('check', ['demoInstalled']), dated: target('dated', [{ runtime: 'node ci/nx.mjs utc-date' }]), unit } }] }, null, 2))
  write(dir, 'demo/check.mjs', DEMO_CHECK)
  write(dir, 'demo/unit.test.mjs', FLAKY_TEST)
  write(dir, 'demo/input.txt', 'a\n')
  write(dir, 'demo/package.json', '{ "name": "demo" }\n')
  write(dir, 'demo/node_modules/dep/package.json', JSON.stringify({ version: '1.0.0' }))
  write(dir, '.gitignore', '/.nx/\nnode_modules\n')
  write(dir, 'fake-tomorrow.mjs', FAKE_TOMORROW)
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' })
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-q', '-m', 'demo')
  const linkNx = at => {
    mkdirSync(join(at, '.nx'), { recursive: true })
    symlinkSync(join(root, INSTALLATION), join(at, INSTALLATION))
  }
  linkNx(dir)
  const logs = mkdtempSync(join(tmpdir(), 'legan-nx-runs-'))
  t.after(() => rmSync(logs, { recursive: true, force: true }))
  const runs = () => existsSync(join(logs, 'runs.log')) ? readFileSync(join(logs, 'runs.log'), 'utf8').trim().split('\n').length : 0
  const env = extra => ({ ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !REMOTE_CACHE_ENV.includes(name))), TMPDIR: logs, ...extra })
  return { dir, git, linkNx, runs, env }
}

const one = async (at, id, options) => (await runNxBatch(at, [id], options))[0]

test('adversary: a cold miss, a warm hit, a miss on a changed input, a hit once it is changed back, and a stale node_modules misses', { timeout: 180_000 }, async t => {
  ensureNx(root)
  const { dir, runs, env } = demoWorkspace(t)
  const isolatedDir = scratch(t)
  const run = () => one(dir, 'demo:check', { isolatedDir, env: env() })
  const cold = await run()
  assert.deepEqual([cold.status, cold.cacheHit, cold.ok, runs()], ['success', false, true, 1])
  const warm = await run()
  assert.deepEqual([warm.status, warm.cacheHit, warm.ok, runs()], ['local-cache-kept-existing', true, true, 1])
  writeFileSync(join(dir, 'demo/input.txt'), 'b\n')
  const changed = await run()
  assert.deepEqual([changed.cacheHit, changed.ok, runs()], [false, true, 2])
  writeFileSync(join(dir, 'demo/input.txt'), 'a\n')
  const back = await run()
  assert.deepEqual([back.cacheHit, back.ok, runs()], [true, true, 2])
  writeFileSync(join(dir, 'demo/node_modules/dep/package.json'), JSON.stringify({ version: '1.0.1' }))
  const stale = await run()
  assert.deepEqual([stale.cacheHit, stale.ok, runs()], [false, true, 3], 'node_modules is gitignored, so only the installed fingerprint can see the bump')
  assert.equal(existsSync(join(dir, '.git', TELEMETRY)), false, 'a run in an isolated cache writes no telemetry')
})

test('adversary: a failing check is never cached, and --fresh runs live without writing or replacing a cache entry', { timeout: 180_000 }, async t => {
  ensureNx(root)
  const { dir, runs, env } = demoWorkspace(t)
  const isolatedDir = scratch(t)
  const run = (options = {}) => one(dir, 'demo:check', { isolatedDir, env: env(), ...options })
  writeFileSync(join(dir, 'demo/input.txt'), 'fail\n')
  const failed = await run()
  assert.deepEqual([failed.status, failed.code, failed.ok, failed.cacheHit, runs()], ['failure', 1, false, false, 1])
  const again = await run()
  assert.deepEqual([again.status, again.code, again.cacheHit, runs()], ['failure', 1, false, 2], 'the identical tree runs the failing check again')
  writeFileSync(join(dir, 'demo/input.txt'), 'c\n')
  const fresh = await run({ fresh: true })
  assert.deepEqual([fresh.status, fresh.ok, fresh.cacheHit, runs()], ['success', true, false, 3])
  const afterFresh = await run()
  assert.deepEqual([afterFresh.cacheHit, runs()], [false, 4], '--skip-nx-cache wrote nothing, so the next run still misses')
  const hit = await run()
  assert.deepEqual([hit.cacheHit, runs()], [true, 4])
  const freshAgain = await run({ fresh: true })
  assert.deepEqual([freshAgain.cacheHit, runs()], [false, 5])
  const kept = await run()
  assert.deepEqual([kept.cacheHit, runs()], [true, 5], 'a fresh run leaves the cached entry as it was')
})

test('adversary: the same source on the next UTC day misses for a check with the utc-date input', { timeout: 180_000 }, async t => {
  ensureNx(root)
  const { dir, runs, env } = demoWorkspace(t)
  const isolatedDir = scratch(t)
  const tomorrow = { NODE_OPTIONS: `--import=${pathToFileURL(join(dir, 'fake-tomorrow.mjs')).href}` }
  assert.equal(spawnSync(process.execPath, [join(dir, 'ci/nx.mjs'), 'utc-date'], { env: { ...process.env, ...tomorrow }, encoding: 'utf8' }).stdout.trim(), utcDate(new Date(Date.now() + 86_400_000)))
  const run = extra => one(dir, 'demo:dated', { isolatedDir, env: env(extra) })
  assert.deepEqual([(await run()).cacheHit, runs()], [false, 1])
  assert.deepEqual([(await run()).cacheHit, runs()], [true, 1])
  const nextDay = await run(tomorrow)
  assert.deepEqual([nextDay.cacheHit, nextDay.ok, runs()], [false, true, 2])
  assert.deepEqual([(await run(tomorrow)).cacheHit, runs()], [true, 2])
  const check = await one(dir, 'demo:check', { isolatedDir, env: env() })
  const checkTomorrow = await one(dir, 'demo:check', { isolatedDir, env: env(tomorrow) })
  assert.deepEqual([check.cacheHit, checkTomorrow.cacheHit], [false, true], 'a check without the utc-date input keeps its entry across days')
  const harness = registry.projects.find(p => p.name === 'app').targets.harness
  assert.ok(harness.cache && harness.inputs.some(input => input.runtime === 'node ci/nx.mjs utc-date'), 'app:harness carries the utc-date input')
})

test('adversary: a second worktree of the same repo replays every entry the first one cached, through the shared ~/.nx pool', { timeout: 180_000 }, async t => {
  ensureNx(root)
  const { dir, git, linkNx, runs, env } = demoWorkspace(t)
  const other = `${dir}-b`
  t.after(() => rmSync(other, { recursive: true, force: true }))
  git('worktree', 'add', '-q', other)
  linkNx(other)
  mkdirSync(join(root, '.nx'), { recursive: true })
  const home = mkdtempSync(join(root, '.nx', 'adversary-home-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const ids = ['demo:check', 'demo:dated']
  const first = await runNxBatch(dir, ids, { env: env({ HOME: home }) })
  assert.deepEqual(first.map(task => task.cacheHit), [false, false])
  assert.equal(runs(), 2)
  const uninstalled = await one(other, 'demo:check', { env: env({ HOME: home }) })
  assert.deepEqual([uninstalled.cacheHit, runs()], [false, 3], 'a worktree with no node_modules has another installed fingerprint, so it runs')
  cpSync(join(dir, 'demo/node_modules'), join(other, 'demo/node_modules'), { recursive: true })
  const second = await runNxBatch(other, ids, { env: env({ HOME: home }) })
  assert.deepEqual(second.map(task => [task.id, task.cacheHit, task.ok]), [['demo:check', true, true], ['demo:dated', true, true]], '100% of the installed second worktree hits')
  assert.equal(runs(), 3)
  assert.ok(readdirSync(join(home, '.nx')).length > 0, 'the cache lives in the shared home pool, not in either worktree')
  const telemetry = readFileSync(join(dir, '.git', TELEMETRY), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(telemetry.map(r => [r.worktree, r.id, r.cacheHit]), [[dir, 'demo:check', false], [dir, 'demo:dated', false], [other, 'demo:check', false], [other, 'demo:check', true], [other, 'demo:dated', true]])
})

const CACHE_TOKENS = { MAIN_RW_TOKEN: 'main-token', PR_RW_TOKEN: 'pr-token', LOCAL_RO_TOKEN: 'ro-token' }

async function nxCacheServer(t) {
  const objects = new Map()
  const bucket = {
    get: async key => objects.has(key) ? { size: objects.get(key).length, body: new Response(objects.get(key)).body } : null,
    head: async key => objects.has(key) ? { size: objects.get(key).length } : null,
    put: async (key, body) => {
      objects.set(key, new Uint8Array(await new Response(body).arrayBuffer()))
    },
  }
  const log = []
  const server = createServer(async (req, res) => {
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Readable.toWeb(req)
    const request = new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, body, duplex: 'half' })
    const response = await nxCacheWorker.fetch(request, { ...CACHE_TOKENS, CACHE: bucket })
    log.push([req.method, response.status])
    res.writeHead(response.status, Object.fromEntries(response.headers))
    if (response.body) Readable.fromWeb(response.body).pipe(res)
    else res.end()
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => new Promise(done => server.close(done)))
  return { url: `http://127.0.0.1:${server.address().port}`, objects, log }
}

test('remote: real Nx 24 uploads a cold miss to the nx-cache worker with 200, a second checkout replays it as remote-cache, a read-only token 403 never fails the task, and an empty token sends nothing', { timeout: 240_000 }, async t => {
  ensureNx(root)
  const { dir, linkNx, runs, env } = demoWorkspace(t)
  const cache = await nxCacheServer(t)
  const [server, token] = REMOTE_CACHE_ENV
  const remote = (at, secret) => one(at, 'demo:check', { isolatedDir: scratch(t), allowRemoteCache: true, env: env({ CI: 'true', [server]: cache.url, [token]: secret }) })
  const cold = await remote(dir, CACHE_TOKENS.MAIN_RW_TOKEN)
  assert.deepEqual([cold.status, cold.ok, cold.cacheHit, runs()], ['success', true, false, 1], cold.output)
  assert.deepEqual(cache.log, [['GET', 404], ['PUT', 200]])
  assert.deepEqual([...cache.objects.keys()].map(key => key.split('/')[0]), ['main'])
  const other = `${dir}-clone`
  t.after(() => rmSync(other, { recursive: true, force: true }))
  execFileSync('git', ['clone', '-q', dir, other])
  linkNx(other)
  cpSync(join(dir, 'demo/node_modules'), join(other, 'demo/node_modules'), { recursive: true })
  const hit = await remote(other, CACHE_TOKENS.PR_RW_TOKEN)
  assert.deepEqual([hit.status, hit.cacheHit, hit.ok, runs()], ['remote-cache', true, true, 1], hit.output)
  assert.deepEqual(cache.log.slice(2), [['GET', 200]], 'a fresh checkout with an empty local cache replays the entry main stored')
  writeFileSync(join(other, 'demo/input.txt'), 'b\n')
  const readOnly = await remote(other, CACHE_TOKENS.LOCAL_RO_TOKEN)
  assert.deepEqual([readOnly.status, readOnly.ok, readOnly.cacheHit, runs()], ['success', true, false, 2], readOnly.output)
  assert.deepEqual(cache.log.slice(3), [['GET', 404], ['PUT', 403]])
  assert.equal(cache.objects.size, 1, 'the read-only token stored nothing')
  writeFileSync(join(other, 'demo/input.txt'), 'c\n')
  const fork = await remote(other, '')
  assert.deepEqual([fork.status, fork.ok, runs()], ['success', true, 3], fork.output)
  assert.equal(cache.log.length, 5, 'with an empty token Nx never called the server')
})

const workflowJobs = file => {
  const text = readFileSync(join(root, '.github/workflows', file), 'utf8')
  const jobs = text.slice(text.indexOf('\njobs:\n'))
  return Object.fromEntries([...jobs.matchAll(/^ {2}([\w-]+):\n([\s\S]*?)(?=^ {2}[\w-]+:\n|(?![\s\S]))/gm)].map(([, name, body]) => [name, body]))
}

test('CI hands the remote cache token only to the ci/run.mjs step of the jobs that run cached Nx targets, each with a hard timeout, and the main token only on a push to main', () => {
  const jobs = workflowJobs('ci.yml')
  const withToken = Object.keys(jobs).filter(name => jobs[name].includes('NX_SELF_HOSTED_REMOTE_CACHE_ACCESS_TOKEN'))
  assert.deepEqual(withToken, ['static', 'cli-unit', 'server', 'image'])
  for (const name of withToken) {
    assert.match(jobs[name], /^ {4}timeout-minutes: \d+$/m, `${name} needs a timeout: Nx retries an unanswered upload for minutes`)
    assert.match(jobs[name], new RegExp(`^ {6}- run: node ci/run\\.mjs ${name}\\n {8}env:\\n(?: {10}.*\\n)*? {10}NX_SELF_HOSTED_REMOTE_CACHE_SERVER: `, 'm'), `${name} hands the token to the ci/run.mjs step only, never to setup or install steps`)
    assert.equal(jobs[name].match(/NX_SELF_HOSTED_REMOTE_CACHE_ACCESS_TOKEN/g).length, 1, name)
    assert.match(jobs[name], /^ {10}NX_SELF_HOSTED_REMOTE_CACHE_SERVER: https:\/\/nx-cache\.legan\.app$/m, name)
    assert.match(jobs[name], /^ {10}NX_SELF_HOSTED_REMOTE_CACHE_ACCESS_TOKEN: \$\{\{ github\.event_name == 'push' && secrets\.NX_CACHE_MAIN_TOKEN \|\| github\.event_name != 'push' && secrets\.NX_CACHE_PR_TOKEN \|\| '' \}\}$/m, name)
  }
  for (const name of ['nx-audit', 'changes', 'comments', 'ci']) assert.ok(!jobs[name].includes('NX_SELF_HOSTED'), `${name} runs Nx live or not at all, so it gets no cache token`)
  for (const [name, body] of Object.entries(jobs)) {
    if (body.includes('nx.mjs') || body.includes('ci/run.mjs')) assert.match(body, /^ {4}timeout-minutes: \d+$/m, name)
  }
  assert.match(workflowJobs('nx-fresh.yml')['fresh-compare'], /^ {4}timeout-minutes: \d+$/m)
  assert.ok(!readFileSync(join(root, '.github/workflows/nx-fresh.yml'), 'utf8').includes('NX_SELF_HOSTED'), 'the nightly fresh compare runs live, never from the remote cache')
  assert.ok(!readFileSync(join(root, '.github/workflows/remote.yml'), 'utf8').includes('NX_SELF_HOSTED'), 'the remote workflow holds no secret, so remote runs use the local cache only')
})

test('adversary: on CI a cached test step that fails, then passes on its rerun, is noted shaky, and the pass on retry is never cached', { timeout: 180_000 }, async t => {
  ensureNx(root)
  const { dir, runs, env } = demoWorkspace(t)
  const isolatedDir = scratch(t)
  const shakyDir = scratch(t)
  const ciEnv = env({ CI: '1', GITHUB_WORKFLOW: 'ci', LEGAN_SHAKY_FILE: join(shakyDir, 'shaky.jsonl') })
  const step = { name: 'demo:unit', tests: 'demo', nx: 'demo:unit' }
  const attempts = []
  const attempt = async (stepEnv, { retry }) => {
    attempts.push({ retry, options: stepEnv.NODE_OPTIONS })
    const task = await one(dir, 'demo:unit', { isolatedDir, env: stepEnv, fresh: retry })
    return { name: step.name, ok: task.ok, cache: task.cacheHit, ms: task.ms, output: task.output }
  }
  const state = rerunStateFile(step.name)
  writeFileSync(state, 'a stale state from an earlier run\n')
  const flaky = await rerunFailures({ lane: 'cli-unit', step, env: ciEnv, attempt, note: noteShaky })
  assert.deepEqual([flaky.ok, flaky.cache, runs()], [true, false, 2], flaky.output)
  assert.deepEqual(attempts, [{ retry: false, options: `--test-rerun-failures=${state}` }, { retry: true, options: `--test-rerun-failures=${state}` }], 'both attempts rerun only what failed, and the retry skips the Nx cache')
  assert.equal(existsSync(state), false, 'the rerun state is removed once the step is done')
  const [record] = readShaky(shakyDir)
  assert.deepEqual([readShaky(shakyDir).length, record.lane, record.name, record.files], [1, 'cli-unit', 'flaky once', ['demo/unit.test.mjs']])
  assert.equal(record.error, 'Error: the first try fails', 'the first failure is read out of the colored log Nx kept')
  const next = await one(dir, 'demo:unit', { isolatedDir, env: ciEnv })
  assert.deepEqual([next.cacheHit, next.ok, runs()], [false, true, 3], 'the same tree runs live again, so the pass on retry was not cached')
  const steady = await rerunFailures({ lane: 'cli-unit', step, env: ciEnv, attempt, note: noteShaky })
  assert.deepEqual([steady.ok, steady.cache, runs(), attempts.length], [true, true, 3, 3], 'a live pass on the first try is cached and replays with no retry')
  assert.equal(readShaky(shakyDir).length, 1, 'a pass on the first try notes nothing shaky')
})
