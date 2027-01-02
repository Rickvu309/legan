import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installAssets, verifyAssets } from './ops/release/assets.mjs'
import { withReleaseKey } from './ops/release/identity.mjs'
import { toolEnv } from './ops/release/run.mjs'
import { checkedBackup, planRelease, release, reviewProblem } from './ops/release/automatic.mjs'
import { CLOUDFLARE, tooLittleLeft, usedToday } from './ops/release/budget.mjs'
import { DEFAULT_SITE, RAILWAY_PROJECT, RAILWAY_TARGET, ask, readLive, siteConfig, sleep } from './ops/release/platform.mjs'
import { sourceProblem } from './ops/release/source.mjs'
import { gitIn } from './ops/release/state.mjs'
import { releaseStore } from './ops/release/store.mjs'

const env = process.env
const { COMPONENT: component, OPERATION: operation, REQUESTED: requested } = env
const root = process.cwd()
const git = gitIn(root)
const head = git('rev-parse', 'HEAD')
const target = operation === 'rollback' ? requested : head
const docs = component === 'docs'
const guide = 'https://docs.legan.app'
const say = line => {
  console.log(line)
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, line + '\n\n')
}
const folder = docs ? 'docs-site' : 'site'
const worker = (command, ...args) => execFileSync(command, args, { cwd: join(root, folder), stdio: 'inherit', env: toolEnv(env, command) })

async function read() {
  if (docs) {
    const stamp = await ask(guide, '/version.json')
    if (stamp.status !== 200 || stamp.json?.dirty !== false) throw new Error('Cannot verify docs version')
    return { docs: stamp.json.commit }
  }
  const live = await readLive(DEFAULT_SITE)
  if (live.site.dirty) throw new Error('Live site is dirty')
  return { site: live.site.commit, backend: live.backend.commit }
}

async function publishDocs() {
  worker('npx', '--yes', siteConfig(root).wrangler, 'deploy')
  for (let i = 0; i < 24; i++) {
    await sleep(5000)
    if ((await ask(guide, '/version.json')).json?.commit !== head) continue
    const page = await ask(guide, '/')
    const markdown = await ask(guide, '/', { init: { headers: { accept: 'text/markdown' } } })
    if (page.status === 200 && page.type.includes('text/html') && markdown.status === 200 && markdown.type.includes('text/markdown')) return
  }
  throw new Error('Docs did not settle')
}

function railway(args) {
  if (!env.RAILWAY_API_TOKEN) throw new Error('Missing Railway API token')
  execFileSync('railway', args, { stdio: ['ignore', 'ignore', 'pipe'], timeout: 120000, env: toolEnv(env, 'railway') })
}

async function checkSource() {
  const problem = await sourceProblem({ root, env })
  if (problem) throw new Error(problem)
}

