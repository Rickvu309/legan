import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { bannedProblems, check, nxJsonProblems, packwerkProblems, registryProblems, runtimeProblems, shippingProblems, tagProblems, targetProblems, unregisteredProblems } from './nx.mjs'
import { repo } from './fixtures/repo.mjs'

const real = resolve(import.meta.dirname, '../..')
const NX_JSON = readFileSync(join(import.meta.dirname, '../../nx.json'), 'utf8')
const REGISTRY_JSON = readFileSync(join(import.meta.dirname, '../nx/projects.json'), 'utf8')
const TOOLS_JSON = readFileSync(join(import.meta.dirname, '../nx/package.json'), 'utf8')
const nxJson = () => JSON.parse(NX_JSON)
const registry = () => JSON.parse(REGISTRY_JSON)
const json = value => JSON.stringify(value, null, 2) + '\n'
const packwerk = version => json({ name: 'x', devDependencies: { 'ts-packwerk': version } })

const FIXTURE = {
  'nx.json': NX_JSON,
  'ci/nx/projects.json': REGISTRY_JSON,
  'ci/nx/package.json': TOOLS_JSON,
  'ci/nx/bun.lock': '{}\n',
  '.gitignore': 'node_modules\n/.nx/\n',
  'app/package.json': packwerk('0.3.1'),
  'server/package.json': packwerk('0.3.1'),
  'shared/index.ts': '',
  'runner/package.json': json({ name: 'runner', scripts: { test: 'node --test' } }),
  'cli/package.json': json({ name: 'cli' }),
  'site/package.json': json({ name: 'site', scripts: { build: 'node scripts/build.mjs' } }),
  'docs-site/package.json': json({ name: 'legan-docs', scripts: { build: 'node scripts/build.mjs' } }),
  '.railway/package.json': json({ name: 'railway' }),
  'services/nx-cache/package.json': json({ name: 'legan-nx-cache', scripts: { test: "node --test 'src/*.test.mjs'" } }),
  'ci/checks.mjs': '',
}
const r = repo(FIXTURE)
after(r.cleanup)

const restore = () => {
  for (const [path, text] of Object.entries(FIXTURE)) r.write(path, text)
}
const problemsWith = (path, text) => {
  restore()
  r.write(path, text)
  const found = check(r)
  if (Object.hasOwn(FIXTURE, path)) restore()
  else r.remove(path)
  return found
}
const has = (problems, fragment) => assert.ok(problems.some(p => p.includes(fragment)), `expected a problem with "${fragment}" in:\n${problems.join('\n')}`)
const withTarget = (project, name, change) => {
  const reg = registry()
  const p = reg.projects.find(x => x.name === project)
  p.targets[name] = change(p.targets[name] ?? {})
  return json(reg)
}

test('main passes', () => {
  assert.deepEqual(check({ root: real }), [])
})

test('a fixture holding the real nx.json and registry passes', () => {
  assert.deepEqual(check(r), [])
})

test('nx.json must keep the daemon, cloud, inference, terminal UI and cache location switched off', () => {
  const cases = [
    ['useDaemonProcess', true, 'useDaemonProcess must be false'],
    ['neverConnectToCloud', false, 'neverConnectToCloud must be true'],
    ['useInferencePlugins', true, 'useInferencePlugins must be false'],
    ['analytics', true, 'analytics must be false'],
    ['tui', { enabled: true }, 'tui.enabled must be false'],
    ['maxCacheSize', undefined, 'maxCacheSize must be set'],
    ['cacheDirectory', '.nx/cache', 'cacheDirectory must not be set'],
    ['tasksRunnerOptions', { default: { options: { cacheDirectory: '/tmp/x' } } }, 'cacheDirectory must not be set'],
    ['nxCloudId', 'abc', 'nxCloudId and nxCloudAccessToken must not be set'],
    ['plugins', [], 'plugins must include ./ci/nx/plugin.cjs'],
    ['pluginsConfig', { '@nx/js': { analyzeSourceFiles: false, analyzeLockfile: true, analyzePackageJson: false } }, 'analyzeLockfile must be false'],
    ['pluginsConfig', {}, 'analyzeSourceFiles must be false'],
  ]
  for (const [key, value, fragment] of cases) {
    const nx = nxJson()
    if (value === undefined) delete nx[key]
    else nx[key] = value
    has(nxJsonProblems(nx), fragment)
  }
  for (const name of ['build', 'deploy', 'checks', 'test']) {
    const nx = nxJson()
    nx.targetDefaults = { ...nx.targetDefaults, [name]: { cache: true } }
    has(nxJsonProblems(nx), `targetDefaults.${name} must not turn the cache on`)
  }
  assert.deepEqual(nxJsonProblems(nxJson()), [])
  has(problemsWith('nx.json', json({ ...nxJson(), useDaemonProcess: true })), 'nx.json: useDaemonProcess must be false')
})

