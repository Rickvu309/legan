import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { issues } from '../issues.mjs'
import { hasAgent, invalidJob } from '../work.mjs'
import { fakeGitHub, REPOSITORY } from './fake-github.mjs'

const issue = { kind: 'Issue', number: 42, title: '--help', state: 'OPEN', url: 'https://github.com/Acme/app/issues/42', body: 'Hello', comments: { totalCount: 0, nodes: [] } }
const answer = (item, extra = {}) => ({ data: { repository: { nameWithOwner: 'Acme/app', hasIssuesEnabled: true, issueOrPullRequest: item, ...extra } } })
const read = (hub, query = 42) => issues({ repository: REPOSITORY, query }, { repo: hub.repo, commands: { gh: hub.gh }, secrets: ['my-secret-value'] })

test('a revoked reader stops before calling GitHub', async t => {
  const hub = fakeGitHub(t)
  const result = await issues({ repository: REPOSITORY, query: 42 }, {
    repo: hub.repo, commands: { gh: hub.gh },
    checkAccess: async () => { throw Object.assign(new Error(), { code: 'factory_access_lost' }) },
  })
  assert.deepEqual(result, { type: 'stopped' })
  assert.deepEqual(hub.read().calls, [])
})

test('only read queries go to gh and outside text stays bounded, visible and redacted', async t => {
  const hub = fakeGitHub(t)
  const body = 'my-\u200bsecret-value\u202e\u{e0041}<!--bad--> ghp_abcdefghijklmnopqrstuv <script>bad</script>\n' + 'x'.repeat(65000)
  const hostile = { ...issue, body, author: { login: 'my-secret-value' }, comments: { totalCount: 20, nodes: Array.from({ length: 10 }, () => ({ body })) } }
  hub.set(() => ({ graphql: { 42: answer(hostile), undefined: { data: { ...answer(null).data, search: { issueCount: 23, nodes: [{ ...issue, url: 'https://github.com/acme/apps/issues/42' }, ...Array.from({ length: 20 }, () => ({ ...issue }))] } } } } }))
  const found = await read(hub, '-flag')
  assert.equal(found.issueRead.choices.length, 14)
  assert.equal(found.issueRead.omitted, 9)
  const result = await read(hub)
  const kept = result.issueRead.issue
  assert.equal(kept.title, '--help')
  assert.equal(kept.text.length, 8000)
  assert.equal(kept.cut, true)
  assert.equal(kept.comments.length, 8)
  assert.equal(kept.omitted, 12)
  assert.ok(kept.comments.every(one => one.cut && one.text.length === 2000))
  assert.doesNotMatch(JSON.stringify(result), /bad|secret-value|ghp_|\p{Cf}/u)
  for (const args of hub.read().calls) {
    assert.deepEqual(args.slice(0, 4), ['api', 'graphql', '--hostname', 'github.com'])
    assert.ok(args.includes('owner=acme') && args.includes('name=app'))
    assert.ok(!args.includes('--help') && !args.includes('-flag'))
    assert.ok(args.some(arg => arg.startsWith('query=query(')))
  }
})

test('lookalike repositories, moved issues, closed issues, deleted issues, disabled issues and pull requests cannot become a draft', async t => {
  const hub = fakeGitHub(t)
  hub.set(() => ({ graphql: { 42: [
    answer(issue, { nameWithOwner: 'acme/apps' }), answer({ ...issue, url: 'https://github.com/acme/app2/issues/42' }), answer({ ...issue, number: 43 }),
    answer({ ...issue, state: 'CLOSED' }), answer(null), answer(null, { hasIssuesEnabled: false }), answer({ kind: 'PullRequest' }),
  ] } }))
  for (const problem of [/moved/, /moved/, /moved/, /closed/, /deleted/, /turned off/, /pull request/]) assert.match((await read(hub)).error, problem)
  for (const [code, message, expected] of [[4, 'credentials', /auth login/], [1, 'HTTP 403', /can’t read/], [1, 'API rate limit exceeded', /rate limit/], [1, 'cannot connect', /reach GitHub/]]) {
    hub.set(() => ({ trouble: { all: [code, message] } }))
    assert.match((await read(hub)).error, expected)
  }
})

test('invalid work never starts a command or an agent', async t => {
  const hub = fakeGitHub(t)
  const job = { action: 'issues', repository: REPOSITORY, query: 42 }
  assert.equal(hasAgent(job), false)
  assert.equal(invalidJob(job), null)
  for (const query of [-1, 0, 1.1, 2 ** 31, 'repo:a/b', 'a'.repeat(121), '--help;echo x']) {
    assert.ok(invalidJob({ ...job, query }))
    assert.equal((await read(hub, query)).type, 'failed')
  }
  for (const repository of ['github.com/a/..', 'github.com.evil/a/b', 'github.com/-R/b']) assert.ok(invalidJob({ ...job, repository }))
  assert.deepEqual(hub.read().calls, [])
})

test('GitHub examples and unfinished tags stay visible, closed hidden blocks say what was cut', async t => {
  const hub = fakeGitHub(t)
  const items = [
    'The `<script>` tag breaks the page.\nSteps: open it.',
    'Mention `<!--` or `<!--example-->` and `<style>x</style>`.',
    '~~~html\n<iframe>example</iframe>\n~~~\nSteps',
    '```html\n<!--example-->\n```',
    'Unfinished <!-- still visible',
    'Unfinished <script>still visible',
  ]
  const body = 'a<!--hide--><!--hide--!><STYLE>css</style><iframe>hidden</iframe><script>code</script>b'
  hub.set(() => ({ graphql: { 42: answer({ ...issue, body, comments: { totalCount: items.length, nodes: items.map(text => ({ body: text })) } }) } }))
  const { issue: kept } = (await read(hub)).issueRead
  assert.deepEqual(kept.comments.map(one => one.text), items)
  assert.ok(kept.comments.every(one => !one.cut))
  assert.equal(kept.text, 'ab')
  assert.equal(kept.cut, true)
})

test('emoji and Persian joiners stay readable while blank cells and split secrets are removed', async t => {
  const hub = fakeGitHub(t)
  const visible = '👨‍👩‍👧‍👦 می‌روم ❤️'
  const body = visible + '\uFE0F\u2800\u200d a\u200cb ghp_abc\u200ddefghijklmnopqrstuv my-se\ufe0fcret-value ghp_abcdefghijklmnopqrst1\ufe0fuvwxyz'
  hub.set(() => ({ graphql: { 42: answer({ ...issue, body }) } }))
  const { text, cut } = (await read(hub)).issueRead.issue
  assert.equal(text, visible + ' ab [redacted] [redacted] [redacted]')
  assert.equal(cut, true)
})

test('thousands of unfinished tags take bounded time', { timeout: 3500 }, async t => {
  const hub = fakeGitHub(t)
  const body = '<script '.repeat(8192)
  hub.set(() => ({ graphql: { 42: answer({ ...issue, body, comments: { totalCount: 8, nodes: Array.from({ length: 8 }, () => ({ body })) } }) } }))
  const start = performance.now()
  const kept = (await read(hub)).issueRead.issue
  assert.ok(performance.now() - start < 2500)
  assert.equal(kept.comments.length, 8)
  assert.equal(kept.text.length, 8000)
})

test('a stray backtick leaves later hidden comments out of the visible text', async t => {
  const hub = fakeGitHub(t)
  const body = 'Type ` here <!-- hidden --> then retry'
  hub.set(() => ({ graphql: { 42: answer({ ...issue, body }) } }))
  assert.equal((await read(hub)).issueRead.issue.text, 'Type ` here then retry')
})
