import { spawnSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'

export const DESCRIPTION_JOBS = ['title', 'pr-body']
const RED = ['failure', 'cancelled', 'timed_out']
const WAIT_MS = 30000
const WAIT_ROUNDS = 40

export function decide(run, jobs) {
  if (!run) return { rerun: false, line: 'This PR has no ci run on its head yet, so the next run checks the new title and body.' }
  if (run.status !== 'completed') return { rerun: false, line: `ci run ${run.id} is still running.` }
  if (run.conclusion === 'success') return { rerun: false, line: `ci run ${run.id} already passed.` }
  if (run.conclusion === 'cancelled') return { rerun: false, line: `ci run ${run.id} was cancelled, so the newer run on this PR checks the title and body.` }
  const red = jobs.filter(job => RED.includes(job.conclusion)).map(job => job.name)
  const own = red.filter(name => DESCRIPTION_JOBS.includes(name))
  const other = red.filter(name => name !== 'ci' && !DESCRIPTION_JOBS.includes(name))
  if (!own.length) return { rerun: false, line: `ci run ${run.id} failed on ${red.join(', ') || 'nothing named'}, not on the title or body.` }
  if (other.length) return { rerun: false, line: `ci run ${run.id} also failed on ${other.join(', ')}. Fix that and push: the new run checks the title and body again.` }
  return { rerun: true, line: `ci run ${run.id} failed only on ${own.join(' and ')}. Rerunning its failed jobs to check the edited title and body.` }
}

export function settled(run, jobs) {
  const own = jobs.filter(job => DESCRIPTION_JOBS.includes(job.name))
  const other = jobs.filter(job => job.name !== 'ci' && !DESCRIPTION_JOBS.includes(job.name) && RED.includes(job.conclusion)).map(job => job.name)
  if (other.length) return { rerun: false, line: `ci run ${run.id} is still running and has already failed on ${other.join(', ')}. Fix that and push: the new run checks the title and body again.` }
  if (own.length === DESCRIPTION_JOBS.length && own.every(job => job.conclusion === 'success')) return { rerun: false, line: `ci run ${run.id} is still running, and its ${DESCRIPTION_JOBS.join(' and ')} jobs already passed, so no end of it is rerun.` }
  return null
}

const api = (...args) => {
  const r = spawnSync('gh', ['api', ...args], { encoding: 'utf8', maxBuffer: 2 ** 26 })
  if (r.status !== 0) throw new Error(`gh api ${args.join(' ')} failed: ${r.stderr.trim()}`)
  return r.stdout ? JSON.parse(r.stdout) : null
}

const pullRequest = pr => api(`repos/{owner}/{repo}/pulls/${pr}`)
const newestRun = sha => api(`repos/{owner}/{repo}/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${sha}&per_page=1`).workflow_runs[0] ?? null
const jobsOf = run => api(`repos/{owner}/{repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`).jobs

export async function recheck(sha, { pr, current = pullRequest, read = newestRun, jobs = jobsOf, rerun = run => api('-X', 'POST', `repos/{owner}/{repo}/actions/runs/${run.id}/rerun-failed-jobs`), wait = () => sleep(WAIT_MS), rounds = WAIT_ROUNDS, out = console.log } = {}) {
  let run = read(sha)
  for (let round = 0; run && run.status !== 'completed' && round < rounds; round += 1) {
    const early = settled(run, jobs(run))
    if (early) {
      out(early.line)
      return early
    }
    out(`ci run ${run.id} is still running; checking again in ${WAIT_MS / 1000}s.`)
    await wait()
    run = read(sha)
  }
  let verdict = decide(run, run?.status === 'completed' ? jobs(run) : [])
  if (verdict.rerun) {
    const pull = current(pr)
    if (pull.state !== 'open' || pull.head.sha !== sha) {
      verdict = { rerun: false, line: `Skipping ci run ${run.id} because the pull request closed or its tip changed.` }
    }
  }
  out(verdict.line)
  if (verdict.rerun) rerun(run)
  return verdict
}

if (import.meta.main) {
  const { HEAD_SHA: sha, PR: pr } = process.env
  if (!sha || !pr) {
    console.log('::error::Set PR and HEAD_SHA to the pull request number and head commit.')
    process.exit(2)
  }
  await recheck(sha, { pr })
}
