import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { PAGES_STORIES, SERVER_PARTS, changes, landedLanes, staticRoots } from './changes.mjs'
import { readsOutsideApp } from './checks/app-test-reads.mjs'
import { FACTORY } from './factory-lane.mjs'
import { GROUPS } from './journeys-lane.mjs'
import { LIST } from './products.mjs'
import { TIME_FILES } from '../site/scripts/times.mjs'

const everything = { lanes: ['static', 'ui', 'stories', 'parity', 'cli-unit', 'cli', 'server', 'runner', 'site', 'docs', 'image', 'journeys', 'factory'], stories: 'all' }
const appEverything = { lanes: ['static', 'ui', 'stories', 'parity', 'cli-unit', 'cli', 'site', 'journeys'], stories: 'all' }
const appAffected = { lanes: ['static', 'ui', 'stories', 'parity', 'cli-unit', 'cli', 'site', 'journeys'], stories: 'affected' }
const app = { lanes: ['static', 'ui', 'stories', 'parity', 'cli-unit', 'site', 'journeys'], stories: 'affected' }
const serverTests = { lanes: ['server', 'runner'], stories: null }
const server = { lanes: ['server', 'runner', 'image', 'journeys'], stories: null }
const runnerTests = { lanes: ['static', 'runner', 'install', 'windows'], stories: null }
const journeySteps = { lanes: ['static', 'journeys'], stories: null }
const factory = { lanes: ['server', 'runner', 'image', 'journeys', 'factory'], stories: null }
const buildCode = { lanes: ['server', 'runner', 'image', 'journeys', 'factory', 'install'], stories: null }
const runner = { lanes: ['server', 'runner', 'site', 'journeys', 'factory', 'install', 'windows'], stories: null }
const image = { lanes: ['image'], stories: null }
const site = { lanes: ['site', 'journeys'], stories: null }
const siteTests = { lanes: ['site'], stories: null }
const docsSite = { lanes: ['docs'], stories: null }
const withDocs = ({ lanes, stories }) => ({ lanes: lanes.flatMap(lane => lane === 'site' ? ['site', 'docs'] : [lane]), stories })
const standIns = { lanes: ['static', 'journeys', 'factory'], stories: null }
const cli = { lanes: ['cli-unit', 'cli'], stories: null }
const SERVER = JSON.stringify(['static', 'sandbox', ...Array.from({ length: SERVER_PARTS }, (_, i) => `${i + 1}/${SERVER_PARTS}`)])
const J = `${JSON.stringify(Object.keys(GROUPS))},"factory":${JSON.stringify(Object.keys(FACTORY))},"site":["pages","stack"]`
const staticOnly = { lanes: ['static'], stories: null }
const smoke = { lanes: ['static', 'image'], stories: null }
const packs = { lanes: ['static', 'cli-unit'], stories: null }
const nothing = { lanes: [], stories: null }

function assertSelects(paths, want) {
  const { reason, ...got } = changes(paths)
  assert.deepEqual(got, want, String(paths))
  if (want !== everything) assert.equal(reason, null, String(paths))
  return reason
}

test('a change to the product list alone runs every surface that reads it', () => {
  const { lanes, stories } = changes(['server/src/platform/products.json'])
  for (const lane of ['static', 'ui', 'stories', 'server', 'runner', 'site', 'docs']) assert.ok(lanes.includes(lane), lane)
  assert.equal(stories, 'affected')
  assert.deepEqual(changes(['site/products.js']).lanes, ['static', 'site', 'journeys'])
  assert.deepEqual(changes(['docs-site/src/products.mjs']).lanes, ['static', 'docs'])
})

