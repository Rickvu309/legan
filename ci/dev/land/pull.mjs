import { conditionalReader } from '../poll.mjs'

const REPO = 'repos/{owner}/{repo}'
const PAGE = 100

const pullOf = p => ({
  id: p.node_id,
  number: p.number,
  url: p.html_url,
  title: p.title,
  state: p.merged_at ? 'MERGED' : p.state.toUpperCase(),
  baseRefName: p.base.ref,
  headRefName: p.head.ref,
  headRefOid: p.head.sha,
  mergeSha: p.merge_commit_sha,
  mergeStateStatus: (p.mergeable_state ?? 'unknown').toUpperCase(),
  autoMergeRequest: p.auto_merge ?? null,
  draft: p.draft === true,
})

const CONCLUSIONS = { success: 'pass', neutral: 'pass', skipped: 'skip' }
const STATUSES = { success: 'pass', failure: 'fail', error: 'fail' }

export const runCheck = (c, workflow) => ({
  name: c.name,
  workflow,
  state: c.status === 'completed' ? CONCLUSIONS[c.conclusion] ?? 'fail' : 'wait',
  url: c.details_url,
  started: c.started_at,
})
const statusCheck = s => ({ name: s.context, state: STATUSES[s.state] ?? 'wait', url: s.target_url })

const numberIn = target => Number(target.match(/^#?(\d+)$/)?.[1] ?? target.match(/^https?:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/(\d+)/)?.[1]) || null

const notFound = r => /\(HTTP 404\)/.test(r.stderr)

export function pullReader(gh, fail) {
  const cached = conditionalReader((...args) => gh('api', ...args))
  const parsed = (r, what) => {
    if (!r.ok) fail(`Could not read ${what}: ${r.stderr.trim().split('\n')[0]}`)
    try {
      return JSON.parse(r.stdout)
    } catch {
      return fail(`Could not read ${what}: GitHub's answer was not JSON.`)
    }
  }
  const list = async (branch, state) =>
    parsed(await gh('api', `${REPO}/pulls?state=${state}&head={owner}%3A${encodeURIComponent(branch)}&per_page=${PAGE}`), `the pull requests of ${branch}`).map(pullOf)
  const pages = async (route, key, what) => {
    const all = []
    for (let page = 1; ; page++) {
      const items = parsed(await cached(`${route}per_page=${PAGE}&page=${page}`), what)[key]
      all.push(...items)
      if (items.length < PAGE) return all
    }
  }
  const pull = async number => {
    const r = await gh('api', `${REPO}/pulls/${number}`)
    return notFound(r) ? null : pullOf(parsed(r, `#${number}`))
  }
  const written = (method, route, fields) => gh.single('api', ...method, route, ...fields)
  return {
    pull,
    create: async ({ branch, title, bodyFile, draft }) => {
      const r = await written([], `${REPO}/pulls`, ['-f', `title=${title}`, '-f', `head=${branch}`, '-f', 'base=main', '-F', `body=@${bodyFile}`, ...(draft ? ['-F', 'draft=true'] : []), '--jq', '{number: .number, url: .html_url}'])
      return r.ok && !r.limited ? { ...r, pull: JSON.parse(r.stdout) } : r
    },
    change: (number, { title, bodyFile }) =>
      written(['-X', 'PATCH'], `${REPO}/pulls/${number}`, [...(title ? ['-f', `title=${title}`] : []), ...(bodyFile ? ['-F', `body=@${bodyFile}`] : []), '--silent']),
    open: async branch => (await list(branch, 'open'))[0] ?? null,
    find: async target => {
      const known = numberIn(target)
      if (known) return pull(known)
      const pulls = await list(target, 'all')
      const found = pulls.find(p => p.state === 'OPEN') ?? pulls[0]
      return found ? pull(found.number) : null
    },
    finished: async (sha, name) =>
      (await pages(`${REPO}/commits/${sha}/check-runs?check_name=${encodeURIComponent(name)}&`, 'check_runs', `the ${name} check of ${sha.slice(0, 7)}`)).filter(c => c.name === name && c.status === 'completed').map(c => c.details_url),
    checks: async sha => {
      const what = `the checks of ${sha.slice(0, 7)}`
      const runs = await pages(`${REPO}/commits/${sha}/check-runs?`, 'check_runs', what)
      const statuses = await pages(`${REPO}/commits/${sha}/status?`, 'statuses', what)
      const workflows = new Map((await pages(`${REPO}/actions/runs?head_sha=${sha}&`, 'workflow_runs', what)).map(w => [w.check_suite_id, w]))
      const ofPull = runs.filter(c => workflows.get(c.check_suite?.id)?.event !== 'workflow_dispatch')
      return [...ofPull.map(c => runCheck(c, workflows.get(c.check_suite?.id)?.name)), ...statuses.map(statusCheck)]
    },
  }
}
