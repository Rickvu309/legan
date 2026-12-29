import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'

export const TRIES = 6
export const PAUSE_SECONDS = 60

export class LimitError extends Error {}

const LIMIT = /rate limit/i

const gh = args => spawnSync('gh', ['api', ...args], { encoding: 'utf8', maxBuffer: 2 ** 26, timeout: 30_000 })

export async function ask(args, { what, call = gh, sleep = seconds => wait(seconds * 1000), out = console.log } = {}) {
  for (let turn = 1; turn <= TRIES; turn++) {
    const r = call(args)
    if (r.status === 0) return r.stdout
    const said = (r.stderr || r.error?.message || r.stdout || '').trim().split('\n')[0]
    if (!LIMIT.test(said)) throw new Error(`gh api ${args.join(' ')} failed: ${said}`)
    if (turn === TRIES) break
    out(`GitHub's hourly limit for this repository is used up, so ${what} is not read yet. Trying again in ${PAUSE_SECONDS} seconds (${turn} of ${TRIES - 1}).`)
    await sleep(PAUSE_SECONDS)
  }
  throw new LimitError(`GitHub's hourly limit for this repository stayed used up for ${(TRIES - 1) * PAUSE_SECONDS / 60} minutes, so ${what} was not read. This says nothing about the text. Run this job again later: gh run rerun <run-id> --failed`)
}

export function eventPull(pr, { env = process.env, read = path => readFileSync(path, 'utf8') } = {}) {
  if (env.GITHUB_EVENT_NAME !== 'pull_request' || !env.GITHUB_EVENT_PATH) return null
  const pull = JSON.parse(read(env.GITHUB_EVENT_PATH)).pull_request
  return pull?.number === Number(pr) ? pull : null
}

export async function pullText(pr, field, { env = process.env, read, ...options } = {}) {
  const pull = env.GITHUB_RUN_ATTEMPT === '1' ? eventPull(pr, { env, read }) : null
  if (pull && field in pull) return pull[field] ?? ''
  return JSON.parse(await ask([`repos/{owner}/{repo}/pulls/${pr}`, '--jq', `.${field} // "" | @json`], { what: `the pull request's ${field}`, ...options }))
}

export const limitLine = error => `::error title=GitHub limit::${error.message}`
