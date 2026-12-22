import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PAGES_STORIES, changes, staticRoots } from './changes.mjs'
import { LANE } from './journeys-lane.mjs'

const everything = { lanes: ['static', 'ui', 'stories', 'a11y', 'parity', 'cli-unit', 'cli', 'server', 'site', 'docs', 'image', 'journeys', 'nx-audit'], stories: 'all' }
const appEverything = { lanes: ['static', 'ui', 'stories', 'a11y', 'parity', 'cli-unit', 'cli', 'site', 'journeys'], stories: 'all' }
const appAffected = { lanes: ['static', 'ui', 'stories', 'a11y', 'parity', 'cli-unit', 'cli', 'site', 'journeys'], stories: 'affected' }
const app = { lanes: ['static', 'ui', 'stories', 'a11y', 'parity', 'cli-unit', 'site', 'journeys'], stories: 'affected' }
const server = { lanes: ['server', 'image', 'journeys'], stories: null }
const runner = { lanes: ['server', 'site', 'journeys', 'install', 'windows'], stories: null }
const image = { lanes: ['image'], stories: null }
const site = { lanes: ['site', 'journeys'], stories: null }
const docsSite = { lanes: ['docs'], stories: null }
const withDocs = ({ lanes, stories }) => ({ lanes: lanes.flatMap(lane => lane === 'site' ? ['site', 'docs'] : [lane]), stories })
const standIns = { lanes: ['static', 'journeys'], stories: null }
const cli = { lanes: ['cli-unit', 'cli'], stories: null }
const J = JSON.stringify(LANE)
const staticOnly = { lanes: ['static'], stories: null }
const smoke = { lanes: ['static', 'image'], stories: null }
const packs = { lanes: ['static', 'cli-unit'], stories: null }
const nothing = { lanes: [], stories: null }
const audited = ({ lanes, stories }) => ({ lanes: [...lanes.filter(lane => !['install', 'windows'].includes(lane)), 'nx-audit', ...lanes.filter(lane => ['install', 'windows'].includes(lane))], stories })

function assertSelects(paths, want) {
  const { reason, ...got } = changes(paths)
  assert.deepEqual(got, want, String(paths))
  if (want !== everything) assert.equal(reason, null, String(paths))
  return reason
}

test('each row selects its lanes', () => {
  for (const [path, want] of [
    ['app/package.json', audited(withDocs(appEverything))], ['app/bun.lock', audited(withDocs(appEverything))], ['cli/package.json', everything],
    ['ci/acceptance.mjs', staticOnly], ['ci/acceptance.test.mjs', staticOnly], ['ci/acceptance/agent.mjs', standIns], ['ci/acceptance/local.mjs', standIns],
    ['ci/smoke.mjs', smoke], ['ci/smoke.test.mjs', smoke], ['ci/local-site.mjs', smoke],
    ['ci/changes.mjs', everything], ['ci/changes.rule.md', everything], ['ci/run.mjs', everything],
    ['docs/README.md', nothing], ['README.md', nothing], ['cli/README.md', nothing], ['app/AGENTS.md', nothing],
    ['.github/pull_request_template.md', nothing],
    ['.agents/skills/verify-legan/SKILL.md', nothing], ['.agents/skills/show-legan/bin/tree.mjs', staticOnly], ['.claude/skills/verify-legan', staticOnly],
    ['app/oxlint.config.ts', audited(staticOnly)], ['app/lint/outtrue-baseline.json', staticOnly],
    ['packwerk.yml', audited({ lanes: ['static', 'cli-unit', 'server'], stories: null })], ['app/src/pack.yml', packs], ['app/src/design-system/pack.yml', packs],
    ['app/src/pages/org/pack_todo.yml', packs], ['app/src/lib/pack_todo.yml', packs],
    ['cli/check.js', audited(cli)],
    ['app/src/design-system/index.js', withDocs(appAffected)],
    ['app/src/design-system/tokens/tokens.css', withDocs(appAffected)], ['app/src/design-system/fonts/InterVariable.woff2', withDocs(appAffected)],
    ['app/src/data/seed.ts', appAffected],
    ['app/vite.config.js', appEverything],
    ['app/.storybook/preview.jsx', appEverything],
    ['app/src/shell/Shell.jsx', appAffected],
    ['app/src/pages/org/Views.tsx', app], ['app/src/lib/store.ts', app], ['app/src/App.jsx', app],
    ['app/index.html', appAffected], ['app/login.html', appAffected], ['app/src/areas.js', appAffected],
    ['app/src/auth/Auth.jsx', appAffected], ['app/scripts/flows/Home.stories.jsx', audited(appAffected)],
    ['app/scripts/check-ui.mjs', audited(appEverything)], ['app/scripts/check-stories.mjs', audited(appEverything)],
    ['server/src/main.ts', server], ['server/src/modules/runs/migrations/001_runs.sql', server], ['server/Dockerfile', server], ['runner/src/poll.ts', runner],
    ['.railway/railway.ts', image], ['.railway/package.json', audited(image)], ['.railway/pg-backup.sh', image],
    ['site/src/worker.ts', site],
    ['docs-site/content/docs/index.mdx', docsSite], ['docs-site/src/page/Shell.tsx', docsSite], ['docs-site/AGENTS.md', docsSite],
  ]) assertSelects([path], want)
})

