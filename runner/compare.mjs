import { trialMerges } from './fits.mjs'
import { builtCommits } from './git.mjs'
import { newestOnRemote } from './newest.mjs'
import { redact } from './redact.mjs'

const FETCH_MS = 30_000
const ALL_MS = 120_000
const MOST_BYTES = 200_000
const LISTED = [50, 20, 5, 1]

const cut = (fits, most) => {
  const left = (fits.files?.length ?? 0) - most
  return left > 0 ? { ...fits, files: fits.files.slice(0, most), more: (fits.more ?? 0) + left } : fits
}

export function sendable(results) {
  const listing = most => results.map(one => ({ ...one, fits: cut(one.fits, most) }))
  const fitting = LISTED.find(most => Buffer.byteLength(JSON.stringify(listing(most))) <= MOST_BYTES)
  return listing(fitting ?? LISTED.at(-1))
}

export async function compareResults({ results }, { repo, signal, secrets = [], log, compareFetchMs = FETCH_MS }) {
  const branch = redact(repo.defaultBranch, secrets)
  const end = performance.now() + ALL_MS
  const main = await newestOnRemote(repo, { signal, ms: compareFetchMs }).catch(() => null)
  signal.throwIfAborted()
  if (!main) log(`couldn't get the newest commit of ${branch}`)
  const built = await builtCommits(repo.path, { signal })
  signal.throwIfAborted()
  const against = async commit => {
    if (built && !built.has(commit)) return { branch, answer: 'unknown', why: 'gone' }
    if (!main) return { branch, answer: 'unknown', why: 'not_fetched' }
    if (!built) return { branch, commit: main, answer: 'unknown', why: 'failed' }
    const left = Math.floor(end - performance.now())
    if (left <= 0) return { branch, commit: main, answer: 'unknown', why: 'too_slow' }
    const [{ fits, files, more, unknown }] = await trialMerges(repo.path, { result: commit, against: [{ name: branch, commit: main }], signal, limits: { all: left }, hide: name => redact(name, secrets) })
    return { branch, commit: main, ...(unknown ? { answer: 'unknown', why: unknown } : fits ? { answer: 'yes' } : { answer: 'no', files, ...(more && { more }) }) }
  }
  const compared = []
  for (const { key, attempt, commit } of results) {
    signal.throwIfAborted()
    compared.push({ key, attempt, commit, fits: await against(commit) })
  }
  return { type: 'done', text: '', files: [], compared: { results: sendable(compared) } }
}
