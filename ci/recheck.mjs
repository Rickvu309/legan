import { spawnSync } from 'node:child_process'
import { checkTitle } from './title.mjs'

export const DESCRIPTION_JOBS = ['title', 'pr-body']
const RED = ['failure', 'cancelled', 'timed_out']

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

export function pending(run, edits) {
  return edits.some(edit => edit.created_at >= run.run_started_at && (!run.updated_at || edit.created_at <= run.updated_at) && edit.job !== 'skipped')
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
const pullsOf = sha => api(`repos/{owner}/{repo}/commits/${sha}/pulls`)
const editsOf = (run, sha) => api(`repos/{owner}/{repo}/actions/workflows/description.yml/runs?event=pull_request&head_sha=${sha}&created=>=${run.run_started_at}&per_page=100`).workflow_runs.map(edit => {
  const listed = jobsOf(edit)
  const job = listed.find(item => item.name === 'recheck')
  return { created_at: edit.created_at, job: job?.conclusion ?? (edit.conclusion === 'skipped' ? 'skipped' : job?.status ?? edit.status) }
})

export async function recheck(sha, { pr, current = pullRequest, read = newestRun, jobs = jobsOf, rerun = run => api('-X', 'POST', `repos/{owner}/{repo}/actions/runs/${run.id}/rerun-failed-jobs`), rerunAll = run => api('-X', 'POST', `repos/{owner}/{repo}/actions/runs/${run.id}/rerun`), out = console.log } = {}) {
  const run = read(sha, pr)
  if (run && run.status !== 'completed') {
    const early = settled(run, jobs(run))
    if (early) {
      out(early.line)
      return early
    }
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

export async function follow(sha, { pr, current = pullRequest, read = newestRun, jobs = jobsOf, rerun, rerunAll, edited = (run, head) => pending(run, editsOf(run, head)), out = console.log } = {}) {
  const run = read(sha, pr)
  if (run && run.status === 'completed' && !edited(run, sha)) {
    const verdict = { rerun: false, line: `ci run ${run.id} finished, and this pull request had no title or body edit while it ran.` }
    out(verdict.line)
    return verdict
  }
  return recheck(sha, { pr, current, read: () => run, jobs, rerun, rerunAll, out })
}

if (import.meta.main) {
  const event = process.env.EVENT
  let { HEAD_SHA: sha, PR: pr } = process.env
  if (!sha || (event !== 'workflow_run' && !pr)) {
    console.log('::error::Set PR and HEAD_SHA to the pull request number and head commit.')
    process.exit(2)
  }
  if (event === 'workflow_run') {
    if (!pr) {
      const pulls = pullsOf(sha)
      pr = pulls.find(pull => pull.state === 'open')?.number ?? pulls[0]?.number
    }
    if (!pr) {
      console.log('This ci run has no pull request, so the title and body stay as they are.')
      process.exit(0)
    }
    await follow(sha, { pr })
  } else await recheck(sha, { pr })
}
