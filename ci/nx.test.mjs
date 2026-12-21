import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { NEVER_CACHED_IDS } from './checks/nx.mjs'
import { CACHE_HIT_STATUSES, INSTALLATION, LOCK_STAMP, MODES, REFUSED_COMMANDS, REMOTE_CACHE_ENV, STRIPPED_ENV, ensureNx, installedFingerprint, isCacheHit, lockfileHash, nxEnv, packwerkVersion, refusal, runNx, utcDate } from './nx.mjs'
import { closedEnv, exitCodeOf, PASSED_ENV, taskDirectory } from './nx/task.mjs'
import { judgeServerFiles } from './ops/release/image.mjs'
import { partsAt } from './ops/release/state.mjs'
import { runnerFiles } from '../runner/install/build.mjs'

const root = resolve(import.meta.dirname, '..')
const registry = JSON.parse(readFileSync(join(import.meta.dirname, 'nx/projects.json'), 'utf8'))
const nxJson = JSON.parse(readFileSync(join(import.meta.dirname, '../nx.json'), 'utf8'))
const plugin = createRequire(import.meta.url)('./nx/plugin.cjs')
const EXPECTED_PROJECTS = ['app', 'ci', 'cli', 'railway', 'runner', 'server', 'shared', 'site']
const PR1_FILES = [
  '.gitignore',
  'nx.json',
  ...['package.json', 'bun.lock', 'projects.json', 'plugin.cjs', 'task.mjs'].map(file => `ci/nx/${file}`),
  ...['nx', 'checks/nx'].flatMap(stem => [`ci/${stem}.mjs`, `ci/${stem}.test.mjs`]),
  ...['changes', 'tests'].map(stem => `ci/${stem}.test.mjs`),
]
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
  assert.deepEqual(MODES, ['toolchain', 'installed', 'utc-date', 'packwerk-version', 'status'])
  assert.match(readFileSync(join(import.meta.dirname, 'nx.mjs'), 'utf8'), /const MODES = \['toolchain', 'installed', 'utc-date', 'packwerk-version', 'status'\]/)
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
  assert.match(unknown.stderr, /Usage: node ci\/nx\.mjs toolchain\|installed\|utc-date\|packwerk-version\|status/)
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

test('utc-date and packwerk-version are deterministic and say none when ts-packwerk is not installed', t => {
  assert.equal(utcDate(new Date('2026-12-21T23:59:59Z')), '2026-12-21')
  assert.equal(utcDate(new Date('2026-12-22T00:00:00Z')), '2026-12-22')
  const dir = scratch(t)
  assert.equal(packwerkVersion(dir), 'none')
  write(dir, 'server/node_modules/ts-packwerk/package.json', JSON.stringify({ version: '0.3.1' }))
  assert.equal(packwerkVersion(dir), 'app none server 0.3.1')
  write(dir, 'app/node_modules/ts-packwerk/package.json', JSON.stringify({ version: '0.3.1' }))
  assert.equal(packwerkVersion(dir), 'app 0.3.1 server 0.3.1')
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

test('the plugin builds every registry project at its root with uncached run-commands targets', () => {
  assert.equal(plugin.name, 'legan-nx-plugin')
  assert.equal(plugin.createNodesV2, undefined)
  const [glob, create] = plugin.createNodes
  assert.equal(glob, 'ci/nx/projects.json')
  const [[file, { projects }]] = create(['ci/nx/projects.json'], undefined, { workspaceRoot: root, nxJsonConfiguration: nxJson })
  assert.equal(file, 'ci/nx/projects.json')
  assert.deepEqual(Object.values(projects).map(p => p.name).sort(), EXPECTED_PROJECTS)
  assert.equal(projects['.railway'].name, 'railway')
  for (const project of Object.values(projects)) {
    for (const [name, target] of Object.entries(project.targets)) {
      assert.equal(target.executor, 'nx:run-commands', `${project.name}:${name}`)
      assert.equal(target.cache, false, `${project.name}:${name}`)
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
      { id: 'a:t', project: 'a', target: 't', status: 'failure', code: 1, cacheHit: false, startTime: 1, endTime: 2 },
      { id: 'b:t', project: 'b', target: 't', status: 'local-cache-kept-existing', code: 0, cacheHit: true, startTime: 1, endTime: 2 },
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

test('live: Nx 24 sees exactly the 8 registry projects, infers no package script, caches nothing and reports results', { timeout: 300_000 }, async t => {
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
    assert.deepEqual(Object.keys(project.targets).sort(), Object.keys(spec.targets).sort(), `${spec.name} has a target its registry entry does not, so Nx inferred it`)
    for (const [name, target] of Object.entries(project.targets)) assert.equal(target.cache, false, `${spec.name}:${name}`)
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
  assert.equal(again.results.results[0].cacheHit, false, 'cache is off, so the second run runs again')
  assert.ok(readdirSync(join(isolatedDir, 'workspace-data')).some(f => f.endsWith('.db')), 'Nx kept its database in the isolated folder, not in ~/.nx')
})

test('the PR 1 diff deploys nothing: neither the site nor the backend, and no runner, product manifest or lockfile changes', t => {
  for (const file of PR1_FILES) {
    assert.ok(!PRODUCT_FILES.includes(file), file)
    assert.ok(!['app/', 'server/', 'site/', 'runner/', '.railway/', 'shared/', 'cli/'].some(dir => file.startsWith(dir)), file)
  }
  const runnerShips = new Set(runnerFiles().map(name => `runner/${name}`))
  assert.deepEqual(PR1_FILES.filter(file => runnerShips.has(file)), [])
  const dockerignore = readFileSync(join(root, 'server/.dockerignore'), 'utf8')
  assert.deepEqual(judgeServerFiles(PR1_FILES, dockerignore).runtime, [])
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
  for (const file of PR1_FILES) write(dir, file, `${file}\n`)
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
