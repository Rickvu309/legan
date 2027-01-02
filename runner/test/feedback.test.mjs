import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { feedback } from '../feedback.mjs'
import { repo } from '../repos.mjs'
import { invalidJob } from '../work.mjs'
import { plainly, UNIX } from './builder.mjs'
import { REPOSITORY, fakeGitHub } from './fake-github.mjs'
import { setup } from './harness.mjs'

const HEAD = 'ab'.repeat(20)
const TOKEN = `ghp_${'a'.repeat(36)}`
const SPLIT = `ghp_${'b'.repeat(10)}\u200B${'b'.repeat(26)}`
const at = n => `2026-04-01T00:00:${String(n).padStart(2, '0')}.000Z`

const line = (id, body, extra = {}) => ({
  databaseId: id, body, createdAt: extra.at ?? at(id), url: extra.url ?? `https://github.com/acme/app/pull/7#discussion_r${id}`,
  author: { login: extra.login ?? 'ada', __typename: extra.bot ? 'Bot' : 'User' }, authorAssociation: extra.association ?? 'MEMBER', viewerDidAuthor: extra.viewer === true,
})
const review = (id, body, extra = {}) => ({ ...line(id, body, { ...extra, url: `https://github.com/acme/app/pull/7#pullrequestreview-${id}` }), state: extra.state ?? 'COMMENTED', submittedAt: extra.at ?? at(id) })
const note = (id, body, extra = {}) => line(id, body, { ...extra, url: extra.url ?? `https://github.com/acme/app/pull/7#issuecomment-${id}` })
const thread = (comments, extra = {}) => ({ isResolved: false, isOutdated: false, path: 'src/app.js', line: 12, ...extra, comments: { totalCount: comments.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes: comments } })
const page = ({ threads = [], reviews = [], notes = [], threadsNext = false, cursor = 'cursor1' } = {}) => ({
  data: { repository: { pullRequest: {
    number: 7, url: 'https://github.com/acme/app/pull/7',
    reviewThreads: { totalCount: threads.length, pageInfo: { hasNextPage: threadsNext, endCursor: cursor }, nodes: threads },
    reviews: { totalCount: reviews.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes: reviews },
    comments: { totalCount: notes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes: notes },
  } } },
})
const identity = (more = {}) => ({ data: { repository: { pullRequest: { number: 7, url: 'https://github.com/acme/app/pull/7', state: 'OPEN', headRefOid: HEAD, ...more } } } })

function use(t, graphql, rest = {}) {
  const hub = fakeGitHub(t)
  hub.set(() => ({ graphql: { 7: Array.isArray(graphql) ? [...graphql, identity()] : graphql }, rest }))
  return hub
}

const noChecks = {
  [`repos/acme/app/commits/${HEAD}/check-runs`]: { check_runs: [], total_count: 0 },
  [`repos/acme/app/commits/${HEAD}/status`]: { statuses: [] },
}

const ask = (hub, work = {}, options = {}) => feedback({
  action: 'feedback', order: 'wo_1', key: 'WO-1', attempt: 1, repository: REPOSITORY, pullRequest: 7, ...work,
}, { repo: hub.repo, commands: { gh: hub.gh }, ...options })

const longLog = () => {
  const lines = Array.from({ length: 200 }, (_, i) => `2026-01-01T00:00:00.0000000Z line-${i}${i === 0 ? ' STARTMARKER' : ''}${i === 199 ? ' ENDMARKER' : ''}`)
  lines[40] = `2026-01-01T00:00:00.0000000Z <!-- hidden ${TOKEN} secretword -->`
  lines[100] = `2026-01-01T00:00:00.0000000Z \u001b[31m##[error] boom ${TOKEN}\u001b[0m`
  return lines.join('\n')
}

const job = (id, name) => ({ id, name, conclusion: 'failure', html_url: `https://github.com/acme/app/actions/runs/10/job/${id}`, steps: [{ name: `${name} step`, conclusion: 'failure' }, { name: 'After', conclusion: 'skipped' }] })