async function verifyAccess() {
  await releaseStore(env, component).state()
  const name = docs ? 'legan-docs' : 'legan-web'
  const url = CLOUDFLARE + '/accounts/' + env.CLOUDFLARE_ACCOUNT_ID + '/workers/scripts/' + name + '/deployments'
  const response = await fetch(url, { headers: { Authorization: 'Bearer ' + env.CLOUDFLARE_API_TOKEN }, signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw new Error('Cannot read deployments for ' + name)
  const today = await usedToday({ root, env, wrangler: siteConfig(root).wrangler, now: Date.now() })
  if (today.problem) throw new Error(today.problem)
  say('Read the Worker deployments, R2 release state and account request count')
  if (docs) return
  await checkSource()
  await withReleaseKey(env, () => {
    railway(['deployment', 'list', ...RAILWAY_TARGET, '--limit', '1', '--json'])
    railway(['ssh', ...RAILWAY_PROJECT, '--service', 'postgres', '--', 'pg_isready'])
    railway(['volume', ...RAILWAY_PROJECT, 'files', '--volume', 'postgres-volume', 'list', '/legan-backups', '--json'])
  })
  say('Read Railway deployments and the backup directory, checked Postgres and removed the temporary SSH key')
}

async function takeBackup() {
  const dumps = mkdtempSync(join(tmpdir(), 'legan-dump-'))
  try {
    const report = JSON.parse(execFileSync('node', ['ci/ops.mjs', 'backup', 'db', '--out', dumps, '--json'], { encoding: 'utf8', env: toolEnv(env, 'railway') }))
    const name = await checkedBackup(report, dumps)
    say('Verified database backup on the Railway volume ' + name)
    return name
  } finally {
    rmSync(dumps, { recursive: true, force: true })
  }
}

async function prepare(work) {
  const today = await usedToday({ root, env, wrangler: siteConfig(root).wrangler, now: Date.now() })
  const problem = today.problem || tooLittleLeft(today)
  if (problem) throw new Error(problem)
  if (docs) {
    installAssets(env.LEGAN_PREBUILT, join(root, folder), target)
    worker('node', 'scripts/carry.mjs')
    worker('node', 'scripts/check-routing.mjs')
    return []
  }
  await checkSource()
  if (work.expected.site === target && env.BUILT_ASSETS === 'true') verifyAssets(env.LEGAN_PREBUILT, target)
  const args = operation === 'rollback' ? ['rollback', '--to', target] : ['deploy', '--commit', target]
  return withReleaseKey(env, async () => {
    if (work.backup) args.push('--backup-taken', await takeBackup())
    ops(...args, '--dry-run')
    return args
  })
}

const ops = (...args) => {
  const { status, error } = spawnSync('node', ['ci/ops.mjs', ...args], { stdio: 'inherit' })
  if (status !== 0) throw new Error(`ops.mjs ${args.join(' ')} ended with ${status ?? error?.code}. The log of this run says why`)
}

const perform = (work, args) => docs ? publishDocs() : withReleaseKey(env, () => ops(...args))

const isOlder = (sha, than) => {
  if (sha === than) return false
  try {
    git('merge-base', '--is-ancestor', sha, than)
    return true
  } catch {
    return false
  }
}

const tell = (name, value) => env.GITHUB_OUTPUT && appendFileSync(env.GITHUB_OUTPUT, `${name}=${String(value).replace(/\s+/g, ' ').slice(0, 1500)}\n`)

async function main() {
  if (!['docs', 'product'].includes(component) || (operation === 'approve' && head !== requested)) throw new Error('Invalid release inputs')
  if (process.argv[2] === '--prepare') {
    const live = await read()
    const work = planRelease(root, live, target, operation === 'rollback')
    say('Live ' + JSON.stringify(live))
    say('Plan ' + JSON.stringify(work))
    const problem = ['plan', 'rehearse', 'verify'].includes(operation) ? null : reviewProblem(work, operation, target)
    if (problem) throw new Error(problem)
    tell('due', work.due)
    return tell('assets', operation === 'rehearse' || (!['plan', 'verify'].includes(operation) && work.due && (docs || live.site !== work.expected.site)))
  }
  if (operation === 'verify') return verifyAccess()
  if (operation === 'rehearse') {
    installAssets(env.LEGAN_PREBUILT, join(root, folder), target)
    worker('node', 'scripts/check-routing.mjs')
    worker('npx', '--yes', siteConfig(root).wrangler, 'deploy', '--dry-run')
    return say('Verified the downloaded ' + component + ' build for ' + target + ' without publishing')
  }
  if (!env.LEGAN_PREBUILT && operation !== 'plan') throw new Error('The hosted release requires a separate build job')
  const store = operation === 'plan' ? null : releaseStore(env, component)
  if (env.LEGAN_ATTEMPT) writeFileSync(env.LEGAN_ATTEMPT, JSON.stringify({ component, operation, target }))
  tell('outcome', await release({ operation, target, store, read, plan: (live, sha, rollback) => planRelease(root, live, sha, rollback), isOlder, prepare, perform, say }))
}

try {
  await main()
} catch (error) {
  say('Stopped: ' + error.message)
  tell('problem', error.message)
  process.exitCode = 1
}
