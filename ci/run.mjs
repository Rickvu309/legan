import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { LANES, PAGES_STORIES, changes } from './changes.mjs'

const root = resolve(import.meta.dirname, '..')
const app = join(root, 'app')
const MODES = ['changed', 'all', 'static', 'ui', 'stories', 'stories:all', 'stories:pages', 'a11y', 'parity', 'cli', 'server', 'site', 'image', 'install', 'windows', 'storybook']
const OWN_PACKAGE = { server: 'server', site: 'site', image: '.railway', install: 'runner', windows: 'runner' }
function usage() {
  console.error(`Usage: node ci/run.mjs ${MODES.join('|')} [--json] [--shard k/n] [--no-build]`)
  process.exit(2)
}
let args
try {
  args = parseArgs({ options: { json: { type: 'boolean' }, shard: { type: 'string' }, 'no-build': { type: 'boolean' } }, allowPositionals: true })
} catch {
  usage()
}
const { values: { json, shard, 'no-build': noBuild }, positionals: [mode, ...extra] } = args
const [k, n] = shard?.match(/^(\d+)\/(\d+)$/)?.slice(1).map(Number) ?? []
if (extra.length || !MODES.includes(mode)) usage()
if (shard !== undefined && !(mode.startsWith('stories') && k >= 1 && k <= n)) usage()
if (noBuild && mode === 'storybook') usage()

const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
const list = out => out.split('\0').filter(Boolean)
let selection, header
if (mode === 'changed') {
  try {
    const base = git('merge-base', 'origin/main', 'HEAD').trim()
    const paths = [...new Set([
      ...list(git('diff', '--name-only', '--no-renames', '-z', base)),
      ...list(git('ls-files', '--others', '--exclude-standard', '-z')),
    ])]
    selection = changes(paths)
    header = `${paths.length} changed path${paths.length === 1 ? '' : 's'} since ${base.slice(0, 7)}`
  } catch (e) {
    const line = (e.stderr?.trim() || e.message).split('\n')[0]
    selection = changes(null)
    selection.reason += ` (${line})`
  }
} else if (mode === 'all') {
  selection = { lanes: LANES, stories: 'all' }
} else if (mode.startsWith('stories')) {
  selection = { lanes: ['stories'], stories: mode === 'stories:pages' ? 'pages' : 'all' }
} else {
  selection = { lanes: mode === 'storybook' ? [] : [mode], stories: null }
}
const { lanes, stories, reason } = selection

if (json) {
  console.log(JSON.stringify({ lanes, stories }))
  process.exit(0)
}
const STORYBOOK = ['stories', 'a11y', 'parity']
const build = mode === 'storybook' || (!noBuild && lanes.some(l => STORYBOOK.includes(l)))
const runs = new Set([...lanes, build && 'storybook', (mode === 'changed' || mode === 'all') && 'comments'])
const order = ['comments', 'static', 'ui', 'cli', 'server', 'site', 'image', 'install', 'windows', 'storybook', 'stories', 'a11y', 'parity'].filter(name => runs.has(name))
const label = lane => lane === 'stories' ? `stories:${stories}${shard ? ` ${shard}` : ''}` : lane
if (header) console.log(header)
if (reason) console.log(`Runs everything: ${reason}`)
if (mode === 'storybook') console.log('Builds Storybook into app/storybook-static.')
else console.log(lanes.length ? `Lanes: ${lanes.map(label).join(', ')}` : 'No lanes for this change.')
const hasSite = existsSync(join(root, 'site/package.json'))
const hasRunner = existsSync(join(root, 'runner/package.json'))
const hasDocker = spawnSync('docker', ['version'], { stdio: 'ignore' }).status === 0
const installs = [
  order.some(name => !OWN_PACKAGE[name] || name === 'site') && 'app',
  order.includes('server') && 'server',
  order.includes('server') && existsSync(join(root, 'runner/package-lock.json')) && 'runner',
  order.includes('site') && existsSync(join(root, 'site/package-lock.json')) && 'site',
  order.includes('image') && '.railway',
].filter(dir => dir && !existsSync(join(root, dir, 'node_modules')))
if (installs.length) {
  console.log(`Install first: ${installs.map(dir => `npm ci --prefix ${dir}`).join(' && ')}`)
  process.exit(1)
}
if (noBuild && lanes.some(l => STORYBOOK.includes(l)) && !existsSync(join(app, 'storybook-static/index.json'))) {
  console.log('No Storybook build at app/storybook-static. Run node ci/run.mjs storybook first.')
  process.exit(1)
}