test('a project.json anywhere, a root package.json or a missing /.nx/ ignore fails', () => {
  has(problemsWith('app/project.json', '{}\n'), 'app/project.json defines an Nx project')
  has(problemsWith('deep/pkg/project.json', '{}\n'), 'deep/pkg/project.json defines an Nx project')
  assert.deepEqual(problemsWith('package.json', json({ name: 'root' })), ['package.json at the repo root: Nx would treat the packages as one workspace and infer their scripts'])
  assert.deepEqual(problemsWith('.gitignore', 'node_modules\n'), ['.gitignore must list /.nx/, where Nx is installed'])
  assert.deepEqual(check(r), [])
})

test('the registry needs unique names and roots, real folders, a targets object and known acyclic dependencies', () => {
  const opts = { root: r.root, namedInputs: nxJson().namedInputs }
  const mutate = change => {
    const reg = registry()
    change(reg)
    return registryProblems(reg, opts)
  }
  assert.deepEqual(registryProblems(registry(), opts), [])
  has(mutate(reg => { reg.cacheEpoch = 0 }), 'cacheEpoch must be a whole number from 1')
  has(mutate(reg => { delete reg.cacheEpoch }), 'cacheEpoch must be a whole number from 1')
  has(mutate(reg => { reg.projects = [] }), 'projects must be a non-empty list')
  has(mutate(reg => { reg.projects.push({ ...reg.projects[0], root: 'cli' }) }), 'the name shared is used twice')
  has(mutate(reg => { reg.projects.push({ name: 'twin', root: 'app', implicitDependencies: [], targets: {} }) }), 'the root app is used twice')
  has(mutate(reg => { reg.projects.push({ name: 'ghost', root: 'nowhere', implicitDependencies: [], targets: {} }) }), 'root nowhere is not a folder in the repo')
  has(mutate(reg => { reg.projects.push({ name: 'up', root: '../outside', implicitDependencies: [], targets: {} }) }), 'root ../outside is not a folder in the repo')
  has(mutate(reg => { delete reg.projects.find(p => p.name === 'shared').targets }), 'shared: targets must be an object')
  has(mutate(reg => { reg.projects.find(p => p.name === 'shared').targets = [] }), 'shared: targets must be an object')
  has(mutate(reg => { reg.projects.find(p => p.name === 'cli').implicitDependencies.push('nope') }), 'cli: depends on nope, which is no project')
  has(mutate(reg => { reg.projects.find(p => p.name === 'runner').implicitDependencies.push('runner') }), 'runner: depends on itself')
  has(mutate(reg => { reg.projects.find(p => p.name === 'shared').implicitDependencies.push('ci') }), 'implicitDependencies loop')
})

