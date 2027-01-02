import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git } from './git.mjs'

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const HERE = { GIT_NO_LAZY_FETCH: '1' }
const PACKET = /packet:\s+(?:fetch|git)<\s+(.*)$/

function parseRemote(trace, wanted) {
  let hasPackets = false
  let commit = null
  let defaultBranch = null
  for (const line of trace.split('\n')) {
    const match = PACKET.exec(line)
    if (!match) continue
    hasPackets = true
    const payload = match[1].trim()
    const space = payload.indexOf(' ')
    if (space < 0) continue
    const oid = payload.slice(0, space)
    if (!COMMIT.test(oid)) continue
    const [head, caps = ''] = payload.slice(space + 1).split('\\0', 2)
    const [ref, ...attrs] = head.split(' ')
    if (ref !== wanted) continue
    commit = oid
    if (wanted === 'HEAD') {
      const symref = attrs.find(attr => attr.startsWith('symref-target:refs/heads/'))?.slice('symref-target:refs/heads/'.length)
        ?? caps.split(' ').find(cap => cap.startsWith('symref=HEAD:refs/heads/'))?.slice('symref=HEAD:refs/heads/'.length)
      if (symref) defaultBranch = symref
    }
  }
  return { hasPackets, commit, defaultBranch }
}

export async function fetchRemoteRef(repo, ref, { signal, ms }) {
  signal?.throwIfAborted()
  const signals = [signal, ms && AbortSignal.timeout(ms)].filter(Boolean)
  const limited = signals.length > 1 ? AbortSignal.any(signals) : signals[0]
  const traceDir = mkdtempSync(join(tmpdir(), 'legan-fetch-'))
  const trace = join(traceDir, 'packet')
  try {
    const said = await git(['fetch', '-q', '--refmap=', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', repo.remote, ref], {
      cwd: repo.path,
      timeout: ms,
      signal: limited,
      env: { GIT_TRACE_PACKET: trace },
    })
    signal?.throwIfAborted()
    if (limited?.aborted) return { ...said, ok: false, timedOut: true, hasPackets: false, commit: null, defaultBranch: null }
    let text = ''
    try { text = readFileSync(trace, 'utf8') } catch {}
    return { ...said, ...parseRemote(text, ref) }
  } finally {
    rmSync(traceDir, { recursive: true, force: true })
  }
}

export async function newestOnRemote(repo, { signal, ms }) {
  const limited = AbortSignal.any([signal, AbortSignal.timeout(ms)])
  const branch = `refs/heads/${repo.defaultBranch}`
  const ask = async (args, env) => {
    const said = await git(args, { cwd: repo.path, timeout: ms, signal: limited, env })
    limited.throwIfAborted()
    return said
  }
  const fetched = await fetchRemoteRef(repo, branch, { signal: limited, ms })
  limited.throwIfAborted()
  let commit = fetched.ok ? fetched.commit : null
  if (fetched.ok && !fetched.hasPackets) {
    const { ok, stdout } = await ask(['ls-remote', '--exit-code', repo.remote, branch])
    const [found] = stdout.split('\n').map(line => line.split('\t')).find(([, name]) => name === branch) ?? []
    commit = ok ? found : null
  }
  if (!fetched.ok || !COMMIT.test(commit)) throw new Error('The remote named no commit for this branch.')
  const isHere = async () => (await ask(['cat-file', '-e', `${commit}^{commit}`], HERE)).ok
  if (!await isHere()) throw new Error('The newest commit did not arrive.')
  return commit
}