function readsOnly(calls) {
  for (const call of calls) {
    assert.equal(call[0], 'api', call.join(' '))
    assert.equal(call.includes('-X') || call.includes('--method'), false, call.join(' '))
    assert.equal(call.some(arg => /mutation/i.test(arg)), false, call.join(' '))
    if (call[1] === 'graphql') assert.match(call.find(arg => arg.startsWith('query=')), /^query=query\(/)
    else assert.equal(call.some(arg => arg === '-f' || arg === '-F'), false, call.join(' '))
  }
}

test('an unresolved thread keeps its replies in order, and a resolved one is left out', async t => {
  const hub = use(t, [identity(), page({
    threads: [
      thread([line(1, 'first'), line(2, 'reply', { at: at(30) })], { path: 'src/app.js', line: 4 }),
      thread([line(3, 'settled')], { isResolved: true }),
      thread([line(4, 'old line', { at: at(5) })], { isOutdated: true, line: null }),
    ],
    reviews: [review(5, 'please change', { login: 'bea', association: 'COLLABORATOR', state: 'CHANGES_REQUESTED', at: at(20) }), review(6, 'older note', { login: 'bea', at: at(2) }), review(7, '', { login: 'cy', state: 'APPROVED', at: at(25) })],
    notes: [note(8, 'a general note', { login: 'dee', association: 'CONTRIBUTOR', bot: true, at: at(40) }), note(9, 'mine', { viewer: true, at: at(10) })],
  })], noChecks)
  const event = await ask(hub)
  assert.equal(event.type, 'done', JSON.stringify(event))
  assert.deepEqual(event.feedback.comments.map(item => [item.id, item.kind, item.author, item.role, item.bot ?? false, item.state ?? '', item.outdated ?? false, item.line ?? null]), [
    ['8', 'general', 'dee', 'other', true, '', false, null],
    ['1', 'line', 'ada', 'member', false, '', false, 4],
    ['2', 'line', 'ada', 'member', false, '', false, 4],
    ['5', 'review', 'bea', 'member', false, 'changes_requested', false, null],
    ['9', 'general', 'ada', 'member', false, '', false, null],
    ['4', 'line', 'ada', 'member', false, '', true, null],
  ])
  assert.equal(event.feedback.comments[1].path, 'src/app.js')
  assert.equal(event.feedback.head, HEAD)
  assert.equal(event.feedback.number, 7)
  assert.equal(event.feedback.unread, undefined)
  readsOnly(hub.read().calls)
})

const asked = (id, body) => review(id, body, { state: 'CHANGES_REQUESTED' })

async function listedOf(t, reviews) {
  const event = await ask(use(t, [identity(), page({ reviews })], noChecks))
  assert.equal(event.type, 'done', JSON.stringify(event))
  return event.feedback.comments.map(item => [item.id, item.state ?? '', item.text])
}

test('a request for changes stays listed after its author replies to a thread', async t => {
  assert.deepEqual(await listedOf(t, [asked(1, 'handle the empty list'), review(2, '')]), [['1', 'changes_requested', 'handle the empty list']])
})

test('comment reviews are listed beside the same person\u2019s request for changes', async t => {
  assert.deepEqual(await listedOf(t, [asked(1, 'handle the empty list'), review(2, 'and the long list'), review(3, 'one more thing')]), [
    ['3', 'commented', 'one more thing'],
    ['2', 'commented', 'and the long list'],
    ['1', 'changes_requested', 'handle the empty list'],
  ])
})

for (const state of ['APPROVED', 'DISMISSED']) test(`a later ${state} review takes the request for changes off the list, also after a reply`, async t => {
  assert.deepEqual(await listedOf(t, [asked(1, 'handle the empty list'), review(2, '', { state }), review(3, '')]), [])
})

test('only the newest of two requests for changes from one person is listed', async t => {
  assert.deepEqual(await listedOf(t, [asked(1, 'first request'), asked(2, 'second request')]), [['2', 'changes_requested', 'second request']])
})

test('a hidden comment, invisible characters and a token never arrive, including from a log', async t => {
  const hub = use(t, [identity(), page({ notes: [
    note(1, `visible <!-- ${TOKEN} hidden --> hel\u200Blo\u202E\u{E0001} ${SPLIT}`),
    note(2, '<!-- only hidden -->'),
    note(3, `keep <!-- legan-comment --> this`, { viewer: true }),
    note(4, 'ordinary from me', { viewer: true }),
  ] })], {
    [`repos/acme/app/commits/${HEAD}/check-runs`]: { check_runs: [{ name: 'CI', conclusion: 'failure', details_url: 'https://github.com/acme/app/actions/runs/10/job/20', app: { slug: 'github-actions' } }], total_count: 1 },
    [`repos/acme/app/commits/${HEAD}/status`]: { statuses: [] },
    'repos/acme/app/actions/jobs/20': job(20, 'CI'),
    'repos/acme/app/actions/jobs/20/logs': longLog(),
  })
  const lines = []
  const event = await ask(hub, {}, { log: line => lines.push(line) })
  assert.equal(event.type, 'done', JSON.stringify(event))
  const text = JSON.stringify(event.feedback)
  assert.equal(text.includes(TOKEN), false)
  assert.equal(text.includes('ghp_'), false)
  assert.equal(text.includes('secretword'), false)
  assert.equal(text.includes('hidden'), false)
  assert.equal(text.includes('\u200B'), false)
  assert.equal(text.includes('<!--'), false)
  assert.equal(text.includes('STARTMARKER'), false)
  assert.equal(text.includes('ENDMARKER'), false)
  assert.equal(text.includes('2026-01-01T00:00:00'), false)
  assert.match(event.feedback.comments.find(item => item.id === '1').text, /visible hello \[redacted\]/)
  assert.equal(event.feedback.comments.some(item => item.id === '2' || item.id === '3'), false)
  assert.equal(event.feedback.comments.find(item => item.id === '4').text, 'ordinary from me')
  assert.match(event.feedback.checks[0].log, /##\[error\] boom \[redacted\]/)
  assert.equal(event.feedback.checks[0].step, 'CI step')
  assert.equal(event.feedback.checks[0].cut, true)
  assert.equal(lines.some(line => line.includes(TOKEN) || line.includes('secretword') || line.includes('##[error]')), false)
})

test('a check from another provider has no log, and an expired actions log says why', async t => {
  const hub = use(t, [identity(), page({ notes: [note(1, 'hi')] })], {
    [`repos/acme/app/commits/${HEAD}/check-runs`]: { check_runs: [
      { name: 'CircleCI', conclusion: 'failure', details_url: 'https://circleci.com/gh/acme/app/1', html_url: 'https://circleci.com/gh/acme/app/1', app: { slug: 'circleci' } },
      { name: 'CI', conclusion: 'failure', details_url: 'https://github.com/acme/app/actions/runs/10/job/21', app: { slug: 'github-actions' } },
      { name: 'passed', conclusion: 'success', details_url: 'https://github.com/acme/app/actions/runs/10/job/22' },
    ], total_count: 3 },
    [`repos/acme/app/commits/${HEAD}/status`]: { statuses: [{ context: 'lint', state: 'error', target_url: 'http://example.com/lint' }] },
    'repos/acme/app/actions/jobs/21': job(21, 'CI'),
    'repos/acme/app/actions/jobs/21/logs': { status: 410, body: 'gone', exit: 1 },
  })
  const event = await ask(hub)
  assert.equal(event.type, 'done', JSON.stringify(event))
  const byName = Object.fromEntries(event.feedback.checks.map(check => [check.name, check]))
  assert.equal(byName.CircleCI.why, 'not_actions')
  assert.equal(byName.CircleCI.log, undefined)
  assert.equal(byName.CI.why, 'expired')
  assert.equal(byName.CI.log, undefined)
  assert.equal(byName.CI.step, 'CI step')
  assert.equal(byName.passed, undefined)
  assert.equal(byName.lint.why, 'not_actions')
  assert.equal(byName.lint.url, undefined)
  readsOnly(hub.read().calls)
})

test('checks that cannot be read still leave the comments, and the reverse', async t => {
  const denied = { status: 403, body: { message: 'Resource not accessible by integration' }, exit: 1 }
  const comments = [identity(), page({ notes: [note(1, 'still here')] })]
  const blocked = use(t, comments, { [`repos/acme/app/commits/${HEAD}/check-runs`]: denied, 'repos/acme/app/actions/runs': denied })
  const blockedEvent = await ask(blocked)
  assert.equal(blockedEvent.type, 'done', JSON.stringify(blockedEvent))
  assert.deepEqual(blockedEvent.feedback.unread, ['checks'])
  assert.equal(blockedEvent.feedback.comments[0].text, 'still here')
  assert.match(blockedEvent.text, /comment/)
  assert.match(blockedEvent.text, /checks could not be read/)

  const actions = use(t, comments, {
    [`repos/acme/app/commits/${HEAD}/check-runs`]: denied,
    'repos/acme/app/actions/runs': { workflow_runs: [{ id: 10, name: 'CI', conclusion: 'failure', head_sha: HEAD, html_url: 'https://github.com/acme/app/actions/runs/10' }] },
    'repos/acme/app/actions/runs/10/jobs': { jobs: [job(20, 'unit')] },
    'repos/acme/app/actions/jobs/20': job(20, 'unit'),
    'repos/acme/app/actions/jobs/20/logs': '2026-01-01T00:00:00.0000000Z ##[error] from actions',
  })
  const acted = await ask(actions)
  assert.deepEqual(acted.feedback.unread, ['checks'])
  assert.match(acted.text, /other checks may be missing/i)
  assert.equal(acted.feedback.checks[0].name, 'unit')
  assert.match(acted.feedback.checks[0].log, /##\[error\] from actions/)

  const quiet = use(t, [identity(), { raw: 'nope', exit: 1 }], {
    [`repos/acme/app/commits/${HEAD}/check-runs`]: { check_runs: [{ name: 'CircleCI', conclusion: 'failure', details_url: 'https://circleci.com/gh/acme/app/9', app: { slug: 'circleci' } }], total_count: 1 },
    [`repos/acme/app/commits/${HEAD}/status`]: { statuses: [] },
  })
  const reversed = await ask(quiet)
  assert.equal(reversed.type, 'done', JSON.stringify(reversed))
  assert.deepEqual(reversed.feedback.unread, ['comments'])
  assert.equal(reversed.feedback.checks[0].name, 'CircleCI')
  assert.equal(reversed.feedback.comments.length, 0)
})

test('comments past the limit are counted, and a pull request from another repository is refused', async t => {
  const notes = Array.from({ length: 45 }, (_, i) => note(i + 1, `note ${i + 1}`, { at: at(i + 1) }))
  const hub = use(t, [identity(), page({ notes })], noChecks)
  const event = await ask(hub)
  assert.equal(event.feedback.comments.length, 40)
  assert.equal(event.feedback.comments[0].id, '45')
  assert.equal(event.feedback.more.comments, 5)
  const other = use(t, [identity({ url: 'https://github.com/other/repo/pull/7', number: 7 })])
  const refused = await ask(other)
  assert.equal(refused.type, 'failed')
  assert.equal(refused.reason, 'pull_request_refused')
  assert.equal(JSON.stringify(refused).includes('other/repo'), false)
  const closed = use(t, [identity({ state: 'CLOSED' }), page({ notes: [note(1, 'after close')] })], noChecks)
  assert.match((await ask(closed)).error, /closed/i)
})

test('after a rename on GitHub, comments and failed checks are still read, and comments keep the address the work order knows', async t => {
  const moved = url => url.replace('/acme/app/', '/Acme/renamed/')
  const answer = body => ({ data: { repository: { nameWithOwner: 'Acme/renamed', pullRequest: { ...body.data.repository.pullRequest, url: moved(body.data.repository.pullRequest.url) } } } })
  const comment = note(1, 'rename me', { url: 'https://github.com/Acme/renamed/pull/7#issuecomment-1' })
  const hub = use(t, [answer(identity()), answer(page({ notes: [comment] })), answer(identity())], {
    [`repos/Acme/renamed/commits/${HEAD}/check-runs`]: { total_count: 1, check_runs: [{ name: 'test', conclusion: 'failure', details_url: 'https://github.com/Acme/renamed/actions/runs/10/job/5', app: { slug: 'github-actions' } }] },
    [`repos/Acme/renamed/commits/${HEAD}/status`]: { statuses: [] },
    'repos/Acme/renamed/actions/jobs/5': job(5, 'test'),
    'repos/Acme/renamed/actions/jobs/5/logs': { raw: 'boom' },
  })
  const event = await ask(hub)
  assert.equal(event.type, 'done', JSON.stringify(event))
  assert.deepEqual(event.feedback.comments.map(item => item.url), ['https://github.com/acme/app/pull/7#issuecomment-1'])
  assert.equal(event.feedback.checks[0].log, 'boom')
})

test('a stop ends the read, and the hourly limit uses the reset time', async t => {
  const hanging = use(t, 'hang')
  const controller = new AbortController()
  const pending = ask(hanging, {}, { signal: controller.signal })
  await wait(30)
  controller.abort()
  assert.equal((await pending).type, 'stopped')
  const reset = Math.floor(Date.now() / 1000) + 12 * 60
  const limited = use(t, [{ raw: `HTTP/2.0 403\r\nx-ratelimit-reset: ${reset}\r\n\r\n{"message":"API rate limit exceeded"}`, exit: 1 }])
  const event = await ask(limited)
  assert.equal(event.reason, 'pull_request_refused')
  assert.equal(event.error, "GitHub's hourly limit is used up. Wait up to 12 minutes, then try again.")
})

test('terminal colour around an answer is ignored', async t => {
  const paint = value => ({ raw: `HTTP/2.0 200 OK\r\n\r\n\u001b[1;38m${JSON.stringify(value)}\u001b[m\n` })
  const hub = use(t, [paint(identity()), paint(page({ notes: [note(1, 'still here')] }))], noChecks)
  const event = await ask(hub)
  assert.equal(event.type, 'done', JSON.stringify(event))
  assert.equal(event.feedback.comments[0].text, 'still here')
  assert.equal(event.feedback.head, HEAD)
  assert.equal(JSON.stringify(event.feedback).includes('\u001b'), false)
})

test('a missing tool, a missing repository and a repository that is not on GitHub are refused before a request', async t => {
  const hub = use(t, [identity()])
  assert.equal((await ask(hub, {}, { commands: { gh: join(hub.dir, 'missing') } })).reason, 'gh_missing')
  assert.equal((await ask(hub, {}, { repo: null })).reason, 'repo_missing')
  assert.equal((await ask(hub, { repository: 'git.example.com/acme/app' })).reason, 'not_github')
  assert.equal(hub.read().calls.length, 0)
  assert.equal(invalidJob({ action: 'feedback', order: 'wo_1', key: 'WO-1', attempt: 1, repository: REPOSITORY, pullRequest: 7 }), null)
  assert.match(invalidJob({ action: 'feedback', order: 'wo_1', key: 'WO-1', attempt: 1, repository: REPOSITORY, pullRequest: 0 }), /cannot use/)
  assert.equal(invalidJob({ action: 'paint', order: 'wo_1', key: 'WO-1', attempt: 1, repository: REPOSITORY }), null)
})

test('feedback needs no agent, no sandbox and no task folder, and an unknown action is too old', UNIX, async t => {
  const ran = []
  const hub = use(t, [identity(), page({ notes: [note(1, 'from the runner')] })], {
    [`repos/acme/app/commits/${HEAD}/check-runs`]: { check_runs: [], total_count: 0 },
    [`repos/acme/app/commits/${HEAD}/status`]: { statuses: [] },
  })
  const ctx = await setup(t, { sandbox: { ...plainly, contained: command => { ran.push(command); return plainly.contained(command, { folder: ctx.dir }) } } })
  ctx.commands.gh = hub.gh
  hub.git('config', 'user.name', 'Test')
  hub.git('config', 'user.email', 'test@example.invalid')
  const added = []
  assert.equal(await repo(ctx.home, ['add', hub.path], line => added.push(line)), 0, added.join('\n'))
  const started = ctx.start()
  const unknown = ctx.backend.queueRun({ folder: 'old-1', agent: null, model: null, prompt: '', work: { action: 'paint', order: 'wo1', key: 'WO-1', attempt: 1, repository: REPOSITORY, pullRequest: 7 } })
  await ctx.backend.settled(unknown.id, 15_000)
  assert.match(ctx.backend.events(unknown.id).at(-1).error, /too old/)
  const run = ctx.backend.queueRun({ folder: 'read-1', agent: null, model: null, prompt: '', work: { action: 'feedback', order: 'wo_1', key: 'WO-1', attempt: 1, repository: REPOSITORY, pullRequest: 7 } })
  await ctx.backend.settled(run.id, 15_000)
  const done = ctx.backend.events(run.id).at(-1)
  assert.equal(done.type, 'done', JSON.stringify(done))
  assert.equal(done.feedback.comments[0].text, 'from the runner')
  assert.deepEqual(ran, [])
  assert.equal(existsSync(join(ctx.home.tasks, 'read-1')), false)
  assert.equal(started.lines.some(line => line.includes('from the runner')), false)
  const calls = hub.read().calls
  assert.deepEqual(calls.filter(call => call[0] === 'auth'), [['auth', 'token', '--hostname', 'github.com']])
  readsOnly(calls.filter(call => call[0] !== 'auth'))
})

function manyJobs(t, count, change = {}) {
  const jobs = Array.from({ length: count }, (_, i) => job(i + 1, String(i + 1).padStart(2, '0')))
  return use(t, [identity(), page()], {
    ...noChecks,
    [`repos/acme/app/commits/${HEAD}/check-runs`]: { check_runs: jobs.toReversed(), total_count: count },
    ...Object.fromEntries(jobs.flatMap(item => [[`repos/acme/app/actions/jobs/${item.id}`, item], [`repos/acme/app/actions/jobs/${item.id}/logs`, 'failed']])),
    ...change,
  })
}

test('only the first ten checks in name order ask for logs', async t => {
  const hub = manyJobs(t, 12)
  const { feedback, text } = await ask(hub)
  assert.match(text, /12 failed checks/)
  assert.equal(feedback.more.checks, 2)
  assert.deepEqual(hub.read().calls.flat().filter(arg => arg.endsWith('/logs')), feedback.checks.map((_, i) => `repos/acme/app/actions/jobs/${i + 1}/logs`))
})

for (const problem of ['rate limit', 'timeout']) test(`a ${problem} keeps earlier logs and stops asking`, async t => {
  const hub = manyJobs(t, 3, { 'repos/acme/app/actions/jobs/2/logs': problem === 'timeout' ? 'hang' : { status: 429, body: 'API rate limit exceeded', exit: 1 } })
  const { feedback } = await ask(hub, {}, { timeoutMs: 3000 })
  assert.deepEqual(feedback.checks.map(check => check.log ?? check.why), ['failed', 'not_readable', 'not_readable'])
  assert.equal(hub.read().calls.flat().some(arg => arg.includes('jobs/3')), false)
})

test('outside text keeps visible code, scripts and emoji without hidden data', async t => {
  const keep = 'می‌خواهم क्‍ष 👩‍💻 ❤️ if (x < y) { return z > 0 }'
  const hub = use(t, [identity(), page({ notes: [note(1, `${keep}\u{E0100}\u00ad\u034f\ufe01\u2065\u200d \u200c`)] })], noChecks)
  assert.equal((await ask(hub)).feedback.comments[0].text, keep)
})

test('large logs stay bounded even on a single error line', async t => {
  for (const unit of [' ', '<!--', '<script>', 'x <!-- hide --> <style>X</style>', 'a']) {
    const hub = manyJobs(t, 1, { 'repos/acme/app/actions/jobs/1/logs': '##[error] failed ' + unit.repeat(Math.ceil(2_000_000 / unit.length)) })
    const start = performance.now()
    const { feedback } = await ask(hub)
    assert.ok(performance.now() - start < 10000)
    assert.ok(feedback.checks[0].log.length <= 4000)
  }
})

test('a successful response can discuss GitHub errors', async t => {
  const words = 'not found, gh auth login, rate limit exceeded'
  const hub = use(t, [identity(), page({ notes: [note(1, words)] })], noChecks)
  assert.equal((await ask(hub)).feedback.comments[0].text, words)
})

test('each list finishes once even as another continues', async t => {
  const notes = [note(1, 'once')]
  const hub = use(t, [identity(), page({ notes, threadsNext: true }), page({ notes, threads: [thread([line(2, 'second page')])] }), identity()], noChecks)
  assert.deepEqual((await ask(hub)).feedback.comments.map(item => item.id), ['2', '1'])
})

test('structured GraphQL errors do not look like empty lists', async t => {
  const hub = use(t, [identity(), { ...page(), errors: [{ message: 'not found' }] }, identity()], noChecks)
  assert.deepEqual((await ask(hub)).feedback.unread, ['comments'])
})

test('unexamined statuses and runs are not counted as failures', async t => {
  for (const key of Object.keys(noChecks)) {
    const hub = use(t, [identity(), page(), identity()], { ...noChecks, [key]: { ...noChecks[key], total_count: 101 } })
    const { feedback } = await ask(hub)
    assert.deepEqual(feedback.unread, ['checks'])
    assert.equal(feedback.more, undefined)
  }
})

test('a moving head requires a new read', async t => {
  const hub = use(t, [identity(), page(), identity({ headRefOid: 'c'.repeat(40) })], noChecks)
  assert.match((await ask(hub)).error, /changed.*Read/i)
})

test('a log showing markup keeps the failure below it', async t => {
  const hub = manyJobs(t, 1, { 'repos/acme/app/actions/jobs/1/logs': 'expected <script> and <!--\n##[error] boom' })
  assert.match((await ask(hub)).feedback.checks[0].log, /boom/)
})

test('keys are hidden before the error window is chosen', async t => {
  const body = ['-----BEGIN RSA PRIVATE KEY-----', ...Array(80).fill('MIIEKEY' + 'A'.repeat(55)), '-----END RSA PRIVATE KEY-----', '##[error] failed'].map(line => at(1) + ' ' + line).join('\n')
  const event = await ask(manyJobs(t, 1, { 'repos/acme/app/actions/jobs/1/logs': body }))
  assert.doesNotMatch(JSON.stringify(event), /MIIEKEY/)
  assert.match(event.feedback.checks[0].log, /failed/)
})

test('secrets cannot hide behind markup, joiners or variation selectors', async t => {
  const split = by => TOKEN.slice(0, 13) + by + TOKEN.slice(13)
  const text = ['\u200C', '\u200D', '\u00AD', '\uFE0F', '\u180E', '\u034F'].map(split).join(' ')
  const hub = use(t, [identity(), page({ notes: [note(1, text + ' ' + split('<!-- x -->') + ' ' + split('<script>x</script>')), note(2, 'ok\u3164\u115f\uffa0\u2800\u061c\u{E0100}')] })], {
    ...noChecks,
    [`repos/acme/app/commits/${HEAD}/check-runs`]: { check_runs: [job(1, split('\u200D'))] },
    'repos/acme/app/actions/jobs/1': job(1, 'unit'),
    'repos/acme/app/actions/jobs/1/logs': text,
  })
  const event = await ask(hub)
  assert.doesNotMatch(JSON.stringify(event), /ghp_/)
  assert.equal(event.feedback.comments[0].text, 'ok')
})

test('two megabytes of untrusted text finish under a hard deadline', () => {
  const module = new URL('../feedback.mjs', import.meta.url)
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { hideHtml, usefulLog } from '${module.href}'
    import assert from 'node:assert/strict'
    for (const unit of [' ', '<!--', '<script>', ' <!-- x --> <SCRIPT>bad</script> visible ', 'lgg_', '\\x1b]8;;']) {
      const text = unit.repeat(Math.ceil(2_000_000 / unit.length))
      assert.ok(!hideHtml(text).includes('bad'))
      const result = usefulLog(text + '\\n##[error] final', [], false)
      assert.match(result.text, /final/)
    }
  `], { timeout: 12000, encoding: 'utf8' })
  assert.equal(child.status, 0, String(child.error ?? child.stderr))
})

test('markup removal cannot rebuild a hidden comment, and unrendered attributes remain plain words', async t => {
  const hub = use(t, [identity(), page({ notes: [note(1, '<!-<!-- x -->- rebuilt --> <details><p hidden>read this</p></details>')] })], noChecks)
  const { text } = (await ask(hub)).feedback.comments[0]
  assert.doesNotMatch(text, /<!--/)
  assert.match(text, /read this/)
})

test('a key cut by the limit never leaves a fragment in the log', async t => {
  const key = '-----BEGIN RSA PRIVATE KEY-----\n' + ('MIIEKEY' + 'A'.repeat(55) + '\n').repeat(80)
  const hub = manyJobs(t, 1, { 'repos/acme/app/actions/jobs/1/logs': '##[error] failed\n' + ' '.repeat(1_999_000) + '\n' + key })
  const event = await ask(hub)
  assert.doesNotMatch(JSON.stringify(event), /MIIEKEY/)
  assert.ok(event.feedback.checks[0].cut)
})

test('a failed check or status with no visible name is still a failure', async t => {
  const hub = use(t, [identity(), page()], {
    [`repos/acme/app/commits/${HEAD}/check-runs`]: { check_runs: [{ name: '\u00ad', conclusion: 'failure' }] },
    [`repos/acme/app/commits/${HEAD}/status`]: { statuses: [{ context: '\u200b', state: 'failure' }] },
  })
  assert.deepEqual((await ask(hub)).feedback.checks.map(check => check.name), ['Unnamed check', 'Unnamed check'])
})

for (const state of ['CLOSED', 'MERGED']) test(`a pull request that is ${state} at either end is refused`, async t => {
  for (const before of [true, false]) {
    const hub = use(t, before ? [identity({ state }), page()] : [identity(), page(), identity({ state })], noChecks)
    const result = await ask(hub)
    assert.equal(result.feedback, undefined)
    assert.match(result.error, new RegExp(state, 'i'))
    if (before) assert.equal(hub.read().calls.length, 1)
  }
})

test('the job log stops at two million UTF-8 bytes even with wide characters', async t => {
  const hub = manyJobs(t, 1, { 'repos/acme/app/actions/jobs/1/logs': '界'.repeat(670_000) + '\n##[error] beyond-the-limit' })
  const check = (await ask(hub)).feedback.checks[0]
  assert.equal(check.cut, true)
  assert.doesNotMatch(check.log, /beyond-the-limit|�/)
})

test('losing Factory access stops the reader before another GitHub call', async t => {
  const hub = use(t, [identity(), page()], noChecks)
  let calls = 0
  const event = await ask(hub, {}, { checkAccess: async () => {
    if (++calls === 2) throw Object.assign(new Error('Access ended.'), { code: 'factory_access_lost' })
  } })
  assert.deepEqual(event, { type: 'stopped' })
  assert.equal(hub.read().calls.length, 1)
})

test('a log is read only when its address names this repository exactly', async t => {
  const run = (id, url) => ({ name: `check ${id}`, conclusion: 'failure', details_url: url, app: { slug: 'github-actions' } })
  const hub = use(t, [identity(), page()], {
    [`repos/acme/app/commits/${HEAD}/check-runs`]: { total_count: 3, check_runs: [run(1, 'https://github.com/ACME/App/actions/runs/10/job/51'), run(2, 'https://github.com/acme/app2/actions/runs/10/job/52'), run(3, 'https://github.com/acme/app/runs/53')] },
    [`repos/acme/app/commits/${HEAD}/status`]: { statuses: [] },
    'repos/acme/app/actions/jobs/51': job(51, 'one'), 'repos/acme/app/actions/jobs/51/logs': 'first log',
    'repos/acme/app/actions/jobs/53': job(53, 'three'), 'repos/acme/app/actions/jobs/53/logs': 'third log',
  })
  const { feedback: read } = await ask(hub)
  assert.deepEqual(read.checks.map(({ name, log, why }) => [name, log ?? why]), [['check 1', 'first log'], ['check 2', 'not_readable'], ['check 3', 'third log']])
})