test('each row selects its lanes', () => {
  for (const [path, want] of [
    ['app/package.json', withDocs(appEverything)], ['app/bun.lock', withDocs(appEverything)], ['cli/package.json', everything],
    ['ci/acceptance.mjs', staticOnly], ['ci/acceptance.test.mjs', staticOnly], ['ci/acceptance/agent.mjs', standIns], ['ci/acceptance/local.mjs', standIns],
    ['ci/smoke.mjs', smoke], ['ci/smoke.test.mjs', smoke], ['ci/local-site.mjs', smoke],
    ['ci/changes.mjs', everything], ['ci/changes.rule.md', nothing], ['ci/run.mjs', everything],
    ['ci/pr-body.mjs', { lanes: ['static', 'site'], stories: null }], ['ci/title.mjs', { lanes: ['static', 'site'], stories: null }],
    ['ci/metrics.mjs', staticOnly], ['ci/recheck.mjs', staticOnly], ['ci/culprit.mjs', staticOnly], ['ci/not-yours.mjs', staticOnly],
    ['ci/outcome.mjs', staticOnly], ['ci/outcome/nightly.mjs', staticOnly], ['ci/evals/run.mjs', staticOnly], [`ci/${'op'}s.mjs`, staticOnly], [`ci/${'op'}s/deploy.mjs`, staticOnly],
    ['app/scripts/check-bundle.mjs', { lanes: ['static', 'site'], stories: null }],
    ['app/scripts/check-tokens.mjs', staticOnly], ['app/scripts/check-icons.mjs', staticOnly], ['app/scripts/check-harness.mjs', staticOnly],
    ['docs/README.md', nothing], ['README.md', nothing], ['cli/README.md', nothing], ['app/AGENTS.md', nothing],
    ['server/AGENTS.md', nothing], ['site/README.md', nothing], ['runner/README.md', nothing], ['ci/evals/README.md', nothing],
    ['.github/pull_request_template.md', nothing],
    ['.agents/skills/verify-legan/SKILL.md', nothing], ['.agents/skills/show-legan/bin/tree.mjs', staticOnly], ['.claude/skills/verify-legan', staticOnly],
    ['app/oxlint.config.ts', staticOnly], ['app/lint/outtrue-baseline.json', staticOnly],
    ['packwerk.yml', { lanes: ['static', 'cli-unit', 'server', 'runner'], stories: null }], ['app/src/pack.yml', packs], ['app/src/design-system/pack.yml', packs],
    ['app/src/pages/org/pack_todo.yml', packs], ['app/src/lib/pack_todo.yml', packs],
    ['cli/check.js', cli],
    ['app/src/design-system/index.js', withDocs(appAffected)],
    ['app/src/design-system/tokens/tokens.css', withDocs(appAffected)], ['app/src/design-system/fonts/InterVariable.woff2', withDocs(appAffected)],
    ['app/src/data/seed.ts', appAffected],
    ['app/vite.config.js', appEverything],
    ['app/.storybook/preview.jsx', appEverything],
    ['app/src/shell/Shell.jsx', appAffected],
    ['app/src/pages/org/Views.tsx', app], ['app/src/lib/store.ts', app], ['app/src/App.jsx', app],
    ['app/index.html', appAffected], ['app/login.html', appAffected], ['app/src/areas.js', appAffected],
    ['app/src/auth/Auth.jsx', appAffected], ['app/scripts/flows/Home.stories.jsx', appAffected],
    ['app/scripts/check-ui.mjs', appEverything], ['app/scripts/check-stories.mjs', appEverything],
    ['server/src/platform/config.ts', { lanes: ['server', 'runner', 'site', 'image', 'journeys'], stories: null }], ['server/src/platform/config.test.ts', serverTests],
    ['server/src/main.ts', server], ['server/src/modules/documents/index.ts', server], ['server/src/modules/runs/migrations/001_runs.sql', factory], ['server/src/modules/factory/stage.ts', buildCode], ['server/src/modules/factory/attempts.test.ts', serverTests], ['server/src/modules/factory/testing/builds.ts', factory], ['server/src/modules/factory/pack.yml', factory], ['server/src/modules/machines/store.ts', factory], ['server/src/modules/factoryish/x.ts', server],
    ['shared/factory.ts', { lanes: ['static', 'cli-unit', 'server', 'runner', 'image', 'factory', 'install'], stories: null }], ['server/Dockerfile', server], ['runner/src/poll.ts', runner],
    ['.railway/railway.ts', image], ['.railway/package.json', image], ['.railway/pg-backup.sh', image],
    ['site/src/worker.ts', site],
    ['docs-site/content/docs/index.mdx', docsSite], ['docs-site/src/page/Shell.tsx', docsSite], ['docs-site/AGENTS.md', docsSite],
  ]) assertSelects([path], want)
})

