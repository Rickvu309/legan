import { trialMerges } from './fits.mjs'
import { builtHere } from './git.mjs'
import { newestCommit } from './newest.mjs'
import { redact } from './redact.mjs'

const FETCH_MS = 30_000
const ALL_MS = 120_000

export async function compareResults({ results }, { repo, signal, secrets = [], log, compareFetchMs = FETCH_MS }) {
  const branch = redact(repo.defaultBranch, secrets)
  const end = performance.now() + ALL_MS
  const main = await newestCommit(repo, { signal, ms: compareFetchMs }).catch(() => null)
  signal.throwIfAborted()
  if (!main) log(`couldn't get the newest commit of ${branch}`)
  const against = async commit => {
    if (!await builtHere(repo.path, commit, { signal })) return { branch, answer: 'unknown', why: 'gone' }
    if (!main) return { branch, answer: 'unknown', why: 'not_fetched' }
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
  return { type: 'done', text: '', files: [], compared: { results: compared } }
}
