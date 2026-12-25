import { AsyncLocalStorage } from 'node:async_hooks'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { runProgram } from './run.mjs'

export const DAILY = 100_000
export const ONE_DEPLOY = 1_000
export const CLOUDFLARE = 'https://api.cloudflare.com/client/v4'

const running = new AsyncLocalStorage()
const newTally = () => ({ sent: new Map(), direct: new Set(), limit: null, goesOn: false })
const everything = newTally()
const tally = () => running.getStore() ?? everything
const written = n => n.toLocaleString('en-US')

export class DailyLimit extends Error {
  constructor(host) {
    super(`${host} answered 429 with Cloudflare's Error 1027: the daily limit of ${written(DAILY)} requests is used up. Nothing is asked again. It starts over at 00:00 UTC`)
  }
}

export const isDailyLimit = (status, text) => status === 429 && /\b1027\b/.test(text)

export function countRequests(url, times = 1) {
  const { host } = new URL(url)
  const { sent } = tally()
  sent.set(host, (sent.get(host) ?? 0) + times)
}

export const leaveOut = origin => tally().direct.add(new URL(origin).host)

export function limitReached(url) {
  const now = tally()
  now.limit ??= new DailyLimit(new URL(url).host)
  return now.limit
}

export const limitSeen = () => tally().limit
export const goOnPastLimit = goesOn => { tally().goesOn = goesOn }

export function storedAtLimit({ io, error, stored, claim, isSettled, goBack }) {
  io.out(`stopped ${error.message}`)
  io.out(`Cloudflare took ${stored}. ${isSettled ? `Every answer said so: ${claim}. The smoke check did not finish` : `Whether ${claim} is not confirmed`}. The daily limit starts over at 00:00 UTC: look then with node ci/ops.mjs move.${goBack}`)
  return 1
}

const LIMITED = 'error code: 1027'

export async function send(url, init) {
  const { limit, goesOn } = tally()
  if (limit && goesOn) return { res: new Response(LIMITED, { status: 429 }), text: LIMITED }
  if (limit) throw limit
  countRequests(url)
  const res = await fetch(url, init)
  const text = await res.text()
  if (isDailyLimit(res.status, text)) {
    const reached = limitReached(url)
    if (!goesOn) throw reached
  }
  return { res, text }
}

export function sentLine(only = null) {
  const { sent, direct } = tally()
  const hosts = [...sent].filter(([host, times]) => times && !direct.has(host) && (!only || only.some(origin => new URL(origin).host === host)))
  const all = hosts.reduce((sum, [, times]) => sum + times, 0)
  return `${written(all)} request${all === 1 ? '' : 's'} to public addresses${hosts.length ? `: ${hosts.map(([host, times]) => `${host} ${times}`).join(', ')}` : ''}`
}

export const withinBudget = run => (argv, io, options) => running.run(newTally(), async () => {
  try {
    return await run(argv, io, options)
  } catch (error) {
    if (!(error instanceof DailyLimit)) throw error
    io.out(`stopped ${error.message}`)
    return 1
  } finally {
    if (tally().sent.size) io.out(`sent    ${sentLine()}`)
  }
})

const OURS = /^legan-/
const REQUESTS = 'query($account:String!,$day:Date!){viewer{accounts(filter:{accountTag:$account}){workersInvocationsAdaptive(limit:1000,filter:{date:$day}){dimensions{scriptName}sum{requests}}}}}'

export async function usedToday({ root, env, wrangler, now, api = CLOUDFLARE }) {
  const { stdout } = await runProgram('npx', ['--yes', wrangler, 'auth', 'token', '--json'], { cwd: join(root, 'site'), env, timeout: 60_000 })
  let token
  try {
    ({ token } = JSON.parse(stdout.slice(stdout.indexOf('{'))))
  } catch {}
  if (!token) return { problem: 'wrangler gave no token to read it with' }
  const read = async (path, init) => {
    const res = await fetch(api + path, { headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(15_000), ...init })
    return res.ok ? res.json() : null
  }
  try {
    const accounts = (await read('/accounts'))?.result ?? []
    if (accounts.length !== 1) return { problem: `wrangler is signed in to ${accounts.length} accounts, and this needs one` }
    const day = new Date(now).toISOString().slice(0, 10)
    const answer = await read('/graphql', { method: 'POST', body: JSON.stringify({ query: REQUESTS, variables: { account: accounts[0].id, day } }) })
    const rows = answer?.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive
    if (!Array.isArray(rows)) return { problem: "Cloudflare's analytics did not answer" }
    const sum = some => some.reduce((all, row) => all + row.sum.requests, 0)
    return { used: sum(rows), others: sum(rows.filter(row => !OURS.test(row.dimensions.scriptName))) }
  } catch {
    return { problem: "Cloudflare's API did not answer" }
  }
}

export const usedLine = ({ used, others, problem }) => problem ? `the day's count is unknown, so this goes on without it: ${problem}` : `${written(used)} of ${written(DAILY)} used today, ${written(others)} of them by other projects; a deploy with its way back can need ${written(ONE_DEPLOY)}`

export const tooLittleLeft = ({ used, others }) => used + ONE_DEPLOY > DAILY
  ? `Cloudflare counts ${written(used)} requests today, ${written(others)} of them by other projects of the account, and a deploy with its way back can need ${written(ONE_DEPLOY)}: together more than the ${written(DAILY)} a day. The count starts over at 00:00 UTC. For a repair that cannot wait, pass --past-budget, which is logged`
  : null

export function logPastBudget({ store, now, commit, today }) {
  const file = join(store, 'past-budget.jsonl')
  mkdirSync(store, { recursive: true })
  appendFileSync(file, `${JSON.stringify({ at: new Date(now).toISOString(), commit, used: today.used, others: today.others, need: ONE_DEPLOY })}\n`)
  return file
}
