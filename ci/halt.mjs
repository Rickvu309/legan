import { spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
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
    timeout: 20_000,
    env: { ...process.env, ...env, GH_TOKEN: env.GH_TOKEN ?? env.GITHUB_TOKEN ?? process.env.GH_TOKEN },
  })
  if (r.status !== 0) throw new Error((r.stderr || r.stdout || 'gh api jobs failed').trim())
  return r.stdout.split('\n').filter(Boolean).map(line => JSON.parse(line))
}

export function look({ env = process.env, jobs = listJobs, out = console.log } = {}) {
  if (env.GITHUB_EVENT_NAME !== 'pull_request') return ''
  try {
    const seen = gate(jobs())
    out(seen.stop ? `${seen.failed.join(' and ')} failed, so the jobs after this one stop.` : seen.done ? 'Title and body passed.' : 'Title and body are not finished, so the jobs after this one run.')
    return seen.stop ? `${env.GITHUB_RUN_ATTEMPT}:${seen.failed.join(' and ')}` : ''
  } catch (error) {
    out(`Could not look at the title and body, so the jobs after this one run: ${error.message.split('\n')[0]}`)
    return ''
  }
}

export function start(env = process.env) {
  const [attempt, failed] = (env.HALT ?? '').split(':')
  return failed && attempt === env.GITHUB_RUN_ATTEMPT ? failed : null
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2] ?? 'start'
  if (mode === 'report') {
    const jobs = listJobs()
    const seen = gate(jobs)
    console.log(seen.stop ? `Title or body failed. Work jobs that have not passed their start look exit before setup.` : 'Title and body have not failed.')
    for (const job of stoppable(jobs)) console.log(`${job.status}  ${job.name}`)
  } else if (mode === 'start') {
    const failed = start()
    if (failed) {
      console.log(`::error::Stopping this job because ${failed} failed.`)
      process.exit(1)
    }
  } else if (mode === 'look') {
    appendFileSync(process.env.GITHUB_OUTPUT, `halt=${look()}\n`)
  } else {
    console.error('Usage: node ci/halt.mjs look|start|report')
    process.exit(2)
  }
}