test('the workspace address rule the Worker shares with identity also runs the site lane', () => {
  for (const path of ['server/src/modules/identity/address.json', 'server/src/modules/identity/address.ts', 'server/src/modules/identity/testing/address.ts']) {
    assertSelects([path], { lanes: ['server', 'site', 'image', 'journeys'], stories: null })
  }
  assertSelects(['server/src/modules/identity/index.ts'], server)
})

test('the lists of fields a run’s prompt reads also run the static lane, where they are checked against the app', () => {
  for (const path of ['runs/promptReads.json', 'documents/promptReads.json']) {
    assertSelects(['server/src/modules/' + path], { lanes: ['static', 'server', 'image', 'journeys'], stories: null })
  }
  assertSelects(['server/src/modules/runs/context.ts'], server)
})

test('the chart values and page text rules the export shares with the app run both the server and the app lanes', () => {
  for (const path of ['chartValues.json', 'docxText.ts'].flatMap(f => ['server/src/modules/documents/' + f, 'app/src/pages/workspace/documents/' + f])) {
    assertSelects([path], { lanes: ['static', 'ui', 'stories', 'a11y', 'parity', 'cli-unit', 'server', 'site', 'image', 'journeys'], stories: 'affected' })
  }
  assertSelects(['server/src/modules/documents/chartValues.ts'], server)
  assertSelects(['app/src/pages/workspace/documents/Deck.jsx'], app)
})

test('a change only under server/, runner/, .railway/ or site/ runs only its own lanes, its package files included', () => {
  for (const path of ['server/src/modules/runs/pack.yml', 'server/src/modules/runs/pack_todo.yml', 'server/AGENTS.md']) assertSelects([path], server)
  for (const path of ['server/package.json', 'server/bun.lock']) assertSelects([path], audited(server))
  for (const path of ['runner/package.json', 'runner/bun.lock']) assertSelects([path], audited(runner))
  for (const path of ['.railway/package.json', '.railway/bun.lock']) assertSelects([path], audited(image))
  for (const path of ['site/package.json', 'site/bun.lock']) assertSelects([path], audited(site))
  for (const path of ['docs-site/package.json', 'docs-site/bun.lock']) assertSelects([path], audited(docsSite))
  assertSelects(['site/README.md'], site)
  assertSelects(['server/src/main.ts', 'site/src/worker.ts'], { lanes: ['server', 'site', 'image', 'journeys'], stories: null })
  assertSelects(['server/src/main.ts', 'cli/check.js'], { lanes: ['cli-unit', 'cli', 'server', 'image', 'journeys', 'nx-audit'], stories: null })
  assertSelects(['runner/src/poll.ts', '.railway/railway.ts'], { lanes: ['server', 'site', 'image', 'journeys', 'install', 'windows'], stories: null })
  assert.equal(assertSelects(['server/src/main.ts', 'app/package.json'], everything), null)
})

test('the shared types run both type checks and the image, and no browser lane', () => {
  for (const path of ['shared/synced.ts', 'shared/pack.yml']) assertSelects([path], { lanes: ['static', 'cli-unit', 'server', 'image'], stories: null })
})