test('tags are kind:value words, and lane:static goes only on an apps/, packages/ or services/ package with a cached target', () => {
  const cached = { test: { cache: true } }
  const project = (root, tags, targets = cached) => ({ name: 'p', root, tags, targets })
  assert.deepEqual(tagProblems(project('packages/demo', ['lane:static', 'kind:lib'])), [])
  assert.deepEqual(tagProblems({ name: 'p', root: 'app', targets: {} }), [])
  assert.deepEqual(tagProblems(project('app', [])), [])
  has(tagProblems(project('packages/demo', 'lane:static')), 'p: tags must be a list')
  for (const tag of ['Lane:Static', 'static', 'lane:', ':static', 'lane:static:x', 'lane static', 3]) has(tagProblems(project('packages/demo', [tag])), `tag ${JSON.stringify(tag)} must be kind:value`)
  has(tagProblems(project('app', ['lane:static'])), 'only a package under apps/, packages/ or services/ may be tagged lane:static; app has its own lane')
  has(tagProblems(project('packages/a/b', ['lane:static'])), 'only a package under apps/, packages/ or services/')
  has(tagProblems(project('packages/demo', ['lane:static'], { build: { cache: false } })), 'tagged lane:static but has no cached target')
  const tagged = (name, tags) => {
    const reg = registry()
    reg.projects.find(p => p.name === name).tags = tags
    return registryProblems(reg, { root: r.root, namedInputs: nxJson().namedInputs })
  }
  assert.deepEqual(tagged('nx-cache', ['lane:static']), [])
  has(tagged('nx-cache', ['Lane:Static']), 'nx-cache: tag "Lane:Static" must be kind:value')
  has(tagged('cli', ['lane:static']), 'cli: only a package under apps/, packages/ or services/ may be tagged lane:static')
})

test('every package under apps/, packages/ or services/ has a project in the registry', () => {
  const reg = { projects: [{ root: 'services/nx-cache' }, { root: 'app' }] }
  assert.deepEqual(unregisteredProblems(['services/nx-cache/package.json', 'app/package.json', 'apps/web/sub/package.json', 'tools/x/package.json', 'packages/package.json', 'ci/nx/package.json'], reg), [])
  assert.deepEqual(unregisteredProblems(['packages/demo/package.json', 'apps/web/package.json', 'services/billing/src/a.ts'], reg).map(p => p.split(' ')[0]), ['packages/demo/package.json', 'apps/web/package.json'])
  has(problemsWith('packages/demo/package.json', json({ name: 'demo' })), 'packages/demo/package.json is a package with no project in ci/nx/projects.json')
  has(problemsWith('services/billing/package.json', json({ name: 'billing' })), 'services/billing/package.json is a package with no project')
  assert.deepEqual(check(r), [])
})

test('a target declares cache, inputs and outputs, and runs a plain command through the closed launcher', () => {
  const opts = { root: r.root, namedInputs: nxJson().namedInputs }
  const good = { command: 'node ci/nx/task.mjs app bun run --silent check:tokens', cache: false, inputs: ['toolchain', '{workspaceRoot}/app/**/*'], outputs: [] }
  const probe = (id, change) => targetProblems(id, { ...good, ...change }, opts)
  assert.deepEqual(probe('app:tokens', {}), [])
  assert.deepEqual(probe('app:tokens', { cache: true }), [])
  has(probe('app:tokens', { cache: undefined }), 'cache must be set to true or false')
  has(probe('app:tokens', { inputs: [] }), 'inputs must list everything the command reads')
  has(probe('app:tokens', { outputs: undefined }), 'outputs must be declared')
  has(probe('app:tokens', { cache: true, outputs: undefined }), 'a cached target must declare its inputs and outputs')
  has(probe('app:tokens', { command: 'bun run --silent check:tokens' }), 'command must be node ci/nx/task.mjs <dir> <command>')
  has(probe('app:tokens', { command: 'node ci/nx/task.mjs app bun run a && rm -rf x' }), 'uses shell syntax')
  has(probe('app:tokens', { command: 'node ci/nx/task.mjs app echo "$HOME"' }), 'uses shell syntax')
  has(probe('app:tokens', { command: 'node ci/nx/task.mjs nowhere bun run x' }), 'nowhere is not a folder in the repo')
  has(probe('app:tokens', { command: 'node ci/nx/task.mjs ../.. bun run x' }), '../.. is not a folder in the repo')
  has(probe('app:tokens', { inputs: ['toolchain', 'madeUp'] }), 'input "madeUp" is not a namedInputs entry')
  has(probe('app:tokens', { inputs: ['^madeUp'] }), 'input "^madeUp" is not a namedInputs entry')
  for (const id of ['app:build', 'site:deploy', 'x:checks', 'server:test', 'site:build', 'ci:checks']) has(probe(id, { cache: true }), `${id}: must never be cached`)
  has(problemsWith('ci/nx/projects.json', withTarget('server', 'test', t => ({ ...t, cache: true }))), 'server:test: must never be cached')
  has(problemsWith('ci/nx/projects.json', withTarget('app', 'tokens', t => ({ ...t, command: 'node app/scripts/check-tokens.mjs' }))), 'app:tokens: command must be node ci/nx/task.mjs')
})

