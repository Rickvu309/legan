import { spawn, spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

export const KEEP = ['changes', 'halt', 'ci']
export const GATES = ['title', 'pr-body']
const LIVE = ['queued', 'in_progress', 'waiting', 'pending', 'requested']

export function gate(jobs) {
  const named = Object.fromEntries(jobs.map(job => [job.name, job]))
  const failed = GATES.filter(name => named[name]?.conclusion === 'failure')
  if (failed.length) return { stop: true, done: true, failed }
  const pending = GATES.filter(name => named[name]?.status !== 'completed')
  return { stop: false, done: pending.length === 0, failed: [] }
}

export function stoppable(jobs) {
  return jobs.filter(job => !KEEP.includes(job.name) && LIVE.includes(job.status))
}

const listJobs = (env = process.env) => {
  const repo = env.GITHUB_REPOSITORY
  const run = env.GITHUB_RUN_ID
  if (!repo || !run) throw new Error('Set GITHUB_REPOSITORY and GITHUB_RUN_ID.')
  const r = spawnSync('gh', ['api', '--paginate', `repos/${repo}/actions/runs/${run}/jobs?per_page=100`, '--jq', '.jobs[] | {name, status, conclusion}'], {
    encoding: 'utf8',
    env: { ...process.env, ...env, GH_TOKEN: env.GH_TOKEN ?? env.GITHUB_TOKEN ?? process.env.GH_TOKEN },
  })
  if (r.status !== 0) throw new Error((r.stderr || r.stdout || 'gh api jobs failed').trim())
  return r.stdout.split('\n').filter(Boolean).map(line => JSON.parse(line))
}

const stopJob = () => {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/F', '/IM', 'Runner.Worker.exe'], { stdio: 'ignore' })
  } else {
    spawnSync('pkill', ['-TERM', '-f', 'Runner.Worker'], { stdio: 'ignore' })
  }
}

export async function watch({ jobs = listJobs, sleep = ms => new Promise(done => setTimeout(done, ms)), stop = stopJob, every = 8000, once = false, kill = true } = {}) {
  for (;;) {
    let seen
    try {
      seen = gate(jobs())
    } catch {
      if (once) return { stop: false, done: true, failed: [] }
      await sleep(every)
      continue
    }
    if (seen.stop) {
      console.log(`::error::Stopping this job because ${seen.failed.join(' and ')} failed.`)
      if (kill) stop()
      return seen
    }
    if (seen.done || once) return seen
    await sleep(every)
  }
}

export async function start(options = {}) {
  if ((options.env ?? process.env).GITHUB_EVENT_NAME !== 'pull_request') return { stop: false, done: true, failed: [] }
  const seen = await watch({ ...options, once: true, kill: false })
  if (seen.stop) {
    process.exitCode = 1
    return seen
  }
  if (seen.done) return seen
  const child = spawn(process.execPath, [process.argv[1], 'watch'], {
    detached: true,
    stdio: 'ignore',
    env: options.env ?? process.env,
  })
  child.unref()
  return seen
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2] ?? 'start'
  if (mode === 'watch') {
    const seen = await watch()
    if (seen.stop) process.exit(1)
  } else if (mode === 'report') {
    const jobs = listJobs()
    const seen = gate(jobs)
    console.log(seen.stop ? `Stopping sibling jobs because ${seen.failed.join(' and ')} failed.` : 'Title and body have not failed.')
    for (const job of stoppable(jobs)) console.log(`${job.status}  ${job.name}`)
  } else if (mode === 'start') {
    const seen = await start()
    if (seen.stop) process.exit(1)
  } else {
    console.error('Usage: node ci/halt.mjs start|watch|report')
    process.exit(2)
  }
}