test('app-only changes never select server or image', () => {
  for (const path of [
    'app/package.json', 'app/bun.lock', 'app/.storybook/preview.jsx',
    'app/src/design-system/index.js', 'app/src/data/seed.ts', 'app/vite.config.js',
    'app/index.html', 'app/login.html', 'app/src/areas.js', 'app/src/auth/SignIn.jsx',
    'app/scripts/check-ui.mjs', 'app/src/pages/org/Views.tsx', 'app/src/shell/Shell.jsx',
  ]) {
    const { lanes } = changes([path])
    assert.ok(!lanes.includes('server') && !lanes.includes('image'), path)
  }
})

test('regular page and lib changes run cli-unit without triggering full cli stories', () => {
  for (const path of ['app/src/pages/org/Views.tsx', 'app/src/lib/store.ts', 'app/src/App.jsx', 'app/src/pack.yml']) {
    const { lanes } = changes([path])
    assert.ok(lanes.includes('cli-unit'), path)
    assert.ok(!lanes.includes('cli'), path)
  }
  for (const path of ['cli/check.js', 'app/.storybook/preview.jsx', 'app/src/design-system/index.js', 'app/src/shell/Shell.jsx', 'app/src/areas.js', 'app/package.json']) {
    const { lanes } = changes([path])
    assert.ok(lanes.includes('cli-unit') && lanes.includes('cli'), path)
  }
})

test('the install and windows lanes run on costly machines, so only the runner and the CI workflow select them', () => {
  assertSelects(['runner/install/install.sh'], runner)
  assertSelects(['.github/workflows/ci.yml'], { lanes: [...everything.lanes, 'install', 'windows'], stories: 'all' })
  assertSelects(['.github/workflows/ci.yml', 'app/src/App.jsx'], { lanes: [...everything.lanes, 'install', 'windows'], stories: 'all' })
  assert.ok(!everything.lanes.includes('install') && !everything.lanes.includes('windows'))
  assertSelects(['.github/workflows/red-main.yml'], everything)
  const { lanes, reason } = changes(['ci/run.mjs', 'runner/cli.mjs'])
  assert.deepEqual(lanes, [...everything.lanes, 'install', 'windows'])
  assert.match(reason, /ci\/run\.mjs matches the ci row/)
})

test('a change to the Nx config, its pinned tools or its adapter runs every lane and every story', () => {
  assert.equal(assertSelects(['nx.json'], everything), 'nx.json matches no row')
  assert.equal(assertSelects(['ci/nx/bun.lock'], everything), 'ci/nx/bun.lock matches the package file row')
  assert.equal(assertSelects(['ci/nx/package.json'], everything), 'ci/nx/package.json matches the package file row')
  for (const path of ['ci/nx/projects.json', 'ci/nx/plugin.cjs', 'ci/nx/task.mjs', 'ci/nx.mjs', 'ci/checks/nx.mjs']) {
    assert.equal(assertSelects([path], everything), `${path} matches the ci row`)
  }
  assert.equal(assertSelects(['.gitignore'], everything), '.gitignore matches no row')
})

test('a change that can move what a cached check reads also runs the nx-audit lane, and docs never do', () => {
  for (const path of ['server/scripts/test.mjs', 'app/scripts/check-tokens.mjs', 'cli/legan-ds.js', 'cli/test/cli.test.js']) assert.ok(changes([path]).lanes.includes('nx-audit'), path)
  for (const path of ['app/tsconfig.json', 'server/tsconfig.json', '.railway/tsconfig.json', 'app/oxlint.config.ts', 'server/oxlint.config.ts', 'packwerk.yml']) assert.ok(changes([path]).lanes.includes('nx-audit'), path)
  for (const path of ['nx.json', 'ci/nx/projects.json', 'ci/nx/boundaries.mjs', 'ci/nx.mjs', 'ci/nx/bun.lock']) assert.ok(changes([path]).lanes.includes('nx-audit'), path)
  for (const path of ['cli/README.md', 'docs/a.md', 'app/src/pages/org/Views.tsx', 'server/src/main.ts', 'shared/synced.ts', 'site/src/worker.ts']) assert.ok(!changes([path]).lanes.includes('nx-audit'), path)
})

