import { spawnSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { checkTitle } from './title.mjs'

export const DESCRIPTION_JOBS = ['title', 'pr-body']
const RED = ['failure', 'cancelled', 'timed_out']
const WAIT_MS = 30000
const WAIT_ROUNDS = 40

const failedHard = job => job.conclusion === 'failure' || job.conclusion === 'timed_out'
const stopped = job => RED.includes(job.conclusion)

export function decide(run, jobs) {
  if (!run) return { rerun: false, line: 'This PR has no ci run on its head yet, so the next run checks the new title and body.' }
  if (run.status !== 'completed') return { rerun: false, line: `ci run ${run.id} is still running.` }
  if (run.conclusion === 'success') return { rerun: false, line: `ci run ${run.id} already passed.` }
  if (run.conclusion === 'cancelled') return { rerun: false, line: `ci run ${run.id} was cancelled, so the newer run on this PR checks the title and body.` }
  const own = jobs.filter(job => DESCRIPTION_JOBS.includes(job.name) && stopped(job)).map(job => job.name)
  const others = jobs.filter(job => job.name !== 'ci' && !DESCRIPTION_JOBS.includes(job.name) && stopped(job))
  const otherFailed = others.filter(failedHard).map(job => job.name)
  const otherCancelled = others.filter(job => job.conclusion === 'cancelled').map(job => job.name)
  const ciFailed = jobs.some(job => job.name === 'ci' && job.conclusion === 'failure')
  if (!own.length) {
    const red = jobs.filter(stopped).map(job => job.name)
    return { rerun: false, line: `ci run ${run.id} failed on ${red.join(', ') || 'nothing named'}, not on the title or body.` }
  }
  if ((otherFailed.length || otherCancelled.length) && ciFailed) return { rerun: true, all: true, line: `ci run ${run.id} failed on ${own.join(' and ')} and stopped the other jobs. Rerunning the whole run to check the edited title and body.` }
  if (otherFailed.length) return { rerun: false, line: `ci run ${run.id} also failed on ${otherFailed.join(', ')}. Fix that and push: the new run checks the title and body again.` }
  return { rerun: true, line: `ci run ${run.id} failed only on ${own.join(' and ')}. Rerunning its failed jobs to check the edited title and body.` }
}

export function settled(run, jobs) {
  const own = jobs.filter(job => DESCRIPTION_JOBS.includes(job.name))
  const others = jobs.filter(job => job.name !== 'ci' && !DESCRIPTION_JOBS.includes(job.name))
  const otherFailed = others.filter(failedHard).map(job => job.name)
  const otherCancelled = others.filter(job => job.conclusion === 'cancelled').map(job => job.name)
  if (otherFailed.length && !own.some(stopped)) return { rerun: false, line: `ci run ${run.id} is still running and has already failed on ${otherFailed.join(', ')}. Fix that and push: the new run checks the title and body again.` }
  if (otherCancelled.length && !own.some(stopped)) return { rerun: false, line: `ci run ${run.id} is still running and has already failed on ${otherCancelled.join(', ')}. Fix that and push: the new run checks the title and body again.` }
  if (own.length === DESCRIPTION_JOBS.length && own.every(job => job.conclusion === 'success')) return { rerun: false, line: `ci run ${run.id} is still running, and its ${DESCRIPTION_JOBS.join(' and ')} jobs already passed, so no end of it is rerun.` }
  return null
}

const api = (...args) => {
  const r = spawnSync('gh', ['api', ...args], { encoding: 'utf8', maxBuffer: 2 ** 26 })
  if (r.status !== 0) throw new Error(`gh api ${args.join(' ')} failed: ${r.stderr.trim()}`)
  return r.stdout ? JSON.parse(r.stdout) : null
}

const pullRequest = pr => api(`repos/{owner}/{repo}/pulls/${pr}`)
export const runForPull = (runs, pr) => runs.find(run => (run.pull_requests ?? []).some(pull => pull.number === Number(pr))) ?? null
const newestRun = (sha, pr) => runForPull(api(`repos/{owner}/{repo}/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${sha}&per_page=30`).workflow_runs ?? [], pr)
const jobsOf = run => api(`repos/{owner}/{repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`).jobs

export async function recheck(sha, { pr, current = pullRequest, read = newestRun, jobs = jobsOf, rerun = run => api('-X', 'POST', `repos/{owner}/{repo}/actions/runs/${run.id}/rerun-failed-jobs`), rerunAll = run => api('-X', 'POST', `repos/{owner}/{repo}/actions/runs/${run.id}/rerun`), wait = () => sleep(WAIT_MS), rounds = WAIT_ROUNDS, out = console.log } = {}) {
  let run = read(sha, pr)
  for (let round = 0; run && run.status !== 'completed' && round < rounds; round += 1) {
    const early = settled(run, jobs(run))
    if (early) {
      out(early.line)
      return early
    }
    out(`ci run ${run.id} is still running; checking again in ${WAIT_MS / 1000}s.`)
    await wait()
    run = read(sha, pr)
  }
  let verdict = decide(run, run?.status === 'completed' ? jobs(run) : [])
  if (verdict.rerun) {
    const pull = current(pr)
    if (pull.state !== 'open' || pull.head.sha !== sha) {
      verdict = { rerun: false, line: `Skipping ci run ${run.id} because the pull request closed or its tip changed.` }
    } else if (typeof pull.title === 'string' && checkTitle(pull.title).length) {
      verdict = { rerun: false, line: `Skipping ci run ${run.id} because the title still fails.` }
    }
  }
  out(verdict.line)
  if (verdict.rerun) (verdict.all ? rerunAll : rerun)(run)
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