test('test files keep their own lanes and other changed files keep all of theirs', () => {
  const appTest = 'app/src/design-system/Tag.test.ts'
  const serverTest = 'server/src/modules/factory/attempts.test.ts'
  const ciTest = 'ci/stories.test.mjs'
  const siteTest = 'site/scripts/published.test.mjs'
  assertSelects([appTest], staticOnly)
  assertSelects([ciTest], staticOnly)
  assertSelects([serverTest, 'server/src/ownership.test.ts'], serverTests)
  assertSelects([siteTest, 'site/worker/index.test.mjs', 'site/test/each-part.test.mjs'], siteTests)
  assertSelects([appTest, serverTest, ciTest], { lanes: ['static', 'server', 'runner'], stories: null })
  assertSelects([siteTest, 'site/src/privacy.html'], site)
  assertSelects([siteTest, serverTest], { lanes: ['server', 'runner', 'site'], stories: null })
  assertSelects([appTest, 'app/src/design-system/Tag.tsx'], withDocs(appAffected))
  assertSelects([serverTest, 'server/src/modules/factory/stage.ts'], buildCode)
  assertSelects([serverTest, 'server/src/modules/factory/testing/builds.ts'], factory)
  assertSelects([serverTest, 'server/src/main.ts'], server)
  assertSelects([ciTest, 'ci/run.mjs'], everything)
  assertSelects(['ci/verify/core/drive.ui-test.mjs'], everything)
  assert.deepEqual(landedLanes([appTest, serverTest, ciTest]), everything.lanes)
})

test('the site stack runs the developer command tests alongside the static checks', () => {
  const commands = { lanes: ['static', 'site'], stories: null }
  for (const path of ['ci/dev.mjs', 'ci/dev/core/vite.mjs', 'ci/dev/land.test.mjs', 'ci/dev/find/answer.mjs']) {
    assertSelects([path], commands)
    assertSelects([path, 'server/src/main.ts'], { lanes: ['static', 'server', 'runner', 'site', 'image', 'journeys'], stories: null })
  }
})

test('the runner lane runs whenever the server lane does, and without it only for the page of the app that a runner test reads', () => {
  const page = 'app/src/pages/factory/review/OnlineChecks.tsx'
  for (const path of execFileSync('git', ['ls-files'], { cwd: join(import.meta.dirname, '..'), encoding: 'utf8', maxBuffer: 2 ** 26 }).trim().split('\n')) {
    const { lanes } = changes([path])
    assert.equal(lanes.includes('runner'), lanes.includes('server') || path === page || /^runner\/test\/[^/]+\.test\.mjs$/.test(path), path)
  }
})

test('a runner test file and a journey steps file start only the lanes that read them', () => {
  for (const path of ['runner/test/poll.test.mjs', 'runner/test/builds.test.mjs']) assertSelects([path], runnerTests)
  for (const path of ['ci/verify/journeys/sign-in.steps', 'ci/verify/journeys/move-split.steps']) assertSelects([path], journeySteps)
  assertSelects(['runner/test/poll.test.mjs', 'server/src/ownership.test.ts'], { lanes: ['static', 'server', 'runner', 'install', 'windows'], stories: null })
  assertSelects(['runner/test/poll.test.mjs', 'runner/cli.mjs'], { lanes: ['static', ...runner.lanes], stories: null })
  assertSelects(['ci/verify/journeys/sign-in.steps', 'ci/verify/core/steps.mjs'], everything)
  assertSelects(['runner/test/fake-agents.mjs'], runner)
  assertSelects(['ci/verify/live/check.steps'], everything)
})

test('no lane that a runner test file or a journey steps file leaves out names one', () => {
  const ROOT = join(import.meta.dirname, '..')
  const files = globSync(['server/src/**/*.ts', 'server/scripts/*.mjs', 'site/**/*.{js,mjs,ts}', 'ci/acceptance/**/*.mjs', 'ci/verify/**/*.mjs', 'app/scripts/*.mjs'], { cwd: ROOT, exclude: path => path.includes('node_modules') || path.includes('dist') })
  assert.ok(files.length > 500)
  for (const file of files) {
    const text = readFileSync(join(ROOT, file), 'utf8')
    assert.doesNotMatch(text, /runner\/test\/[\w-]+\.test\.mjs/, file)
    if (file.endsWith('.ui-test.mjs')) assert.doesNotMatch(text, /journeysDir|journeys\/[\w-]+\.steps/, file)
  }
})

test('the workspace address rule the Worker shares with identity also runs the site lane', () => {
  for (const path of ['server/src/modules/identity/address.json', 'server/src/modules/identity/address.ts', 'server/src/modules/identity/testing/address.ts']) {
    assertSelects([path], { lanes: ['server', 'runner', 'site', 'image', 'journeys'], stories: null })
  }
  assertSelects(['server/src/modules/identity/familyTag.ts'], server)
})

test('a change to any file that holds a time the Privacy page states runs the site lane', () => {
  for (const file of TIME_FILES) assert.ok(changes([file]).lanes.includes('site'), file)
  for (const name of ['grants', 'hub-usage', 'on-times', 'tailscale-sign-in']) assertSelects([`server/src/modules/machines/${name}.ts`], { lanes: ['server', 'runner', 'site', 'image', 'journeys', 'factory'], stories: null })
})

