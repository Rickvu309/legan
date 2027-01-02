import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { deliver } from '../deliver.mjs'
import { feedback } from '../feedback.mjs'
import { issues } from '../issues.mjs'
import { fakeGitHub } from './fake-github.mjs'

const found = spawnSync('gh', ['--version'], { encoding: 'utf8' })
const only = { skip: process.platform === 'win32' ? 'Windows keeps document work only' : found.error && !process.env.CI ? 'gh is not on this computer' : false }
const NOWHERE = 'http://127.0.0.1:9'

function ask(hub, args) {
  const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GH|GITHUB)_/.test(name)))
  const env = { ...own, GH_TOKEN: 'not-a-token', GH_CONFIG_DIR: hub.dir, HTTPS_PROXY: NOWHERE, https_proxy: NOWHERE, NO_PROXY: '', no_proxy: '', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' }
  const { stdout, stderr, error } = spawnSync('gh', args, { cwd: hub.dir, env, input: 'What was asked', encoding: 'utf8', timeout: 20_000 })
  assert.equal(error, undefined, String(error))
  return stdout + stderr
}

const understood = (hub, args) => assert.match(ask(hub, args), /proxyconnect|error connecting to/, `gh ${args.join(' ')}`)

test('the real gh knows every command, flag and field that a delivery uses', only, async t => {
  assert.equal(found.status, 0, found.stderr)
  const hub = fakeGitHub(t)
  const send = work => deliver({ ...hub.work, ...work }, { repo: hub.repo, commands: { gh: hub.gh } })
  assert.equal((await send({ options: { draft: true, reviewers: ['sue'] } })).type, 'done')
  assert.equal((await send({ options: { reviewers: ['sue'] } })).type, 'done')
  assert.equal((await send({ pullRequest: 1 })).type, 'done')
  const calls = hub.read().calls
  assert.deepEqual([...new Set(calls.map(call => call.slice(0, 2).join(' ')))].sort(), ['api graphql', 'api repos/acme/app/pulls/1/requested_reviewers', 'pr view'])
  for (const call of calls) understood(hub, call)
  understood(hub, ['repo', 'view', 'github.com/acme/app', '--json', 'nameWithOwner,defaultBranchRef'])
  assert.match(ask(hub, ['pr', 'view', '1', '-R', 'github.com/acme/app', '--json', 'number,noSuchField']), /Unknown JSON field: "noSuchField"/)
  assert.match(ask(hub, ['api', 'graphql', '--no-such-flag']), /unknown flag: --no-such-flag/)
  assert.match(ask(hub, ['auth', 'token', '--hostname', 'github.com']), /not-a-token/)
})

test('the real gh knows every command a reading of a pull request uses', only, async t => {
  assert.equal(found.status, 0, found.stderr)
  const hub = fakeGitHub(t)
  const head = 'ab'.repeat(20)
  const comment = { databaseId: 1, body: 'hi', createdAt: '2026-04-01T00:00:01.000Z', url: 'https://github.com/acme/app/pull/7#issuecomment-1', author: { login: 'ada', __typename: 'User' }, authorAssociation: 'MEMBER', viewerDidAuthor: false }
  hub.set(() => ({
    graphql: { 7: [
      { data: { repository: { pullRequest: { number: 7, url: 'https://github.com/acme/app/pull/7', state: 'OPEN', headRefOid: head } } } },
      { data: { repository: { pullRequest: {
        number: 7, url: 'https://github.com/acme/app/pull/7',
        reviewThreads: { totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
        reviews: { totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
        comments: { totalCount: 1, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [comment] },
      } } } },
      { data: { repository: { pullRequest: { number: 7, url: 'https://github.com/acme/app/pull/7', state: 'OPEN', headRefOid: head } } } },
    ] },
    rest: {
      [`repos/acme/app/commits/${head}/check-runs`]: { check_runs: [{ name: 'CI', conclusion: 'failure', details_url: 'https://github.com/acme/app/actions/runs/10/job/20', app: { slug: 'github-actions' } }], total_count: 1 },
      [`repos/acme/app/commits/${head}/status`]: { statuses: [] },
      'repos/acme/app/actions/jobs/20': { id: 20, name: 'CI', conclusion: 'failure', html_url: 'https://github.com/acme/app/actions/runs/10/job/20', steps: [{ name: 'Test', conclusion: 'failure' }] },
      'repos/acme/app/actions/jobs/20/logs': '2026-01-01T00:00:00.0000000Z ##[error] boom',
    },
  }))
  const event = await feedback({ action: 'feedback', order: 'wo_1', key: 'WO-1', attempt: 1, repository: 'github.com/acme/app', pullRequest: 7 }, { repo: hub.repo, commands: { gh: hub.gh } })
  assert.equal(event.type, 'done', JSON.stringify(event))
  const calls = hub.read().calls
  assert.ok(calls.length >= 4, String(calls.length))
  for (const call of calls) {
    understood(hub, call)
    assert.equal(call[0], 'api', call.join(' '))
    assert.equal(call.includes('-X') || call.includes('--method'), false, call.join(' '))
    assert.equal(call.some(arg => /mutation/i.test(arg)), false, call.join(' '))
    if (call[1] === 'graphql') assert.match(call.find(arg => arg.startsWith('query=')), /^query=query\(/)
    else assert.equal(call.some(arg => arg === '-f' || arg === '-F'), false, call.join(' '))
  }
})

test('the real gh accepts the issue search and read queries', only, async t => {
  const hub = fakeGitHub(t)
  for (const query of ['-flag', 42]) await issues({ repository: hub.repo.key, query }, { repo: hub.repo, commands: { gh: hub.gh } })
  const { calls } = hub.read()
  assert.equal(calls.length, 2)
  for (const call of calls) understood(hub, call)
})
