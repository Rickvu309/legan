import { git } from './git.mjs'

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const HERE = { GIT_NO_LAZY_FETCH: '1' }

export async function newestOnRemote(repo, { signal, ms }) {
  const limited = AbortSignal.any([signal, AbortSignal.timeout(ms)])
  const branch = `refs/heads/${repo.defaultBranch}`
  const ask = async (args, env) => {
    const said = await git(args, { cwd: repo.path, timeout: ms, signal: limited, env })
    limited.throwIfAborted()
    return said
  }
  const { ok, stdout } = await ask(['ls-remote', '--exit-code', repo.remote, branch])
  const [commit] = stdout.split('\n').map(line => line.split('\t')).find(([, name]) => name === branch) ?? []
  if (!ok || !COMMIT.test(commit)) throw new Error('The remote named no commit for this branch.')
  const isHere = async () => (await ask(['cat-file', '-e', `${commit}^{commit}`], HERE)).ok
  if (await isHere()) return commit
  await ask(['fetch', '-q', '--refmap=', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', repo.remote, branch])
  if (!await isHere()) throw new Error('The newest commit did not arrive.')
  return commit
}
