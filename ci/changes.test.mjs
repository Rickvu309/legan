import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PAGES_STORIES, changes } from './changes.mjs'

const everything = { lanes: ['static', 'ui', 'stories', 'a11y', 'parity', 'cli', 'server', 'site', 'image'], stories: 'all' }
const app = { lanes: ['static', 'ui', 'stories', 'a11y', 'parity', 'cli', 'site'], stories: 'pages' }
const server = { lanes: ['server', 'image'], stories: null }
const runner = { lanes: ['server', 'site', 'install', 'windows'], stories: null }
const image = { lanes: ['image'], stories: null }
const site = { lanes: ['site'], stories: null }
const cli = { lanes: ['cli'], stories: null }
const staticOnly = { lanes: ['static'], stories: null }
const packs = { lanes: ['static', 'cli'], stories: null }
const nothing = { lanes: [], stories: null }

function assertSelects(paths, want) {
  const { reason, ...got } = changes(paths)
  assert.deepEqual(got, want, String(paths))
  if (want !== everything) assert.equal(reason, null, String(paths))
  return reason
}

test('each row selects its lanes', () => {
  for (const [path, want] of [
    ['app/package.json', everything], ['app/package-lock.json', everything], ['cli/package.json', everything],
    ['ci/changes.mjs', everything], ['ci/changes.rule.md', everything],
    ['docs/README.md', nothing], ['README.md', nothing], ['cli/README.md', nothing], ['app/AGENTS.md', nothing],
    ['.github/pull_request_template.md', nothing],
    ['app/oxlint.config.ts', staticOnly], ['app/lint/outtrue-baseline.json', staticOnly],
    ['packwerk.yml', { lanes: ['static', 'cli', 'server'], stories: null }], ['app/src/pack.yml', packs], ['app/src/design-system/pack.yml', packs],
    ['app/src/pages/org/pack_todo.yml', packs], ['app/src/lib/pack_todo.yml', packs],
    ['cli/check.js', cli],
    ['app/src/design-system/index.js', everything],
    ['app/src/data/seed.js', everything],
    ['app/vite.config.js', everything],
    ['app/.storybook/preview.jsx', everything],
    ['app/src/pages/org/Views.jsx', app], ['app/src/shell/Shell.jsx', app], ['app/src/lib/store.js', app], ['app/src/App.jsx', app],
    ['server/src/main.ts', server], ['server/src/modules/runs/migrations/001_runs.sql', server], ['server/Dockerfile', server], ['runner/src/poll.ts', runner],
    ['.railway/railway.ts', image], ['.railway/package.json', image], ['.railway/pg-backup.sh', image],
    ['site/src/worker.ts', site],
  ]) assertSelects([path], want)
})

test('the workspace address rule the Worker shares with identity also runs the site lane', () => {
  for (const path of ['server/src/modules/identity/address.json', 'server/src/modules/identity/address.ts']) {
    assertSelects([path], { lanes: ['server', 'site', 'image'], stories: null })
  }
  assertSelects(['server/src/modules/identity/index.ts'], { lanes: ['server', 'image'], stories: null })
})