test('the docs page that lists the tools of connected agents also runs the server tests, which compare them', () => {
  assertSelects(['docs-site/content/docs/connect-an-agent/levels-and-limits.mdx'], { lanes: ['server', 'runner', 'docs'], stories: null })
})

test('the docs picture the home page shows also runs the site lane, and no other docs file does', () => {
  assert.deepEqual(changes(['docs-site/public/shots/pages-factory--blueprint-approved-light.webp']).lanes.sort(), ['docs', 'site'])
  assertSelects(['docs-site/public/shots/pages--issue-light.webp'], docsSite)
})

test('the routing check the site shares with the docs runs both lanes, and the release tests that read its sentences', () => {
  for (const name of ['ask-wrangler', 'routing']) assertSelects([`docs-site/scripts/${name}.mjs`], { lanes: ['static', 'site', 'docs'], stories: null })
  assertSelects(['docs-site/scripts/check-routing.mjs'], docsSite)
})

test('the lists of fields a run’s prompt reads also run the static lane, where they are checked against the app', () => {
  for (const path of ['runs/promptReads.json', 'documents/promptReads.json']) {
    assertSelects(['server/src/modules/' + path], { lanes: ['static', 'server', 'runner', 'image', 'journeys', 'factory'], stories: null })
  }
  assertSelects(['server/src/modules/runs/context.ts'], factory)
})

test('both sides of a runner’s report also run the static lane, where they are compared', () => {
  for (const file of ['accounts', 'hubs', 'left', 'network', 'own-sources', 'poll', 'sources', 'stays-on']) {
    assertSelects([`server/src/modules/machines/${file}.ts`], { lanes: ['static', 'server', 'runner', 'image', 'journeys', 'factory'], stories: null })
  }
  for (const path of ['runner/report.mjs', 'runner/test/whole-report.mjs']) {
    assertSelects([path], { lanes: ['static', 'server', 'runner', 'site', 'journeys', 'factory', 'install', 'windows'], stories: null })
  }
})

test('the example rows that Home and the server agree on also run the static lane, where the app reads them', () => {
  assertSelects(['server/src/modules/factory/testing/homeCases.json'], { lanes: ['static', 'server', 'runner', 'image', 'journeys', 'factory'], stories: null })
})

test('the chart values and page text rules the export shares with the app run both the server and the app lanes', () => {
  for (const path of ['chartValues.json', 'docxText.ts', 'documentLanguage.ts'].flatMap(f => ['server/src/modules/documents/' + f, 'app/src/pages/workspace/documents/' + f])) {
    assertSelects([path], { lanes: ['static', 'ui', 'stories', 'parity', 'cli-unit', 'server', 'runner', 'site', 'image', 'journeys'], stories: 'affected' })
  }
  assertSelects(['server/src/modules/documents/chartValues.ts'], server)
  assertSelects(['app/src/pages/workspace/documents/Deck.jsx'], app)
  assertSelects(['app/src/pages/factory/review/OnlineChecks.tsx'], { lanes: ['static', 'ui', 'stories', 'parity', 'cli-unit', 'runner', 'site', 'journeys'], stories: 'affected' })
})

test('the counting rule the project history shares with the app runs both the server and the app lanes', () => {
  for (const path of ['server/src/modules/workspace/countedAs.ts', 'app/src/pages/workspace/countedAs.ts']) {
    assertSelects([path], { lanes: ['static', 'ui', 'stories', 'parity', 'cli-unit', 'server', 'runner', 'site', 'image', 'journeys'], stories: 'affected' })
  }
})

test('the list of Office tools also runs the lanes of the app that holds its copy', () => {
  assertSelects(['server/src/modules/documents/tools.json'], { lanes: ['static', 'ui', 'stories', 'parity', 'cli-unit', 'server', 'runner', 'site', 'image', 'journeys'], stories: 'affected' })
})

