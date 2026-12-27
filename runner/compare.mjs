import { trialMerges } from './fits.mjs'
import { builtCommits } from './git.mjs'
import { newestOnRemote } from './newest.mjs'
import { redact } from './redact.mjs'

const FETCH_MS = 30_000
const ALL_MS = 120_000
const MOST_BYTES = 200_000
const LISTED = [50, 20, 5, 2, 1]
const PAIR = { files: 5, name: 100 }

const cut = (fits, most) => {
  const left = (fits.files?.length ?? 0) - most
  return left > 0 ? { ...fits, files: fits.files.slice(0, most), more: (fits.more ?? 0) + left } : fits
}

export function sendable(results) {
  const listing = most => results.map(({ fits, others, ...one }) => ({ ...one, fits: cut(fits, most), ...(others && { others: others.map(other => cut(other, most)) }) }))
  const fitting = LISTED.find(most => Buffer.byteLength(JSON.stringify(listing(most))) <= MOST_BYTES)
  return listing(fitting ?? LISTED.at(-1))
}

const said = ({ fits, files, more, unknown }) => unknown ? { answer: 'unknown', why: unknown } : fits ? { answer: 'yes' } : { answer: 'no', files, ...(more && { more }) }

export async function compareResults({ results }, { repo, signal, secrets = [], log, compareFetchMs = FETCH_MS }) {
  const branch = redact(repo.defaultBranch, secrets)
  const end = performance.now() + ALL_MS
  const main = await newestOnRemote(repo, { signal, ms: compareFetchMs }).catch(() => null)
  signal.throwIfAborted()
  if (!main) log(`couldn't get the newest commit of ${branch}`)
  const built = await builtCommits(repo.path, { signal })
  signal.throwIfAborted()
  const merges = async (result, against, limits) => {
    signal.throwIfAborted()
    const all = Math.floor(end - performance.now())
    if (all <= 0 || !against.length) return against.map(({ name }) => ({ name, unknown: 'too_slow' }))
    return trialMerges(repo.path, { result, against, signal, limits: { ...limits, all }, hide: name => redact(name, secrets) })
  }
  const withMain = async commit => {
    if (built && !built.has(commit)) return { branch, answer: 'unknown', why: 'gone' }
    if (!main) return { branch, answer: 'unknown', why: 'not_fetched' }
    if (!built) return { branch, commit: main, answer: 'unknown', why: 'failed' }
    const [answer] = await merges(commit, [{ name: branch, commit: main }])
    return { branch, commit: main, ...said(answer) }
  }
  const withOthers = async ({ commit, with: keys }) => {
    const others = keys.map(name => ({ name, commit: results.find(({ key }) => key === name).commit }))
    const here = built?.has(commit) ? others.filter(other => built.has(other.commit)) : []
    const answers = new Map((await merges(commit, here, PAIR)).map(answer => [answer.name, answer]))
    return keys.map(key => ({ key, ...said(answers.get(key) ?? { unknown: built ? 'gone' : 'failed' }) }))
  }
  const compared = []
  for (const { key, attempt, commit } of results) compared.push({ key, attempt, commit, fits: await withMain(commit) })
  for (const [n, one] of results.entries()) if (one.with) compared[n].others = await withOthers(one)
  return { type: 'done', text: '', files: [], compared: { results: sendable(compared) } }
}