test('a change to a test of the cached app:test-contracts, cli:test or runner:test also runs the nx-audit lane, so a new cross-folder read is caught on the PR', () => {
  for (const path of ['app/src/lib/time.test.ts', 'app/src/pages/org/Views.test.tsx', 'app/scripts/check-tokens.test.mjs', 'cli/test/create.test.js', 'runner/test/runner.test.mjs', 'runner/test/harness.mjs', 'runner/test/fixtures/a.json']) assert.ok(changes([path]).lanes.includes('nx-audit'), path)
  for (const path of ['app/src/lib/time.ts', 'app/src/lib/test.ts', 'runner/runner.mjs', 'runner/install/install.sh', 'server/src/modules/runs/states.test.ts', 'runner/test/NOTES.md']) assert.ok(!changes([path]).lanes.includes('nx-audit'), path)
  assertSelects(['runner/test/runner.test.mjs'], audited(runner))
})

test('the docs lane runs for docs-site/, the design system the docs render and the app install, and never for a server-only change', () => {
  for (const path of ['docs-site/content/learn/index.mdx', 'docs-site/scripts/build.mjs', 'app/src/design-system/components/Button.tsx', 'app/src/design-system/tokens/tokens.css', 'app/package.json', 'app/bun.lock']) {
    assert.ok(changes([path]).lanes.includes('docs'), path)
  }
  for (const path of ['server/src/main.ts', 'server/src/modules/runs/states.ts', 'site/src/worker.ts', 'app/src/pages/org/Views.tsx', 'app/src/shell/Shell.jsx', 'runner/src/poll.ts', 'docs/a.md']) {
    assert.ok(!changes([path]).lanes.includes('docs'), path)
  }
  for (const lane of ['site', 'journeys', 'server', 'image', 'static']) assert.ok(!changes(['docs-site/content/docs/index.mdx']).lanes.includes(lane), lane)
})

test('the nx-cache service runs only the static lane, and nx-audit when its tests or its manifest change, never a deploy lane', () => {
  for (const path of ['services/nx-cache/src/worker.mjs', 'services/nx-cache/wrangler.jsonc', 'services/nx-cache/README.md']) assertSelects([path], staticOnly)
  for (const path of ['services/nx-cache/src/worker.test.mjs', 'services/nx-cache/package.json']) assertSelects([path], audited(staticOnly))
  for (const path of ['services/nx-cache/src/worker.mjs', 'services/nx-cache/package.json']) {
    for (const lane of ['site', 'server', 'image', 'journeys', 'install', 'windows']) assert.ok(!changes([path]).lanes.includes(lane), `${path} ${lane}`)
  }
  assert.ok(assertSelects(['services/other/index.mjs'], everything).includes('matches no row'), 'a service with no row of its own runs everything until it gets one')
})

test('the static rows come from the registry: every apps/, packages/ or services/ project tagged lane:static, and nothing else', () => {
  const registry = JSON.parse(readFileSync(join(import.meta.dirname, 'nx/projects.json'), 'utf8'))
  assert.deepEqual(staticRoots(registry.projects), ['services/nx-cache'])
  const project = (root, tags) => ({ name: root, root, tags, implicitDependencies: [], targets: {} })
  assert.deepEqual(staticRoots([
    project('packages/demo', ['lane:static']),
    project('apps/web', ['lane:static', 'kind:app']),
    project('packages/plain', []),
    project('services/untagged'),
    project('app', ['lane:static']),
    project('services/deep/nested', ['lane:static']),
  ]), ['packages/demo', 'apps/web'])
  assert.match(assertSelects(['services/nx-cache/src/worker.mjs', 'nx.json'], everything), /nx\.json/)
})

test('the remote workflow runs the static lane, where ci/remote.test.mjs reads it', () => {
  assertSelects(['.github/workflows/remote.yml'], staticOnly)
})

test('an earlier row wins over a later one', () => {
  assertSelects(['app/src/pages/GLOSSARY.md'], app)
  assertSelects(['cli/package.json'], everything)
  assertSelects(['app/src/design-system/pack.yml'], packs)
  assertSelects(['app/.storybook/notes.md'], appEverything)
  assertSelects(['ci/acceptance.mjs'], staticOnly)
  assertSelects(['ci/smoke.mjs'], smoke)
})

test('anything the map cannot place runs everything and says why', () => {
  for (const path of ['.github/workflows/red-main.yml', '.github/actions/setup-app/action.yml', '.node-version', '.bun-version']) {
    assert.ok(assertSelects([path], everything).includes(path), path)
  }
  assert.ok(assertSelects(['cli/check.js', '.node-version'], everything).includes('.node-version'))
  assert.ok(assertSelects(['cli/package.json'], everything).includes('cli/package.json'))
  assert.ok(assertSelects(null, everything))
})