test('a change only under server/, runner/, .railway/ or site/ runs only its own lanes, its package files included', () => {
  for (const path of ['server/src/modules/runs/pack.yml', 'server/src/modules/runs/pack_todo.yml']) assertSelects([path], factory)
  assertSelects(['server/AGENTS.md'], nothing)
  for (const path of ['server/package.json', 'server/bun.lock', 'server/scripts/ran.mjs']) assertSelects([path], server)
  for (const path of ['server/scripts/parts.mjs', 'server/scripts/seconds.json', 'server/scripts/test.mjs']) assertSelects([path], { lanes: ['static', 'server', 'runner', 'image', 'journeys'], stories: null })
  assertSelects(['runner/package.json'], { lanes: ['static', ...runner.lanes], stories: null })
  assertSelects(['runner/bun.lock'], runner)
  assertSelects(['runner/install/check.mjs'], { lanes: ['static', ...runner.lanes], stories: null })
  for (const path of ['.railway/package.json', '.railway/bun.lock']) assertSelects([path], image)
  for (const path of ['site/package.json', 'site/scripts/check-browser.mjs']) assertSelects([path], { lanes: ['static', 'site', 'journeys'], stories: null })
  for (const path of ['site/scripts/published.test.mjs', 'site/scripts/times.test.mjs', 'site/worker/index.test.mjs', 'site/test/each-part.test.mjs']) assertSelects([path], siteTests)
  assertSelects(['site/bun.lock'], site)
  for (const path of ['docs-site/package.json', 'docs-site/bun.lock']) assertSelects([path], docsSite)
  assertSelects(['site/README.md'], nothing)
  assertSelects(['server/src/main.ts', 'site/src/worker.ts'], { lanes: ['server', 'runner', 'site', 'image', 'journeys'], stories: null })
  assertSelects(['server/src/main.ts', 'cli/check.js'], { lanes: ['cli-unit', 'cli', 'server', 'runner', 'image', 'journeys'], stories: null })
  assertSelects(['runner/src/poll.ts', '.railway/railway.ts'], { lanes: ['server', 'runner', 'site', 'image', 'journeys', 'factory', 'install', 'windows'], stories: null })
  assertSelects(['server/src/main.ts', 'app/package.json'], { lanes: everything.lanes.filter(lane => lane !== 'factory'), stories: 'all' })
})

test('the shared types run both type checks and the image, and no browser lane', () => {
  for (const path of ['shared/synced.ts', 'shared/pack.yml']) assertSelects([path], { lanes: ['static', 'cli-unit', 'server', 'runner', 'image'], stories: null })
})

test('a pull request that changes only the prompt of a build tries it with the real program', () => {
  assertSelects(['server/src/modules/factory/prompt.ts'], buildCode)
  assertSelects(['shared/factory.ts'], { lanes: ['static', 'cli-unit', 'server', 'runner', 'image', 'factory', 'install'], stories: null })
  for (const path of ['server/src/modules/machines/poll.ts', 'server/src/modules/runs/states.ts', 'server/src/modules/documents/index.ts']) assert.ok(!changes([path]).lanes.includes('install'), path)
})

test('a file outside app/ that an app test reads starts the static lane', () => {
  for (const path of readsOutsideApp(join(import.meta.dirname, '..')).keys()) assert.ok(changes([path]).lanes.includes('static'), path)
  assertSelects(['server/src/modules/factory/changes.ts'], { lanes: ['static', ...buildCode.lanes], stories: null })
})

test('main runs every lane, and the costly ones when what they check changed since its last green run', () => {
  assert.deepEqual(landedLanes(['server/src/modules/factory/prompt.ts', 'docs/a.md']), [...everything.lanes, 'install'])
  assert.deepEqual(landedLanes(['runner/cli.mjs']), [...everything.lanes, 'install', 'windows'])
  assert.deepEqual(landedLanes(['docs/a.md', 'app/src/App.jsx']), everything.lanes)
  assert.deepEqual(landedLanes(null), [...everything.lanes, 'install', 'windows'])
})

