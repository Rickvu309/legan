import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const isRunnerTest = p => /^runner\/test\/[^/]+\.test\.mjs$/.test(p)

const APP_BASE_LANES = ['static', 'ui', 'stories', 'parity', 'cli-unit']
const BROWSER_LANES = [...APP_BASE_LANES, 'cli']
export const LANES = [...BROWSER_LANES, 'server', 'runner', 'site', 'docs', 'image', 'journeys', 'factory']
export const OPT_IN_LANES = ['install', 'windows']
const ALL_LANES = [...LANES, ...OPT_IN_LANES]
export const SERVER_PARTS = 12
const serverScript = name => 'server/scripts/' + name
export const SERVER_TIMES = serverScript('seconds.json')
const serverTestScripts = [serverScript('parts.mjs'), SERVER_TIMES, serverScript('test.mjs')]
export const PAGES_STORIES = '^(pages|checks)-|--docs$'

const appEverything = { lanes: [...BROWSER_LANES, 'site', 'journeys'], stories: 'all' }
const everything = { lanes: LANES, stories: 'all' }
const appAffected = { lanes: [...BROWSER_LANES, 'site', 'journeys'], stories: 'affected' }
const withDocs = selects => ({ ...selects, lanes: [...selects.lanes, 'docs'] })
const nothing = { lanes: [], stories: null }

const REGISTRY = join(import.meta.dirname, 'nx/projects.json')
const NEW_PACKAGE = /^(apps|packages|services)\/[^/]+$/
const NX = join(import.meta.dirname, '../nx.json')
export const appTestReads = existsSync(NX) ? JSON.parse(readFileSync(NX, 'utf8')).namedInputs.appTestReads.map(p => p.replace('{workspaceRoot}/', '')) : []
export const staticRoots = projects => projects.filter(p => NEW_PACKAGE.test(p.root) && (p.tags ?? []).includes('lane:static')).map(p => p.root)
const STATIC_ROOTS = staticRoots(existsSync(REGISTRY) ? JSON.parse(readFileSync(REGISTRY, 'utf8')).projects : [])

