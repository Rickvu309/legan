import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkedBackup, planRelease, release } from './ops/release/automatic.mjs'
import { tooLittleLeft, usedToday } from './ops/release/budget.mjs'
import { DEFAULT_SITE, RAILWAY, ask, readLive, siteConfig, sleep } from './ops/release/platform.mjs'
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
const run = (command, ...args) => execFileSync(command, args, { stdio: 'inherit' })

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
  run('bun', 'install', '--frozen-lockfile', '--cwd', 'app')
  run('bun', 'install', '--frozen-lockfile', '--cwd', 'docs-site')
  run('bun', 'run', '--cwd', 'docs-site', 'deploy')
  for (let i = 0; i < 24; i++) {
    await sleep(5000)
    if ((await ask(guide, '/version.json')).json?.commit !== head) continue
    const page = await ask(guide, '/')
    const markdown = await ask(guide, '/', { init: { headers: { accept: 'text/markdown' } } })
    if (page.status === 200 && page.type.includes('text/html') && markdown.status === 200 && markdown.type.includes('text/markdown')) return
  }
  throw new Error('Docs did not settle')
}

async function perform(work) {
  const today = await usedToday({ root, env, wrangler: siteConfig(root).wrangler, now: Date.now() })
  const problem = today.problem || tooLittleLeft(today)
  if (problem) throw new Error(problem)
  if (docs) return publishDocs()
  if (!env.RAILWAY_API_TOKEN) throw new Error('Missing Railway API token')
  run('railway', 'link', '--project', RAILWAY.project, '--environment', RAILWAY.environment, '--service', RAILWAY.service)
  const args = operation === 'rollback' ? ['rollback', '--to', target] : ['deploy', '--commit', target]
  if (work.backup) {
    const folder = mkdtempSync(join(tmpdir(), 'legan-dump-'))
    try {
      const report = JSON.parse(execFileSync('node', ['ci/ops.mjs', 'backup', 'db', '--out', folder, '--json'], { encoding: 'utf8' }))
      const name = await checkedBackup(report, folder)
      say('Verified database backup on the Railway volume ' + name)
      args.push('--backup-taken', name)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  }
  run('node', 'ci/ops.mjs', ...args)
}

if (!['docs', 'product'].includes(component) || (operation === 'approve' && head !== requested)) throw new Error('Invalid release inputs')
const store = operation === 'plan' ? null : releaseStore(env, component)
await release({ operation, target, store, read, plan: (live, sha, rollback) => planRelease(root, live, sha, rollback), perform, say })