test('a change only under server/, runner/, .railway/ or site/ runs only its own lanes, its package files included', () => {
  for (const path of ['server/package.json', 'server/package-lock.json', 'server/src/modules/runs/pack.yml', 'server/src/modules/runs/pack_todo.yml', 'server/AGENTS.md']) {
    assertSelects([path], server)
  }
  for (const path of ['runner/package.json', 'runner/package-lock.json']) assertSelects([path], runner)
  for (const path of ['.railway/package.json', '.railway/package-lock.json']) assertSelects([path], image)
  for (const path of ['site/package.json', 'site/package-lock.json', 'site/README.md']) assertSelects([path], site)
  assertSelects(['server/src/main.ts', 'site/src/worker.ts'], { lanes: ['server', 'site', 'image'], stories: null })
  assertSelects(['server/src/main.ts', 'cli/check.js'], { lanes: ['cli', 'server', 'image'], stories: null })
  assertSelects(['runner/src/poll.ts', '.railway/railway.ts'], { lanes: ['server', 'site', 'image', 'install', 'windows'], stories: null })
  assert.ok(assertSelects(['server/src/main.ts', 'app/package.json'], everything).includes('app/package.json'))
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

test('an earlier row wins over a later one', () => {
  assertSelects(['app/src/pages/GLOSSARY.md'], app)
  assertSelects(['cli/package.json'], everything)
  assertSelects(['app/src/design-system/pack.yml'], packs)
  assertSelects(['app/.storybook/notes.md'], everything)
})

test('anything the map cannot place runs everything and says why', () => {
  for (const path of ['app/index.html', 'app/scripts/check-ui.mjs', 'app/src/auth/SignIn.jsx', '.github/workflows/red-main.yml']) {
    assert.ok(assertSelects([path], everything).includes(path), path)
  }
  assert.ok(assertSelects(['cli/check.js', 'app/index.html'], everything).includes('app/index.html'))
  assert.ok(assertSelects(['app/package.json'], everything).includes('app/package.json'))
  assert.ok(assertSelects(null, everything))
})

test('an empty diff runs nothing', () => {
  assertSelects([], nothing)
})

test('a change runs the union of its paths, in canonical lane order', () => {
  assertSelects(['docs/a.md', 'cli/check.js'], cli)
  assertSelects(['cli/check.js', 'app/src/pages/org/Views.jsx'], app)
  assertSelects(['app/src/pages/org/Views.jsx', 'cli/check.js'], app)
  assert.ok(assertSelects(['app/src/pages/org/Views.jsx', 'app/src/design-system/index.js'], everything).includes('app/src/design-system/index.js'))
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
  const envWithoutGitHookVars = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, env: envWithoutGitHookVars, stdio: 'pipe' })
  const run = (...args) => execFileSync(process.execPath, [join(dir, 'ci/run.mjs'), 'changed', ...args], { cwd: tmpdir(), env: envWithoutGitHookVars, encoding: 'utf8' }).trim()
  try {
    mkdirSync(join(dir, 'ci/checks'), { recursive: true })
    for (const file of ['changes.mjs', 'run.mjs', 'comments.mjs', 'diff.mjs', 'checks.mjs']) cpSync(join(import.meta.dirname, file), join(dir, 'ci', file))
    mkdirSync(join(dir, 'app'))
    symlinkSync(join(import.meta.dirname, '../app/node_modules'), join(dir, 'app/node_modules'))
    writeFileSync(join(dir, '.gitignore'), 'node_modules\n')
    git('init', '-q')
    git('add', '.')
    git('commit', '-qm', 'ci')
    assert.equal(run('--json'), '{"lanes":["static","ui","stories","a11y","parity","cli","server","site","image"],"stories":"all"}')

    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    mkdirSync(join(dir, 'docs'))
    writeFileSync(join(dir, 'docs/a.md'), 'a\n')
    git('add', 'docs')
    git('commit', '-qm', 'docs')
    assert.equal(run().split('\n').at(-1), 'Skipped for this change: static, ui, stories:all, a11y, parity, cli, server, site, image. Main runs every lane after merge.')
    mkdirSync(join(dir, 'cli'))
    writeFileSync(join(dir, 'cli/x.js'), '')
    assert.equal(run('--json'), '{"lanes":["cli"],"stories":null}')
    mkdirSync(join(dir, 'server'))
    writeFileSync(join(dir, 'server/package-lock.json'), '{}')
    assert.equal(run('--json'), '{"lanes":["cli","server","image"],"stories":null}')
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
    [['server', '--json'], '{"lanes":["server"],"stories":null}'],
    [['site', '--json'], '{"lanes":["site"],"stories":null}'],
    [['image', '--json'], '{"lanes":["image"],"stories":null}'],
    [['all', '--json'], '{"lanes":["static","ui","stories","a11y","parity","cli","server","site","image"],"stories":"all"}'],
  ]) {
    const r = run(...args)
    assert.deepEqual([r.status, r.stdout.trim()], [0, want], args.join(' '))
  }
  for (const args of [
    ['ui', '--shard', '1/2'], ['stories', '--shard', '0/4'], ['stories', '--shard', '5/4'], ['stories', '--shard', 'x'],
    ['storybook', '--no-build'], ['changed', '--bogus'],
  ]) {
    const r = run(...args, '--json')
    assert.deepEqual([r.status, r.stdout], [2, ''], args.join(' '))
    assert.match(r.stderr, /^Usage: node ci\/run\.mjs /, args.join(' '))
  }
})