const ROWS = [
  { name: 'workflow docs', match: p => /^\.github\/(actions|workflows)\/.*\.md$/.test(p), selects: { lanes: ['static'], stories: null } },
  { name: 'docs', match: p => p.endsWith('.md') && !p.startsWith('docs-site/') && !p.startsWith('app/src/'), selects: nothing },
  {
    name: 'product list',
    match: p => p === 'server/src/platform/products.json',
    selects: { lanes: [...APP_BASE_LANES, 'server', 'runner', 'site', 'docs', 'image', 'journeys'], stories: 'affected' },
  },
  { name: 'product list copy', match: p => p === 'site/products.js', selects: { lanes: ['static', 'site', 'journeys'], stories: null } },
  { name: 'product list docs copy', match: p => p === 'docs-site/src/products.mjs', selects: { lanes: ['static', 'docs'], stories: null } },
  {
    name: 'workspace address',
    match: p => /^server\/src\/(platform\/days\.json|modules\/(identity\/(address\.json|(testing\/)?address\.ts|(codes|handover|index|invitations|secrets|session)\.ts)|channels\/limits\.ts|machines\/days\.json))$/.test(p),
    selects: { lanes: ['server', 'runner', 'site', 'image', 'journeys'], stories: null },
  },
  {
    name: 'rows Home and the server agree on',
    match: p => p === 'server/src/modules/factory/testing/homeCases.json',
    selects: { lanes: ['static', 'server', 'runner', 'image', 'journeys', 'factory'], stories: null },
  },
  {
    name: 'document rules the export shares with the app',
    match: p => ['chartValues.json', 'docxText.ts', 'documentLanguage.ts'].some(f => p === 'server/src/modules/documents/' + f || p === 'app/src/pages/workspace/documents/' + f),
    selects: { lanes: [...APP_BASE_LANES, 'server', 'runner', 'site', 'image', 'journeys'], stories: 'affected' },
  },
  {
    name: 'the counting rule the project history shares with the app',
    match: p => ['server/src/modules/workspace/countedAs.ts', 'app/src/pages/workspace/countedAs.ts'].includes(p),
    selects: { lanes: [...APP_BASE_LANES, 'server', 'runner', 'site', 'image', 'journeys'], stories: 'affected' },
  },
  {
    name: 'office tools',
    match: p => p === 'server/src/modules/documents/tools.json',
    selects: { lanes: [...APP_BASE_LANES, 'server', 'runner', 'site', 'image', 'journeys'], stories: 'affected' },
  },
  {
    name: 'prompt reads',
    match: p => p === 'server/src/modules/runs/promptReads.json' || p === 'server/src/modules/documents/promptReads.json',
    selects: { lanes: ['static', 'server', 'runner', 'image', 'journeys', 'factory'], stories: null },
  },
  { name: 'server tests', match: p => p.startsWith('server/src/') && p.endsWith('.test.ts'), selects: { lanes: ['server', 'runner'], stories: null } },
  { name: 'build code', match: p => /^server\/src\/modules\/factory\/(?!testing\/)(?!.*\.test\.ts$).*\.ts$/.test(p), selects: { lanes: ['server', 'runner', 'image', 'journeys', 'factory', 'install'], stories: null } },
  { name: 'build permissions, hub counts, the times a computer was on, the link to sign in to Tailscale and a plan for a hub, whose times the Privacy page states', match: p => /^server\/src\/modules\/machines\/(grants|hub-usage|on-times|tailscale-sign-in|hub-plan)\.ts$/.test(p), selects: { lanes: ['server', 'runner', 'site', 'image', 'journeys', 'factory'], stories: null } },
  {
    name: 'the readers of a runner’s report',
    match: p => /^server\/src\/modules\/machines\/(accounts|hub-uses|hubs|left|network|own-sources|poll|sources|stays-on)\.ts$/.test(p),
    selects: { lanes: ['static', 'server', 'runner', 'image', 'journeys', 'factory'], stories: null },
  },
  { name: 'factory server', match: p => /^server\/src\/modules\/(factory|runs|machines)\//.test(p), selects: { lanes: ['server', 'runner', 'image', 'journeys', 'factory'], stories: null } },
  { name: 'the parts of the server tests', match: p => serverTestScripts.includes(p), selects: { lanes: ['static', 'server', 'runner', 'image', 'journeys'], stories: null } },
  { name: 'the records of connected agents, whose times the Privacy page states', match: p => /^server\/src\/modules\/mcp\/(log|served|tools\/undo)\.ts$/.test(p), selects: { lanes: ['server', 'runner', 'site', 'image', 'journeys'], stories: null } },
  { name: 'addresses the server accepts', match: p => p === 'server/src/platform/config.ts', selects: { lanes: ['server', 'runner', 'site', 'image', 'journeys'], stories: null } },
  { name: 'server', match: p => p.startsWith('server/'), selects: { lanes: ['server', 'runner', 'image', 'journeys'], stories: null } },
  { name: 'factory types', match: p => p === 'shared/factory.ts', selects: { lanes: ['static', 'cli-unit', 'server', 'runner', 'image', 'factory', 'install'], stories: null } },
  { name: 'shared types', match: p => p.startsWith('shared/'), selects: { lanes: ['static', 'cli-unit', 'server', 'runner', 'image'], stories: null } },
  { name: 'runner tests', match: isRunnerTest, selects: { lanes: ['static', 'runner', 'install', 'windows'], stories: null } },
  {
    name: 'the fields of a runner’s report',
    match: p => p === 'runner/report.mjs' || p === 'runner/test/whole-report.mjs',
    selects: { lanes: ['static', 'server', 'runner', 'site', 'journeys', 'factory', 'install', 'windows'], stories: null },
  },
  { name: 'the test script of the runner', match: p => p === 'runner/package.json', selects: { lanes: ['static', 'server', 'runner', 'site', 'journeys', 'factory', 'install', 'windows'], stories: null } },
  { name: 'the parts of the install check', match: p => p === 'runner/install/check.mjs', selects: { lanes: ['static', 'server', 'runner', 'site', 'journeys', 'factory', 'install', 'windows'], stories: null } },
  { name: 'runner', match: p => p.startsWith('runner/'), selects: { lanes: ['server', 'runner', 'site', 'journeys', 'factory', 'install', 'windows'], stories: null } },
  { name: 'ci workflow', match: p => p === '.github/workflows/ci.yml', selects: { lanes: ALL_LANES, stories: 'all' } },
  { name: 'remote workflow', match: p => p === '.github/workflows/remote.yml', selects: { lanes: ['static'], stories: null } },
  { name: 'auxiliary workflows', match: p => /^\.github\/workflows\/(audit|codex|description|live|metrics|nx-fresh|red-main|runner-release|shaky)\.yml$/.test(p), selects: { lanes: ['static'], stories: null } },
  { name: 'railway', match: p => p.startsWith('.railway/'), selects: { lanes: ['image'], stories: null } },
  { name: 'the check of the site', match: p => p === 'site/package.json' || p === 'site/scripts/check-browser.mjs', selects: { lanes: ['static', 'site', 'journeys'], stories: null } },
  { name: 'site tests', match: p => /^site\/(?:worker|scripts|test)\/[^/]+\.test\.mjs$/.test(p), selects: { lanes: ['site'], stories: null } },
  { name: 'site', match: p => p.startsWith('site/'), selects: { lanes: ['site', 'journeys'], stories: null } },
  { name: 'the picture of the home page', match: p => p === 'docs-site/public/shots/pages-factory--blueprint-approved-light.webp', selects: { lanes: ['docs', 'site'], stories: null } },
  { name: 'the routing check of both sites', match: p => ['docs-site/scripts/ask-wrangler.mjs', 'docs-site/scripts/routing.mjs'].includes(p), selects: { lanes: ['static', 'docs', 'site'], stories: null } },
  { name: 'the page that lists the tools of connected agents', match: p => /^docs-site\/content\/docs\/connect-an-agent\/levels-and-limits\.mdx$/.test(p), selects: { lanes: ['server', 'runner', 'docs'], stories: null } },
  { name: 'docs site', match: p => p.startsWith('docs-site/'), selects: { lanes: ['docs'], stories: null } },
  ...STATIC_ROOTS.map(root => ({ name: `${root} package`, match: p => p.startsWith(root + '/'), selects: { lanes: ['static'], stories: null } })),
  { name: 'app package file', match: p => p === 'app/package.json' || p === 'app/bun.lock', selects: withDocs(appEverything) },
  { name: 'package file', match: p => /(^|\/)(package\.json|bun\.lock)$/.test(p), selects: everything },
  {
    name: 'ci acceptance',
    match: p => p === 'ci/acceptance.mjs' || p === 'ci/acceptance.test.mjs',
    selects: { lanes: ['static'], stories: null },
  },
  {
    name: 'ci acceptance stand-ins',
    match: p => p.startsWith('ci/acceptance/'),
    selects: { lanes: ['static', 'journeys', 'factory'], stories: null },
  },
  {
    name: 'ci smoke',
    match: p => p === 'ci/smoke.mjs' || p === 'ci/smoke.test.mjs' || p === 'ci/local-site.mjs',
    selects: { lanes: ['static', 'image'], stories: null },
  },
  { name: 'journey steps', match: p => /^ci\/verify\/journeys\/[^/]+\.steps$/.test(p), selects: { lanes: ['static', 'journeys'], stories: null } },
  { name: 'developer commands', match: p => p === 'ci/dev.mjs' || (p.startsWith('ci/dev/') && p.endsWith('.mjs')) || /^ci\/(?:pr-body|title)\.mjs$/.test(p), selects: { lanes: ['static', 'site'], stories: null } },
  {
    name: 'ci tools',
    match: p => /^ci\/(metrics|recheck|culprit|not-yours|outcome|ops)\.mjs$/.test(p) || /^ci\/(outcome|evals|ops)\//.test(p),
    selects: { lanes: ['static'], stories: null },
  },
  { name: 'ci tests', match: p => p.startsWith('ci/') && p.endsWith('.test.mjs'), selects: { lanes: ['static'], stories: null } },
  { name: 'ci', match: p => p.startsWith('ci/'), selects: everything },
  { name: 'Storybook config', match: p => p.startsWith('app/.storybook/'), selects: appEverything },
  { name: 'agent skills', match: p => p.startsWith('.agents/') || p.startsWith('.claude/'), selects: { lanes: ['static'], stories: null } },
  { name: 'lint config', match: p => p === 'app/oxlint.config.ts' || p === 'app/lint/outtrue-baseline.json', selects: { lanes: ['static'], stories: null } },
  {
    name: 'pack config',
    match: p => /(^|\/)pack(_todo)?\.yml$/.test(p),
    selects: { lanes: ['static', 'cli-unit'], stories: null },
  },
  {
    name: 'root pack config',
    match: p => p === 'packwerk.yml',
    selects: { lanes: ['static', 'cli-unit', 'server', 'runner'], stories: null },
  },
  { name: 'cli', match: p => p.startsWith('cli/'), selects: { lanes: ['cli-unit', 'cli'], stories: null } },
  { name: 'app contract tests', match: p => p.startsWith('app/src/') && p.endsWith('.test.ts'), selects: { lanes: ['static'], stories: null } },
  { name: 'design system', match: p => p.startsWith('app/src/design-system/'), selects: withDocs(appAffected) },
  { name: 'seed data', match: p => p.startsWith('app/src/data/') || p === 'app/src/demoRows.ts', selects: appAffected },
  { name: 'Vite config', match: p => p === 'app/vite.config.js', selects: appEverything },
  { name: 'app shell', match: p => p.startsWith('app/src/shell/'), selects: appAffected },
  { name: 'the review page that a runner test reads', match: p => p === 'app/src/pages/factory/review/OnlineChecks.tsx', selects: { lanes: [...APP_BASE_LANES, 'runner', 'site', 'journeys'], stories: 'affected' } },
  {
    name: 'app',
    match: p => /^app\/src\/(pages|lib)\//.test(p) || /^app\/src\/App\.[jt]sx$/.test(p),
    selects: { lanes: [...APP_BASE_LANES, 'site', 'journeys'], stories: 'affected' },
  },
  { name: 'bundle budget check', match: p => /^app\/scripts\/check-bundle\.mjs$/.test(p), selects: { lanes: ['static', 'site'], stories: null } },
  { name: 'app static checks', match: p => /^app\/scripts\/(check-tokens|check-icons|check-harness|token-contract)\.mjs$/.test(p), selects: { lanes: ['static'], stories: null } },
  { name: 'app scripts the guide uses', match: p => ['chrome.mjs', 'heavy-slot.mjs', 'page-request.mjs'].some(f => p === 'app/scripts/' + f), selects: withDocs(appEverything) },
  { name: 'app scripts', match: p => p.startsWith('app/scripts/') && !p.startsWith('app/scripts/flows/'), selects: appEverything },
  { name: 'app other', match: p => p.startsWith('app/'), selects: appAffected },
]

export function storiesReason(paths) {
  for (const path of paths ?? []) {
    const row = ROWS.find(r => r.match(path))
    if (!row) return `${path} matches no row`
    if (row.selects.stories === 'all') return `${path} matches the ${row.name} row`
  }
  return null
}

export function landedLanes(paths) {
  const picked = paths ? changes(paths).lanes : OPT_IN_LANES
  return [...LANES, ...OPT_IN_LANES.filter(lane => picked.includes(lane))]
}

export function changes(paths) {
  if (!paths) return { ...everything, reason: 'could not read the diff' }
  const picked = []
  let reason = null
  for (const path of paths) {
    const row = ROWS.find(r => r.match(path))
    if (!row) reason ??= `${path} matches no row`
    else if (row.selects === everything) reason ??= `${path} matches the ${row.name} row`
    else picked.push(row.selects)
    if (appTestReads.includes(path)) picked.push({ lanes: ['static'], stories: null })
  }
  if (reason) return { lanes: [...LANES, ...OPT_IN_LANES.filter(lane => picked.some(s => s.lanes.includes(lane)))], stories: 'all', reason }
  return {
    lanes: ALL_LANES.filter(lane => picked.some(s => s.lanes.includes(lane))),
    stories: picked.some(s => s.stories === 'all') ? 'all' : picked.some(s => s.stories === 'affected') ? 'affected' : null,
    reason: null,
  }
}
