import { spawnSync } from 'node:child_process'
import { parseArgs } from 'node:util'

export const summary = 'List every open PR that is or was in the merge queue, queued with its position or removed with the reason and its group run; --remove <n> takes your PR out'

const USAGE = 'Usage: node ci/dev.mjs queue [--base <branch>] [--json] | queue --remove <n>'
const RED = new Set(['failure', 'cancelled', 'timed_out'])

const QUERY = `query($owner: String!, $name: String!, $base: String!) { repository(owner: $owner, name: $name) {
  mergeQueue(branch: $base) { entries(first: 100) { nodes { position state enqueuedAt pullRequest { number } } } }
  pullRequests(states: OPEN, baseRefName: $base, first: 100, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { number title
    timelineItems(last: 1, itemTypes: [ADDED_TO_MERGE_QUEUE_EVENT, REMOVED_FROM_MERGE_QUEUE_EVENT]) { nodes { __typename ... on AddedToMergeQueueEvent { createdAt } ... on RemovedFromMergeQueueEvent { createdAt reason } } } } } } }`

const ENTRY = `query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) {
  id number title state baseRefName mergeQueueEntry { position state } } } }`
const DEQUEUE = 'mutation($id: ID!) { dequeuePullRequest(input: { id: $id }) { mergeQueueEntry { position } } }'

function remove(gh, io, number) {
  if (!/^\d+$/.test(number)) {
    io.err(`--remove takes a PR number, not ${number}.\n${USAGE}`)
    return 2
  }
  const pull = gh('api', 'graphql', '-F', `number=${number}`, '-F', 'owner={owner}', '-F', 'name={repo}', '-f', `query=${ENTRY}`).data.repository.pullRequest
  if (!pull) {
    io.err(`There is no PR #${number}. Nothing was removed.`)
    return 1
  }
  if (!pull.mergeQueueEntry) {
    io.out(`#${number} is not in the merge queue (it is ${pull.state.toLowerCase()}). Nothing was removed.`)
    return 1
  }
  gh('api', 'graphql', '-f', `id=${pull.id}`, '-f', `query=${DEQUEUE}`)
  io.out(`Removed #${number} ${pull.title} from the merge queue of ${pull.baseRefName}, where it was at position ${pull.mergeQueueEntry.position}. It stays open; queue it again with node ci/dev.mjs land --follow --pr ${number}.`)
  return 0
}

const words = reason => String(reason ?? 'no reason given').toLowerCase().replaceAll('_', ' ')

export function queueRows(repository, runs, base = 'main') {
  const entries = new Map(repository.mergeQueue?.entries.nodes.map(e => [e.pullRequest.number, e]) ?? [])
  const rows = repository.pullRequests.nodes.flatMap(pull => {
    const entry = entries.get(pull.number)
    if (entry) return [{ number: pull.number, title: pull.title, state: 'queued', position: entry.position, queue: entry.state, at: entry.enqueuedAt }]
    const event = pull.timelineItems.nodes[0]
    if (event?.__typename !== 'RemovedFromMergeQueueEvent') return []
    const run = runs.find(r => r.head_branch.startsWith(`gh-readonly-queue/${base}/pr-${pull.number}-`) && RED.has(r.conclusion) && Date.parse(r.created_at) <= Date.parse(event.createdAt))
    return [{ number: pull.number, title: pull.title, state: 'removed', reason: words(event.reason), run: run?.html_url ?? null, at: event.createdAt }]
  })
  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}

const line = row => row.state === 'queued'
  ? `#${row.number}  queued   position ${row.position}, since ${row.at}  ${row.title}`
  : `#${row.number}  removed  ${row.reason} at ${row.at}, ${row.run ?? 'no group run found'}  ${row.title}`

export async function run(argv, io) {
  let values
  try {
    values = parseArgs({ args: argv, options: { base: { type: 'string', default: 'main' }, json: { type: 'boolean' }, remove: { type: 'string' } } }).values
  } catch (e) {
    io.err(`${e.message}\n${USAGE}`)
    return 2
  }
  const gh = (...args) => {
    const r = spawnSync('gh', args, { cwd: io.cwd, env: io.env, encoding: 'utf8', maxBuffer: 2 ** 28 })
    if (r.error?.code === 'ENOENT') throw new Error('gh is not installed or not on PATH.')
    if (r.status !== 0) throw new Error(`gh ${args.slice(0, 2).join(' ')} failed: ${(r.stderr ?? '').trim().split('\n')[0]}`)
    return JSON.parse(r.stdout)
  }
  if (values.remove !== undefined) {
    try {
      return remove(gh, io, values.remove)
    } catch (e) {
      io.err(e.message)
      return 2
    }
  }
  let rows
  try {
    const repository = gh('api', 'graphql', '-F', 'owner={owner}', '-F', 'name={repo}', '-f', `base=${values.base}`, '-f', `query=${QUERY}`).data.repository
    const removed = repository.pullRequests.nodes.some(p => p.timelineItems.nodes[0]?.__typename === 'RemovedFromMergeQueueEvent')
    const runs = removed ? gh('api', 'repos/{owner}/{repo}/actions/runs?event=merge_group&per_page=100').workflow_runs.filter(r => r.name === 'ci') : []
    rows = queueRows(repository, runs, values.base)
  } catch (e) {
    io.err(e.message)
    return 2
  }
  if (values.json) {
    io.out(JSON.stringify(rows))
    return 0
  }
  for (const row of rows) io.out(line(row))
  const count = state => rows.filter(r => r.state === state).length
  io.out(rows.length
    ? `${count('queued')} queued and ${count('removed')} removed, of the open PRs into ${values.base}. Follow one to the merge: node ci/dev.mjs land --follow --pr <n>`
    : `No open PR into ${values.base} is or was in the merge queue.`)
  return 0
}