test('a runtime input runs a mode of ci/nx.mjs that exists, with a real folder for installed', () => {
  const at = runtime => runtimeProblems({ runtime }, 'here', r.root)
  for (const ok of ['node ci/nx.mjs toolchain', 'node ci/nx.mjs utc-date', 'node ci/nx.mjs packwerk-version', 'node ci/nx.mjs installed app', 'node ci/nx.mjs installed .railway']) assert.deepEqual(at(ok), [], ok)
  has(at('date +%F'), 'must be node ci/nx.mjs <mode>')
  has(at('node ci/nx.mjs today'), 'names no mode of ci/nx.mjs')
  has(at('node ci/nx.mjs status'), 'names no mode of ci/nx.mjs')
  has(at('node ci/nx.mjs installed'), 'must name a package folder in the repo')
  has(at('node ci/nx.mjs installed nowhere'), 'must name a package folder in the repo')
  has(at('node ci/nx.mjs installed ../..'), 'must name a package folder in the repo')
  has(at('node ci/nx.mjs utc-date tomorrow'), 'takes no argument')
  assert.deepEqual(runtimeProblems('toolchain', 'here', r.root), [])
  assert.deepEqual(runtimeProblems({ env: 'CI' }, 'here', r.root), [])
  const nx = nxJson()
  nx.namedInputs.toolchain.push({ runtime: 'node ci/nx.mjs clock' })
  has(problemsWith('nx.json', json(nx)), 'nx.json namedInputs.toolchain: runtime input "node ci/nx.mjs clock" names no mode')
  has(problemsWith('ci/nx/projects.json', withTarget('app', 'harness', t => ({ ...t, inputs: [...t.inputs, { runtime: 'node ci/nx.mjs installed gone' }] }))), 'app:harness: runtime input "node ci/nx.mjs installed gone"')
})

test('app and server run one ts-packwerk version', () => {
  assert.deepEqual(packwerkProblems({ devDependencies: { 'ts-packwerk': '0.3.1' } }, { dependencies: { 'ts-packwerk': '0.3.1' } }), [])
  has(packwerkProblems({ devDependencies: { 'ts-packwerk': '0.3.1' } }, { devDependencies: { 'ts-packwerk': '0.4.0' } }), 'ts-packwerk is 0.3.1 in app/package.json but 0.4.0 in server/package.json')
  has(packwerkProblems({ devDependencies: {} }, { devDependencies: { 'ts-packwerk': '0.3.1' } }), 'must be a dependency of both')
  has(packwerkProblems(null, null), 'must be a dependency of both')
  has(problemsWith('server/package.json', packwerk('0.2.0')), 'ts-packwerk is 0.3.1 in app/package.json but 0.2.0')
})

test('the Nx tools package pins exactly nx and ships a lockfile', () => {
  has(problemsWith('ci/nx/package.json', json({ name: 'legan-nx-tools', private: true, devDependencies: { nx: '^24.1.1' } })), 'must pin nx to an exact version, not ^24.1.1')
  has(problemsWith('ci/nx/package.json', json({ name: 'legan-nx-tools', private: true, devDependencies: { nx: '24.1.1', '@nx/js': '24.1.1' } })), 'may hold only nx, not @nx/js')
  r.remove('ci/nx/bun.lock')
  has(check(r), 'ci/nx/bun.lock is missing')
  restore()
})

