const BROWSER_LANES = ['static', 'ui', 'stories', 'a11y', 'parity', 'cli']
export const LANES = [...BROWSER_LANES, 'server', 'site', 'image']
export const OPT_IN_LANES = ['install', 'windows']
const ALL_LANES = [...LANES, ...OPT_IN_LANES]
export const PAGES_STORIES = '^(pages|checks)-|--docs$'

const everything = { lanes: LANES, stories: 'all' }
const nothing = { lanes: [], stories: null }

const ROWS = [
  {
    name: 'workspace address',
    match: p => p === 'server/src/modules/identity/address.json' || p === 'server/src/modules/identity/address.ts',
    selects: { lanes: ['server', 'site', 'image'], stories: null },
  },
  { name: 'server', match: p => p.startsWith('server/'), selects: { lanes: ['server', 'image'], stories: null } },
  { name: 'runner', match: p => p.startsWith('runner/'), selects: { lanes: ['server', 'site', 'install', 'windows'], stories: null } },
  { name: 'ci workflow', match: p => p === '.github/workflows/ci.yml', selects: { lanes: ALL_LANES, stories: 'all' } },
  { name: 'railway', match: p => p.startsWith('.railway/'), selects: { lanes: ['image'], stories: null } },
  { name: 'site', match: p => p.startsWith('site/'), selects: { lanes: ['site'], stories: null } },
  { name: 'package file', match: p => /(^|\/)package(-lock)?\.json$/.test(p), selects: everything },
  { name: 'ci', match: p => p.startsWith('ci/'), selects: everything },
  { name: 'Storybook config', match: p => p.startsWith('app/.storybook/'), selects: everything },
  { name: 'docs', match: p => p.endsWith('.md') && !p.startsWith('app/src/'), selects: nothing },
  { name: 'lint config', match: p => p === 'app/oxlint.config.ts' || p === 'app/lint/outtrue-baseline.json', selects: { lanes: ['static'], stories: null } },
  {
    name: 'pack config',
    match: p => /(^|\/)pack(_todo)?\.yml$/.test(p),
    selects: { lanes: ['static', 'cli'], stories: null },
  },
  {
    name: 'root pack config',
    match: p => p === 'packwerk.yml',
    selects: { lanes: ['static', 'cli', 'server'], stories: null },
  },
  { name: 'cli', match: p => p.startsWith('cli/'), selects: { lanes: ['cli'], stories: null } },
  { name: 'design system', match: p => p.startsWith('app/src/design-system/'), selects: everything },
  { name: 'seed data', match: p => p === 'app/src/data/seed.js', selects: everything },
  { name: 'Vite config', match: p => p === 'app/vite.config.js', selects: everything },
  {
    name: 'app',
    match: p => /^app\/src\/(pages|shell|lib)\//.test(p) || p === 'app/src/App.jsx',
    selects: { lanes: [...BROWSER_LANES, 'site'], stories: 'pages' },
  },
]

export function changes(paths) {
  if (!paths) return { ...everything, reason: 'could not read the diff' }
  const picked = []
  let reason = null
  for (const path of paths) {
    const row = ROWS.find(r => r.match(path))
    if (!row) reason ??= `${path} matches no row`
    else if (row.selects === everything) reason ??= `${path} matches the ${row.name} row`
    else picked.push(row.selects)
  }
  if (reason) return { lanes: [...LANES, ...OPT_IN_LANES.filter(lane => picked.some(s => s.lanes.includes(lane)))], stories: 'all', reason }
  return {
    lanes: ALL_LANES.filter(lane => picked.some(s => s.lanes.includes(lane))),
    stories: picked.some(s => s.stories === 'all') ? 'all' : picked.some(s => s.stories === 'pages') ? 'pages' : null,
    reason: null,
  }
}