const inApp = cmd => ({ cmd, cwd: app })
const atRoot = cmd => ({ cmd, cwd: root })
const STEPS = {
  comments: [atRoot('node ci/comments.mjs')],
  static: [
    inApp('npm run -s check:tokens'), inApp('npm run -s check:icons'), inApp('npm run -s check:harness'),
    inApp('npm run -s check:boundaries'), inApp('npm run -s lint'),
    inApp('npm run -s test:contracts'), atRoot('node --test ci/*.test.mjs ci/ops/*.test.mjs'),
  ],
  ui: [inApp('npm run -s check:ui')],
  cli: [atRoot('npm --prefix cli test'), atRoot('npm --prefix cli run test:stories')],
  server: [atRoot('npm --prefix server run -s check'), ...(hasRunner ? [atRoot('npm --prefix runner test')] : [])],
  site: [atRoot('node runner/install/release-check.mjs'), atRoot('npm --prefix site run check')],
  image: [atRoot('npm --prefix .railway run -s typecheck'), atRoot('node ci/image.mjs')],
  install: [atRoot('node runner/install/check.mjs')],
  windows: [atRoot('npm --prefix runner test'), atRoot('node runner/install/check-windows.mjs')],
  storybook: [inApp('LEGAN_CHECK_FLOWS=1 storybook build -o storybook-static --quiet')],
  stories: [inApp(`node scripts/check-stories.mjs storybook-static --narrow${stories === 'pages' ? ` --only '${PAGES_STORIES}'` : ''}${shard ? ` --shard ${shard}` : ''}`)],
  a11y: [inApp('npm run -s check:a11y')],
  parity: [inApp('npm run -s check:parity')],
}
const env = { ...process.env, PATH: join(app, 'node_modules/.bin') + delimiter + process.env.PATH }

function runSteps(steps) {
  for (const { cmd, cwd } of steps) {
    const r = spawnSync(`${cmd} 2>&1`, { cwd, env, shell: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 2 ** 28 })
    if (r.status !== 0) return { cmd, output: r.stdout || r.error?.message || `exited with ${r.status ?? r.signal}` }
  }
}

let failed = false
let built = true
for (const name of order) {
  const tag = name.padEnd(9)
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
  const start = performance.now()
  const failure = runSteps(STEPS[name])
  const secs = ((performance.now() - start) / 1000).toFixed(1)
  if (!failure) {
    console.log(`pass  ${tag}  ${secs}s`)
    continue
  }
  console.log(`fail  ${tag}  ${secs}s  ${failure.cmd}`)
  console.log(failure.output.trimEnd().split('\n').slice(-40).map(l => '    ' + l).join('\n'))
  failed = true
  if (name === 'storybook') built = false
}

const skipped = LANES.flatMap(l => {
  if (!lanes.includes(l)) return [l === 'stories' ? 'stories:all' : l]
  if (l !== 'stories') return []
  return stories === 'pages' ? ['stories:all'] : shard ? ['stories:all other shards'] : []
})
const lead = mode === 'changed' ? 'Skipped for this change' : 'Not run here'
console.log(skipped.length ? `${lead}: ${skipped.join(', ')}. Main runs every lane after merge.` : 'Every lane ran.')
process.exit(failed ? 1 : 0)