test('the install and windows lanes run on costly machines, so only what they check and the CI workflow select them', () => {
  assertSelects(['runner/install/install.sh'], runner)
  assertSelects(['.github/workflows/ci.yml'], { lanes: [...everything.lanes, 'install', 'windows'], stories: 'all' })
  assertSelects(['.github/workflows/ci.yml', 'app/src/App.jsx'], { lanes: [...everything.lanes, 'install', 'windows'], stories: 'all' })
  for (const path of ['.github/workflows/red-main.yml', '.github/workflows/shaky.yml', '.github/workflows/metrics.yml', '.github/workflows/description.yml', '.github/workflows/live.yml', '.github/workflows/nx-fresh.yml', '.github/workflows/runner-release.yml', '.github/workflows/audit.yml', '.github/workflows/codex.yml']) {
    assertSelects([path], staticOnly)
  }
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

test('the docs lane runs for docs-site/, the design system the docs render and the app install, and never for a server-only change', () => {
  for (const path of ['docs-site/content/learn/index.mdx', 'docs-site/scripts/build.mjs', 'app/src/design-system/components/Button.tsx', 'app/src/design-system/tokens/tokens.css', 'app/package.json', 'app/bun.lock']) {
    assert.ok(changes([path]).lanes.includes('docs'), path)
  }
  for (const path of ['server/src/main.ts', 'server/src/modules/runs/states.ts', 'site/src/worker.ts', 'app/src/pages/org/Views.tsx', 'app/src/shell/Shell.jsx', 'runner/src/poll.ts', 'docs/a.md']) {
    assert.ok(!changes([path]).lanes.includes('docs'), path)
  }
  for (const lane of ['site', 'journeys', 'server', 'runner', 'image', 'static']) assert.ok(!changes(['docs-site/content/docs/index.mdx']).lanes.includes(lane), lane)
})

test('the nx-cache service runs only the static lane, never a deploy lane', () => {
  for (const path of ['services/nx-cache/src/worker.mjs', 'services/nx-cache/wrangler.jsonc']) assertSelects([path], staticOnly)
  assertSelects(['services/nx-cache/README.md'], nothing)
  for (const path of ['services/nx-cache/src/worker.test.mjs', 'services/nx-cache/package.json']) assertSelects([path], staticOnly)
  for (const path of ['services/nx-cache/src/worker.mjs', 'services/nx-cache/package.json']) {
    for (const lane of ['site', 'server', 'runner', 'image', 'journeys', 'install', 'windows']) assert.ok(!changes([path]).lanes.includes(lane), `${path} ${lane}`)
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
  assertSelects(['app/.storybook/notes.md'], nothing)
  assertSelects(['app/.storybook/main.js'], appEverything)
  assertSelects(['ci/acceptance.mjs'], staticOnly)
  assertSelects(['ci/smoke.mjs'], smoke)
})

test('anything the map cannot place runs everything and says why', () => {
  for (const path of ['.github/workflows/unknown.yml', '.github/actions/setup-app/action.yml', '.node-version', '.bun-version']) {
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
  assertSelects(['docs/a.md', 'cli/check.js'], cli)
  assertSelects(['cli/check.js', 'app/src/pages/org/Views.tsx'], appAffected)
  assertSelects(['app/src/pages/org/Views.tsx', 'cli/check.js'], appAffected)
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
    for (const file of ['changes.mjs', 'checked.mjs', 'fail-artifacts.mjs', 'failing-lines.mjs', 'quick.mjs', 'parse.mjs', 'run.mjs', 'comments.mjs', 'diff.mjs', 'checks.mjs', 'clean-files.mjs', 'stories.mjs', 'tests.mjs', 'journeys-lane.mjs', 'static-lane.mjs', 'site-lane.mjs', 'docs-lane.mjs', 'factory-lane.mjs', 'shaky.mjs', 'products.mjs']) cpSync(join(import.meta.dirname, file), join(dir, 'ci', file))
    cpSync(join(import.meta.dirname, 'remote'), join(dir, 'ci/remote'), { recursive: true })
    cpSync(join(import.meta.dirname, 'proof'), join(dir, 'ci/proof'), { recursive: true })
    for (const file of ['annotate.mjs', 'roles.mjs']) cpSync(join(import.meta.dirname, 'verify/core', file), join(dir, 'ci/verify/core', file))
    cpSync(join(import.meta.dirname, '..', LIST), join(dir, LIST))
    mkdirSync(join(dir, 'app/scripts'), { recursive: true })
    cpSync(join(import.meta.dirname, '../app/scripts/heavy-slot.mjs'), join(dir, 'app/scripts/heavy-slot.mjs'))
    cpSync(join(import.meta.dirname, '../app/scripts/retry-once.mjs'), join(dir, 'app/scripts/retry-once.mjs'))
    cpSync(join(import.meta.dirname, '../app/scripts/a11y-width.mjs'), join(dir, 'app/scripts/a11y-width.mjs'))
    cpSync(join(import.meta.dirname, 'verify/journeys'), join(dir, 'ci/verify/journeys'), { recursive: true })
    symlinkSync(join(import.meta.dirname, '../app/node_modules'), join(dir, 'app/node_modules'))
    writeFileSync(join(dir, '.gitignore'), 'node_modules\n')
    git('init', '-q')
    git('add', '.')
    git('commit', '-qm', 'ci')
    const first = JSON.parse(run('--json'))
    assert.deepEqual(first.lanes, everything.lanes)
    assert.equal(first.stories, 'all')
    assert.deepEqual(first.shards, { stories: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36], parity: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30] })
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
    assert.equal(out.split('\n').at(-2), 'Skipped for this change: static, ui, stories:all, parity, cli-unit, cli, server, runner, site, docs, image, journeys, factory. Main runs every lane after merge, but install and windows only when what they check changed.')
    assert.match(out.split('\n').at(-1), /^Passed as run [0-9a-f]{12}\. Land it without checking again: node ci\/dev\.mjs land --checked [0-9a-f]{12}$/)
    const summary = readFileSync(summaryFile, 'utf8')
    assert.match(summary, /\| Step \| Status \| Duration \|/)
    assert.match(summary, /\| `comments` \| pass \|/)

    mkdirSync(join(dir, 'cli'))
    writeFileSync(join(dir, 'cli/x.js'), '')
    assert.equal(run('--json'), `{"lanes":["cli-unit","cli"],"stories":null,"shards":{"stories":[1],"parity":[1]},"static":["checks"],"journeys":${J},"server":${SERVER},"selection":null,"tests":{"tests":[],"why":[]}}`)
    mkdirSync(join(dir, 'server'), { recursive: true })
    writeFileSync(join(dir, 'server/bun.lock'), '{}')
    assert.equal(run('--json'), `{"lanes":["cli-unit","cli","server","runner","image","journeys"],"stories":null,"shards":{"stories":[1],"parity":[1]},"static":["checks"],"journeys":${J},"server":${SERVER},"selection":null,"tests":{"tests":[],"why":[]}}`)
    git('add', '.')
    git('commit', '-qm', 'cli-server')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    writeFileSync(join(dir, 'ci/verify/journeys/inbox.steps'), readFileSync(join(dir, 'ci/verify/journeys/inbox.steps'), 'utf8') + 'note inbox\n')
    const steps = JSON.parse(run('--json'))
    assert.deepEqual(steps.lanes, ['static', 'journeys'])
    assert.deepEqual(steps.journeys, ['group-6'])
    writeFileSync(join(dir, 'ci/verify/journeys/sign-in.steps'), readFileSync(join(dir, 'ci/verify/journeys/sign-in.steps'), 'utf8') + 'note sign-in\n')
    assert.deepEqual(JSON.parse(run('--json')).journeys, ['group-2', 'group-6'])
    writeFileSync(join(dir, 'server/bun.lock'), '{"changed":true}')
    assert.deepEqual(JSON.parse(run('--json')).journeys, Object.keys(GROUPS))
    for (const path of ['runner/cli.mjs', 'server/src/modules/runs/store.ts', 'server/src/one.test.ts', 'ci/run.mjs']) {
      mkdirSync(join(dir, path, '..'), { recursive: true })
      const kept = existsSync(join(dir, path)) ? readFileSync(join(dir, path), 'utf8') : null
      git('add', '.')
      git('commit', '-qm', 'before', '--allow-empty')
      git('update-ref', 'refs/remotes/origin/main', 'HEAD')
      writeFileSync(join(dir, path), `${kept ?? ''}\n`)
      const { lanes, server } = JSON.parse(run('--json'))
      assert.ok(lanes.includes('server'), path)
      assert.deepEqual(server, JSON.parse(SERVER), path)
    }
    const landed = JSON.parse(execFileSync(process.execPath, [join(dir, 'ci/run.mjs'), 'all', '--since', 'HEAD', '--json'], { cwd: tmpdir(), env: envWithoutGitHookVars, encoding: 'utf8' }))
    assert.ok(landed.lanes.includes('server'))
    assert.deepEqual(landed.server, JSON.parse(SERVER))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('run.mjs prints what a running step had kept, with the name of the step, when it is stopped from outside', { timeout: 60_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-ci-stop-'))
  const pidFile = join(dir, 'pid')
  t.after(() => {
    if (existsSync(pidFile)) {
      try {
        process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL')
      } catch {}
    }
    rmSync(dir, { recursive: true, force: true })
  })
  cpSync(import.meta.dirname, join(dir, 'ci'), { recursive: true })
  cpSync(join(import.meta.dirname, '../app/scripts'), join(dir, 'app/scripts'), { recursive: true })
  cpSync(join(import.meta.dirname, '..', LIST), join(dir, LIST))
  mkdirSync(join(dir, 'runner/node_modules'), { recursive: true })
  writeFileSync(join(dir, 'ci/runner-tests.mjs'), "import { writeFileSync } from 'node:fs'\nconsole.log('kept line one')\nconsole.log('kept line two')\nsetTimeout(() => writeFileSync('pid', String(process.pid)), 300)\nsetInterval(() => {}, 1000)\n")
  const script = join(dir, 'step.sh')
  writeFileSync(script, `exec "${process.execPath}" ci/run.mjs runner --shard 1/1\n`)
  for (const signal of ['SIGINT', 'SIGTERM']) {
    rmSync(pidFile, { force: true })
    const child = spawn('bash', ['-e', script], { cwd: dir, env: { ...process.env, CI: '1', GITHUB_WORKFLOW: '', GITHUB_STEP_SUMMARY: '' }, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', chunk => { out += chunk })
    child.stderr.on('data', chunk => { out += chunk })
    const closed = once(child, 'close')
    for (let i = 0; i < 200 && !existsSync(pidFile) && child.exitCode === null; i++) await sleep(50)
    assert.ok(existsSync(pidFile), out)
    child.kill(signal)
    assert.deepEqual(await closed, [null, signal])
    process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL')
    assert.ok(out.endsWith(`stop  runner:test  still ran when ${signal} came. What it had printed:\n    kept line one\n    kept line two\n`), out)
  }
})

test('every step of the ci workflow that runs a lane on Linux or macOS is run.mjs itself, because GitHub signals only the first process of a step', () => {
  const workflow = readFileSync(join(import.meta.dirname, '../.github/workflows/ci.yml'), 'utf8')
  const steps = workflow.match(/run: .*\bci\/run\.mjs .*/g)
  assert.ok(steps.length > 10)
  for (const step of steps) assert.match(step, step.includes('run.mjs windows ') ? /^run: node ci/ : /^run: exec node ci/)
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
    [['server:static', '--json'], '{"lanes":["server"],"stories":null}'],
    [['server', '--shard', '2/5', '--json'], '{"lanes":["server"],"stories":null}'],
    [['runner', '--json'], '{"lanes":["runner"],"stories":null}'],
    [['site', '--json'], '{"lanes":["site"],"stories":null}'],
    [['image', '--json'], '{"lanes":["image"],"stories":null}'],
    [['static', '--fresh', '--json'], '{"lanes":["static"],"stories":null}'],
    [['all', '--json'], `{"lanes":["static","ui","stories","parity","cli-unit","cli","server","runner","site","docs","image","journeys","factory"],"stories":"all","shards":{"stories":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36],"parity":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30]},"static":["checks","tests","dev-tests","move-tests"],"journeys":${J},"server":${SERVER},"selection":{"all":true,"reason":"every push to main and node ci/run.mjs all run every story"},"tests":{"tests":"all","why":[]}}`],
  ]) {
    const r = run(...args)
    assert.deepEqual([r.status, r.stdout.trim()], [0, want], args.join(' '))
  }
  for (const args of [
    ['ui', '--shard', '1/2'], ['server', '--shard', '6/5'], ['server:static', '--shard', '1/5'], ['server', 'src/migrate.test.ts', '--shard', '1/5'], ['stories', '--shard', '0/4'], ['stories', '--shard', '5/4'], ['stories', '--shard', 'x'],
    ['storybook', '--no-build'], ['static', '--full'], ['changed', '--bogus'],
  ]) {
    const r = run(...args, '--json')
    assert.deepEqual([r.status, r.stdout], [2, ''], args.join(' '))
    assert.match(r.stderr, /^Usage: node ci\/run\.mjs /, args.join(' '))
  }
  for (const args of [['journeys', '--only', 'no-such-journey'], ['factory', '--only', 'no-such-group'], ['journeys', '--only', 'pages-*'], ['ui', '--only', 'acceptance'], ['static', '--only', 'no-such-part'], ['site', '--only', 'no-such-part']]) {
    const r = run(...args)
    assert.deepEqual([r.status, r.stdout], [2, ''], args.join(' '))
  }
})

test('the guide jobs run for every app script the guide imports, directly or through another one', () => {
  const ROOT = join(import.meta.dirname, '..')
  const found = new Set()
  const follow = file => {
    for (const [, name] of readFileSync(join(ROOT, file), 'utf8').matchAll(/from '(\.[^']+\.mjs)'/g)) {
      const path = join(file, '..', name)
      if (!path.startsWith('app/scripts/') || found.has(path)) continue
      found.add(path)
      follow(path)
    }
  }
  for (const file of globSync('docs-site/scripts/*.mjs', { cwd: ROOT })) follow(file)
  assert.deepEqual([...found].sort(), ['app/scripts/chrome.mjs', 'app/scripts/heavy-slot.mjs', 'app/scripts/page-request.mjs'])
  for (const path of found) assertSelects([path], withDocs(appEverything))
})