test('an empty diff runs nothing', () => {
  assertSelects([], nothing)
})

test('a change runs the union of its paths, in canonical lane order', () => {
  assertSelects(['docs/a.md', 'cli/check.js'], audited(cli))
  assertSelects(['cli/check.js', 'app/src/pages/org/Views.tsx'], audited(appAffected))
  assertSelects(['app/src/pages/org/Views.tsx', 'cli/check.js'], audited(appAffected))
  assertSelects(['app/src/pages/org/Views.tsx', 'app/src/design-system/index.js'], withDocs(appAffected))
  assertSelects(['app/src/pages/org/Views.tsx', 'app/vite.config.js'], appEverything)
})

test('the pages story scope keeps every docs page, since docs link to page stories', () => {
  const pages = new RegExp(PAGES_STORIES, 'i')
  for (const id of ['pages--members', 'checks-assist--opens-a-draft', 'introduction-domain-model--docs', 'atoms-button--docs']) {
    assert.ok(pages.test(id), id)
  }
  for (const id of ['atoms-button--playground', 'molecules-menu--default', 'foundations-color--palette']) {
    assert.ok(!pages.test(id), id)
  }
})

test('run.mjs changed --json reads committed and untracked changes since origin/main', () => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-ci-'))
  const summaryFile = join(dir, 'summary.md')
  const envWithoutGitHookVars = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && k !== 'CI' && k !== 'GITHUB_STEP_SUMMARY'))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, env: envWithoutGitHookVars, stdio: 'pipe' })
  const run = (...args) => execFileSync(process.execPath, [join(dir, 'ci/run.mjs'), 'changed', ...args], { cwd: tmpdir(), env: envWithoutGitHookVars, encoding: 'utf8' }).trim()
  try {
    mkdirSync(join(dir, 'ci/checks'), { recursive: true })
    for (const file of ['changes.mjs', 'checked.mjs', 'failing-lines.mjs', 'quick.mjs', 'run.mjs', 'comments.mjs', 'diff.mjs', 'checks.mjs', 'stories.mjs', 'tests.mjs', 'journeys-lane.mjs', 'shaky.mjs']) cpSync(join(import.meta.dirname, file), join(dir, 'ci', file))
    cpSync(join(import.meta.dirname, 'remote'), join(dir, 'ci/remote'), { recursive: true })
    cpSync(join(import.meta.dirname, 'proof'), join(dir, 'ci/proof'), { recursive: true })
    for (const file of ['annotate.mjs', 'roles.mjs']) cpSync(join(import.meta.dirname, 'verify/core', file), join(dir, 'ci/verify/core', file))
    mkdirSync(join(dir, 'app/scripts'), { recursive: true })
    cpSync(join(import.meta.dirname, '../app/scripts/heavy-slot.mjs'), join(dir, 'app/scripts/heavy-slot.mjs'))
    cpSync(join(import.meta.dirname, '../app/scripts/retry-once.mjs'), join(dir, 'app/scripts/retry-once.mjs'))
    symlinkSync(join(import.meta.dirname, '../app/node_modules'), join(dir, 'app/node_modules'))
    writeFileSync(join(dir, '.gitignore'), 'node_modules\n')
    git('init', '-q')
    git('add', '.')
    git('commit', '-qm', 'ci')
    const first = JSON.parse(run('--json'))
    assert.deepEqual(first.lanes, ['static', 'ui', 'stories', 'a11y', 'parity', 'cli-unit', 'cli', 'server', 'site', 'docs', 'image', 'journeys', 'nx-audit'])
    assert.equal(first.stories, 'all')
    assert.deepEqual(first.shards, { stories: [1, 2, 3, 4, 5, 6], a11y: [1, 2, 3, 4, 5], parity: [1, 2, 3] })
    assert.equal(first.selection.all, true)
    assert.match(first.selection.reason, /^could not read the diff/)

    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    mkdirSync(join(dir, 'docs'))
    writeFileSync(join(dir, 'docs/a.md'), 'a\n')
    git('add', 'docs')
    git('commit', '-qm', 'docs')
    const out = execFileSync(process.execPath, [join(dir, 'ci/run.mjs'), 'changed'], {
      cwd: tmpdir(),
      env: { ...envWithoutGitHookVars, GITHUB_STEP_SUMMARY: summaryFile },
      encoding: 'utf8',
    }).trim()
    assert.equal(out.split('\n').at(-2), 'Skipped for this change: static, ui, stories:all, a11y, parity, cli-unit, cli, server, site, docs, image, journeys, nx-audit. Main runs every lane after merge.')
    assert.match(out.split('\n').at(-1), /^Passed as run [0-9a-f]{12}\. Land it without checking again: node ci\/dev\.mjs land --checked [0-9a-f]{12}$/)
    const summary = readFileSync(summaryFile, 'utf8')
    assert.match(summary, /\| Step \| Status \| Duration \|/)
    assert.match(summary, /\| `comments` \| pass \|/)

    mkdirSync(join(dir, 'cli'))
    writeFileSync(join(dir, 'cli/x.js'), '')
    assert.equal(run('--json'), `{"lanes":["cli-unit","cli","nx-audit"],"stories":null,"shards":{"stories":[1],"a11y":[1],"parity":[1]},"journeys":${J},"selection":null,"tests":{"tests":[],"why":[]}}`)
    mkdirSync(join(dir, 'server'))
    writeFileSync(join(dir, 'server/bun.lock'), '{}')
    assert.equal(run('--json'), `{"lanes":["cli-unit","cli","server","image","journeys","nx-audit"],"stories":null,"shards":{"stories":[1],"a11y":[1],"parity":[1]},"journeys":${J},"selection":null,"tests":{"tests":[],"why":[]}}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('run.mjs parses its arguments before it runs anything', () => {
  const run = (...args) => spawnSync(process.execPath, [join(import.meta.dirname, 'run.mjs'), ...args], { encoding: 'utf8' })
  for (const [args, want] of [
    [['stories:pages', '--json'], '{"lanes":["stories"],"stories":"pages"}'],
    [['stories', '--shard', '2/4', '--json'], '{"lanes":["stories"],"stories":"all"}'],
    [['storybook', '--json'], '{"lanes":[],"stories":null}'],
    [['cli-unit', '--json'], '{"lanes":["cli-unit"],"stories":null}'],
    [['cli:unit', '--json'], '{"lanes":["cli-unit"],"stories":null}'],
    [['cli:stories', '--json'], '{"lanes":["cli"],"stories":null}'],
    [['cli', '--json'], '{"lanes":["cli"],"stories":null}'],
    [['server', '--json'], '{"lanes":["server"],"stories":null}'],
    [['site', '--json'], '{"lanes":["site"],"stories":null}'],
    [['image', '--json'], '{"lanes":["image"],"stories":null}'],
    [['static', '--fresh', '--json'], '{"lanes":["static"],"stories":null}'],
    [['nx-audit', '--json'], '{"lanes":["nx-audit"],"stories":null}'],
    [['all', '--json'], `{"lanes":["static","ui","stories","a11y","parity","cli-unit","cli","server","site","docs","image","journeys","nx-audit"],"stories":"all","shards":{"stories":[1,2,3,4,5,6],"a11y":[1,2,3,4,5],"parity":[1,2,3]},"journeys":${J},"selection":{"all":true,"reason":"every push to main and node ci/run.mjs all run every story"},"tests":{"tests":"all","why":[]}}`],
  ]) {
    const r = run(...args)
    assert.deepEqual([r.status, r.stdout.trim()], [0, want], args.join(' '))
  }
  for (const args of [
    ['ui', '--shard', '1/2'], ['stories', '--shard', '0/4'], ['stories', '--shard', '5/4'], ['stories', '--shard', 'x'],
    ['storybook', '--no-build'], ['static', '--full'], ['changed', '--bogus'],
  ]) {
    const r = run(...args, '--json')
    assert.deepEqual([r.status, r.stdout], [2, ''], args.join(' '))
    assert.match(r.stderr, /^Usage: node ci\/run\.mjs /, args.join(' '))
  }
  for (const args of [['journeys', '--only', 'no-such-journey'], ['journeys', '--only', 'pages-*'], ['ui', '--only', 'acceptance']]) {
    const r = run(...args)
    assert.deepEqual([r.status, r.stdout], [2, ''], args.join(' '))
  }
})
