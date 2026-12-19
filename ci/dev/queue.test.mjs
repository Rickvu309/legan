import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { after, test } from 'node:test'
import { queueRows, run } from './queue.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'legan-queue-test-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

const pull = (number, event) => ({ number, title: `pr ${number}`, timelineItems: { nodes: event ? [event] : [] } })
const added = at => ({ __typename: 'AddedToMergeQueueEvent', createdAt: at })
const removed = (at, reason = 'FAILED_CHECKS') => ({ __typename: 'RemovedFromMergeQueueEvent', createdAt: at, reason })
const REPOSITORY = {
  mergeQueue: { entries: { nodes: [
    { position: 1, state: 'AWAITING_CHECKS', enqueuedAt: '2026-12-19T06:10:00Z', pullRequest: { number: 701 } },
    { position: 2, state: 'QUEUED', enqueuedAt: '2026-12-19T06:12:00Z', pullRequest: { number: 702 } },
  ] } },
  pullRequests: { nodes: [
    pull(700),
    pull(701, added('2026-12-19T06:10:00Z')),
    pull(702, added('2026-12-19T06:12:00Z')),
    pull(703, removed('2026-12-19T06:11:00Z')),
    pull(704, removed('2026-12-19T06:05:00Z', 'MANUAL')),
  ] },
}
const RUNS = [
  { head_branch: 'gh-readonly-queue/main/pr-703-bbb', conclusion: null, created_at: '2026-12-19T06:20:00Z', html_url: 'https://github.com/o/r/actions/runs/9' },
  { head_branch: 'gh-readonly-queue/main/pr-703-aaa', conclusion: 'failure', created_at: '2026-12-19T06:07:00Z', html_url: 'https://github.com/o/r/actions/runs/8' },
  { head_branch: 'gh-readonly-queue/main/pr-7030-aaa', conclusion: 'failure', created_at: '2026-12-19T06:08:00Z', html_url: 'https://github.com/o/r/actions/runs/7' },
]

test('queueRows lists queued PRs with their position and removed ones with the reason and the red group run, newest first', () => {
  assert.deepEqual(queueRows(REPOSITORY, RUNS).map(r => [r.number, r.state, r.position ?? r.reason, r.run ?? null]), [
    [702, 'queued', 2, null],
    [703, 'removed', 'failed checks', 'https://github.com/o/r/actions/runs/8'],
    [701, 'queued', 1, null],
    [704, 'removed', 'manual', null],
  ])
})

test('queue reads the queue in one call and the group runs in a second only when a PR was removed', async () => {
  const bin = join(scratch, 'bin')
  mkdirSync(bin, { recursive: true })
  const log = join(scratch, 'gh.log')
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const fs = require('node:fs')
const args = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(log)}, args.slice(0, 2).join(' ') + '\\n')
if (args[1] === 'graphql') process.stdout.write(process.env.FAKE_REPOSITORY)
else process.stdout.write(JSON.stringify({ workflow_runs: ${JSON.stringify(RUNS.map(r => ({ ...r, name: 'ci' })))} }))
`)
  chmodSync(join(bin, 'gh'), 0o755)
  const call = async repository => {
    rmSync(log, { force: true })
    const lines = []
    const io = { out: l => lines.push(l), err: l => lines.push(l), cwd: scratch, env: { ...process.env, PATH: bin + delimiter + process.env.PATH, FAKE_REPOSITORY: JSON.stringify({ data: { repository } }) } }
    const code = await run([], io)
    return { code, lines, calls: (await import('node:fs')).readFileSync(log, 'utf8').trim().split('\n') }
  }
  const full = await call(REPOSITORY)
  assert.equal(full.code, 0)
  assert.deepEqual(full.calls, ['api graphql', 'api repos/{owner}/{repo}/actions/runs?event=merge_group&per_page=100'])
  assert.equal(full.lines[1], '#703  removed  failed checks at 2026-12-19T06:11:00Z, https://github.com/o/r/actions/runs/8  pr 703')
  assert.match(full.lines.at(-1), /^2 queued and 2 removed, of the open PRs into main\. Follow one to the merge: node ci\/dev\.mjs land --follow --pr <n>$/)
  const quiet = await call({ mergeQueue: { entries: { nodes: [] } }, pullRequests: { nodes: [pull(700)] } })
  assert.deepEqual(quiet.calls, ['api graphql'])
  assert.deepEqual(quiet.lines, ['No open PR into main is or was in the merge queue.'])
})