test('nx reset, watch, affected and a custom cache folder stay out of package scripts, ci and workflows', () => {
  const files = {
    'app/package.json': json({ scripts: { wipe: 'nx reset', ok: 'vite' } }),
    'server/package.json': json({ scripts: { dev: 'nx watch --all -- echo' } }),
    'ci/dev/thing.mjs': "const env = { NX_CACHE_DIRECTORY: '/tmp/x' }\n",
    'ci/other.yml': 'run: npx nx affected -t test\n',
    '.github/workflows/ci.yml': 'cacheDirectory: x\n',
    'ci/nx.mjs': "delete env.NX_CACHE_DIRECTORY\n",
    'ci/checks/nx.mjs': "'nx reset'\n",
    'ci/dev/thing.test.mjs': "'nx reset'\n",
    'ci/AGENTS.md': 'never run nx reset\n',
    'app/src/notes.mjs': 'nx reset\n',
    'broken/package.json': '{',
  }
  assert.deepEqual(bannedProblems(Object.keys(files), file => files[file]), [
    'app/package.json script wipe uses nx reset',
    'server/package.json script dev uses nx watch',
    'ci/dev/thing.mjs uses NX_CACHE_DIRECTORY',
    'ci/other.yml uses nx affected',
    '.github/workflows/ci.yml uses cacheDirectory',
  ])
  assert.deepEqual(problemsWith('ci/dev/wipe.sh', 'nx reset\n'), ['ci/dev/wipe.sh uses nx reset'])
  assert.deepEqual(check(r), [])
})

test('a missing or broken nx.json or registry is one clear problem', () => {
  const broken = problemsWith('nx.json', '{')
  assert.equal(broken.length, 1)
  assert.match(broken[0], /^nx\.json or ci\/nx\/projects\.json is not valid JSON: /)
  r.remove('nx.json')
  assert.deepEqual(check(r), ['nx.json is missing'])
  restore()
  r.remove('ci/nx/projects.json')
  assert.deepEqual(check(r), ['ci/nx/projects.json is missing'])
  restore()
})

test('deploy, rollback, the server image and the site and runner builds never mention Nx, so a rollback to a commit from before Nx works the same', () => {
  const files = {
    'ci/ops/back.mjs': "spawnSync('nx', ['run', 'site:build'])\n",
    'ci/ops/release/step.mjs': 'const dir = process.env.NX_CACHE_DIRECTORY\n',
    'server/Dockerfile': 'RUN node .nx/installation/node_modules/nx/bin/nx.js run server:build\n',
    'site/package.json': json({ name: 'site', scripts: { build: 'nx run site:build' } }),
    'runner/package.json': json({ name: 'runner', scripts: { test: 'nx run runner:test' } }),
    'site/scripts/bundle.mjs': "import { build } from 'vite'\n",
    'runner/install/pack.mjs': "const onyx = 'phoenix'\n",
    'ci/ops/ship.test.mjs': "'nx reset'\n",
    'ci/dev/landing.mjs': 'node ci/nx.mjs status\n',
    'app/package.json': json({ scripts: { nx: 'nx run app:lint' } }),
  }
  assert.deepEqual(
    shippingProblems(Object.keys(files), file => files[file]).map(p => p.split(' ')[0]),
    ['ci/ops/back.mjs', 'ci/ops/release/step.mjs', 'server/Dockerfile', 'site/package.json', 'runner/package.json'],
  )
  has(problemsWith('ci/ops/ship.mjs', "run('nx', ['run', 'site:build'])\n"), 'ci/ops/ship.mjs mentions Nx')
  has(problemsWith('site/package.json', json({ name: 'site', scripts: { build: 'nx run site:build' } })), 'site/package.json mentions Nx')
  has(problemsWith('server/Dockerfile', 'COPY nx.json ./\n'), 'server/Dockerfile mentions Nx')
  assert.deepEqual(check(r), [])
})
