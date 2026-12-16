// Runs the CI lanes locally, the same commands CI runs.
//   node ci/run.mjs changed|all|<lane> [--json]
// changed: the lanes your diff against origin/main needs (ci/changes.rule.md). --json prints the lane list and runs nothing.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { LANES, changes } from './changes.mjs'

const root = resolve(import.meta.dirname, '..')
const app = join(root, 'app')
const args = process.argv.slice(2)
const json = args.includes('--json')
const [mode, ...extra] = args.filter(a => a !== '--json')
if (extra.length || !['changed', 'all', ...LANES].includes(mode)) {
  console.error(`Usage: node ci/run.mjs changed|all|${LANES.join('|')} [--json]`)
  process.exit(2)
}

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
} else {
  selection = { lanes: mode === 'all' ? LANES : [mode], stories: mode === 'all' || mode === 'stories' ? 'all' : null }
}
const { lanes, stories, reason } = selection

if (json) {
  console.log(JSON.stringify({ lanes, stories }))
  process.exit(0)
}
const label = lane => lane === 'stories' ? `stories:${stories}` : lane
if (header) console.log(header)
if (reason) console.log(`Runs everything: ${reason}`)
console.log(lanes.length ? `Lanes: ${lanes.map(label).join(', ')}` : 'No lanes for this change.')
if (lanes.length && !existsSync(join(app, 'node_modules'))) {
  console.log('Install first: npm ci --prefix app')
  process.exit(1)
}

const inApp = cmd => ({ cmd, cwd: app })
const atRoot = cmd => ({ cmd, cwd: root })
const STORYBOOK = ['stories', 'a11y', 'parity']
const STEPS = {
  static: [
    inApp('npm run -s check:tokens'), inApp('npm run -s check:icons'), inApp('npm run -s check:harness'),
    inApp('npm run -s test:contracts'), atRoot('node --test ci/*.test.mjs'),
  ],
  ui: [inApp('npm run -s check:ui')],
  cli: [atRoot('npm --prefix cli test'), atRoot('npm --prefix cli run test:stories')],
  storybook: [inApp('LEGAN_CHECK_FLOWS=1 storybook build -o storybook-static --quiet')],
  stories: [inApp(`node scripts/check-stories.mjs storybook-static --narrow${stories === 'pages' ? ` --only '^(pages|checks)-'` : ''}`)],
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

const build = lanes.some(l => STORYBOOK.includes(l))
const order = ['static', 'ui', 'cli', 'storybook', 'stories', 'a11y', 'parity'].filter(n => n === 'storybook' ? build : lanes.includes(n))
let failed = false
let built = true
for (const name of order) {
  const tag = name.padEnd(9)
  if (STORYBOOK.includes(name) && !built) {
    console.log(`fail  ${tag}  not run, the Storybook build failed`)
    failed = true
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

const skipped = LANES.filter(l => !lanes.includes(l) || (l === 'stories' && stories === 'pages'))
console.log(`CI also runs: ${skipped.length ? skipped.map(l => l === 'stories' ? 'stories:all' : l).join(', ') : 'nothing else.'}`)
process.exit(failed ? 1 : 0)
