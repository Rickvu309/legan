import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { findRun, run as liveDev, targetOf, verdictOf } from '../dev/live.mjs'
import { readList } from '../products.mjs'
import { LOCAL_ONLY, parseSteps, readSteps } from './core/steps.mjs'
import { familyTag } from './core/session.mjs'
import { addressOf, checkAccount, filesHolding, ownSteps, signedAt, signedLinkSteps, signedPlaces, mint, run, SECRET, sessionFromEnv, siteOf, STEPS, summaryMarkdown, WORKSPACE_NAME, WORKSPACE_SLUGS } from './live.mjs'

const [WORKSPACE_SLUG, HYPHEN_SLUG] = WORKSPACE_SLUGS
const { products: PRODUCTS } = readList(join(import.meta.dirname, '..', '..'))
const keysOf = products => products.map(product => product.key)
const OPEN = keysOf(PRODUCTS.filter(product => product.open))
const CLOSED = keysOf(PRODUCTS.filter(product => !product.open))

const TOKEN = 'Ab3_dEf9-ghIJklMNop0qrsTUvwxYZ12345678abcde'
const WORKFLOW = readFileSync(join(import.meta.dirname, '..', '..', '.github', 'workflows', 'live.yml'), 'utf8')

const ioOf = (env = {}) => {
  const lines = []
  return { lines, io: { out: line => lines.push(String(line)), err: line => lines.push(String(line)), env, cwd: mkdtempSync(join(tmpdir(), 'live-test-')) } }
}

const fakeApi = answers => {
  const calls = []
  let session = ''
  return {
    calls,
    site: 'https://legan.test',
    session: () => session,
    json: async (method, path, body) => {
      calls.push(`${method} ${path}`)
      const answer = answers[`${method} ${path}`]
      const value = typeof answer === 'function' ? answer(body) : answer
      if (value?.session !== undefined) session = value.session
      return value ?? { status: 404, data: null }
    },
  }
}

const own = { status: 200, data: { account: { id: 'acct_1', email: 'ci@legan.test' }, workspace: { slug: WORKSPACE_SLUG, name: WORKSPACE_NAME } } }

test('the secret is read as the bare value or the cookie pair, and a wrong one is refused without echoing it', () => {
  assert.equal(sessionFromEnv(undefined), null)
  assert.equal(sessionFromEnv('  \n'), null)
  assert.equal(sessionFromEnv(TOKEN), TOKEN)
  assert.equal(sessionFromEnv(`__Host-legan_session=${TOKEN}\n`), TOKEN)
  assert.equal(sessionFromEnv(`Cookie: a=b; __Host-legan_session=${TOKEN}`), TOKEN)
  assert.throws(() => sessionFromEnv('not-a-session-value'), error => !error.message.includes('not-a-session-value'))
})

test('a check without the secret skips with a clear message, exits 0 and writes the verdict', async () => {
  const { lines, io } = ioOf()
  const summaryFile = join(io.cwd, 'step-summary.md')
  io.env.GITHUB_STEP_SUMMARY = summaryFile
  assert.equal(await run(['check', '--out', 'out'], io), 0)
  assert.match(lines.at(-1), new RegExp(`skipped\\. skipped: ${SECRET} is not set`))
  const record = JSON.parse(readFileSync(join(io.cwd, 'out', 'summary.json'), 'utf8'))
  assert.equal(record.verdict, 'skipped')
  assert.equal(record.code, 0)
  assert.match(readFileSync(summaryFile, 'utf8'), /### live site: skipped/)
})

test('a malformed secret is refused with exit 2 and never printed', async () => {
  const { lines, io } = ioOf({ [SECRET]: 'leaked-looking-value' })
  assert.equal(await run(['check', '--out', 'out'], io), 2)
  assert.ok(!lines.join('\n').includes('leaked-looking-value'))
  assert.ok(!readFileSync(join(io.cwd, 'out', 'summary.json'), 'utf8').includes('leaked-looking-value'))
})

test('only a session of the workspace Legan CI check at /legancicheck or /legan-ci-check is driven', async () => {
  assert.deepEqual(WORKSPACE_SLUGS, ['legancicheck', 'legan-ci-check'])
  assert.deepEqual(await checkAccount(fakeApi({ 'GET /auth/session': own })), { ok: true, slug: WORKSPACE_SLUG })
  const hyphen = { status: 200, data: { account: { id: 'acct_5' }, workspace: { slug: HYPHEN_SLUG, name: WORKSPACE_NAME } } }
  assert.deepEqual(await checkAccount(fakeApi({ 'GET /auth/session': hyphen })), { ok: true, slug: HYPHEN_SLUG })
  const near = await checkAccount(fakeApi({ 'GET /auth/session': { status: 200, data: { account: { id: 'acct_6' }, workspace: { slug: 'legan-cicheck', name: WORKSPACE_NAME } } } }))
  assert.equal(near.code, 2)
  assert.match(near.line, /at \/legancicheck or \/legan-ci-check,/)
  const expired = await checkAccount(fakeApi({ 'GET /auth/session': { status: 401, data: null } }))
  assert.equal(expired.code, 1)
  assert.match(expired.line, /expired.*live mint/)
  const person = await checkAccount(fakeApi({ 'GET /auth/session': { status: 200, data: { account: { id: 'acct_2', email: 'someone@example.com' }, workspace: { slug: 'acme', name: 'Acme' } } } }))
  assert.equal(person.code, 2)
  assert.ok(!person.line.includes('acme') && !person.line.includes('someone'))
  const renamed = await checkAccount(fakeApi({ 'GET /auth/session': { status: 200, data: { account: { id: 'acct_3' }, workspace: { slug: WORKSPACE_SLUG, name: 'Other' } } } }))
  assert.equal(renamed.code, 2)
  assert.equal((await checkAccount(fakeApi({ 'GET /auth/session': { status: 200, data: { account: { id: 'acct_4' }, workspace: null } } }))).code, 2)
})

test('the evidence scan finds the session in any file, text or binary, at any depth', () => {
  const dir = mkdtempSync(join(tmpdir(), 'live-scan-'))
  mkdirSync(join(dir, 'before'))
  writeFileSync(join(dir, 'steps.json'), '[]')
  writeFileSync(join(dir, 'before', 'shot.png'), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from(TOKEN)]))
  assert.deepEqual(filesHolding(dir, TOKEN), [join(dir, 'before', 'shot.png')])
  assert.deepEqual(filesHolding(join(dir, 'missing'), TOKEN), [])
  writeFileSync(join(dir, 'tag.txt'), `x ${familyTag(TOKEN)} y`)
  assert.ok(filesHolding(dir, TOKEN, familyTag(TOKEN)).includes(join(dir, 'tag.txt')))
  assert.ok(!filesHolding(dir, TOKEN).includes(join(dir, 'tag.txt')))
})

test('mint creates the workspace, checks its address and saves the session with mode 600', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'live-mint-')), 'session')
  let workspace = null
  const api = fakeApi({
    'POST /auth/start': { status: 204, data: null },
    'POST /auth/verify': body => body.code === '123456' ? { status: 200, data: { account: { id: 'acct_1' }, workspace: null }, session: TOKEN } : { status: 400, data: null },
    'POST /auth/workspace': body => {
      workspace = { slug: WORKSPACE_SLUG, name: body.name }
      return { status: 201, data: { workspace } }
    },
    'GET /auth/session': () => ({ status: 200, data: { account: { id: 'acct_1' }, workspace } }),
  })
  const asked = []
  assert.deepEqual(await mint({ site: 'https://legan.test', email: 'ci@legan.test', file, ask: async question => (asked.push(question), ' 123456 '), api }), { slug: WORKSPACE_SLUG })
  assert.equal(workspace.name, WORKSPACE_NAME)
  assert.equal(readFileSync(file, 'utf8'), `__Host-legan_session=${TOKEN}\n`)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.ok(!asked.join('').includes(TOKEN))
})

test('mint signs out and saves nothing when the address comes out as neither /legancicheck nor /legan-ci-check', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'live-mint-')), 'session')
  const api = fakeApi({
    'POST /auth/start': { status: 204, data: null },
    'POST /auth/verify': { status: 200, data: { account: { id: 'acct_1' }, workspace: null }, session: TOKEN },
    'POST /auth/workspace': { status: 409, data: { error: { code: 'slug_taken' } } },
    'POST /auth/sign-out': { status: 204, data: null, session: '' },
  })
  await assert.rejects(mint({ site: 'https://legan.test', email: 'ci@legan.test', file, ask: async () => '123456', api }), /slug_taken.*signed out/)
  assert.ok(api.calls.includes('POST /auth/sign-out'))
  assert.throws(() => statSync(file))
  const other = fakeApi({
    'POST /auth/start': { status: 204, data: null },
    'POST /auth/verify': { status: 200, data: { account: { id: 'acct_1' }, workspace: { slug: 'acme', name: 'Acme' } }, session: TOKEN },
    'GET /auth/session': { status: 200, data: { account: { id: 'acct_1' }, workspace: { slug: 'acme', name: 'Acme' } } },
    'POST /auth/sign-out': { status: 204, data: null, session: '' },
  })
  await assert.rejects(mint({ site: 'https://legan.test', email: 'ci@legan.test', file, ask: async () => '123456', api: other }), /not saved/)
  assert.ok(!other.calls.includes('POST /auth/workspace'))
  assert.throws(() => statSync(file))
})

test('mint says so when the server refuses the sign-out, and still saves nothing', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'live-mint-')), 'session')
  const api = fakeApi({
    'POST /auth/start': { status: 204, data: null },
    'POST /auth/verify': { status: 200, data: { account: { id: 'acct_1' }, workspace: { slug: 'acme', name: 'Acme' } }, session: TOKEN },
    'GET /auth/session': { status: 200, data: { account: { id: 'acct_1' }, workspace: { slug: 'acme', name: 'Acme' } } },
    'POST /auth/sign-out': { status: 415, data: null },
  })
  await assert.rejects(mint({ site: 'https://legan.test', email: 'ci@legan.test', file, ask: async () => '123456', api }), /not saved, but https:\/\/legan\.test answered 415 to the sign-out, so it is still open there/)
  assert.throws(() => statSync(file))
})

test('mint takes https, or http only on localhost', () => {
  assert.equal(siteOf('https://legan.app/x'), 'https://legan.app')
  assert.equal(siteOf('http://localhost:5173'), 'http://localhost:5173')
  assert.throws(() => siteOf('http://legan.app'), /https/)
  assert.throws(() => siteOf('nope'), /not a URL/)
})

test('the live steps read pages and add and delete one plain issue, and nothing more', () => {
  const steps = parseSteps(readSteps(STEPS))
  const verbs = new Set(steps.map(step => step.verb))
  const banned = [...LOCAL_ONLY.filter(verb => verb !== 'sign-in'), 'connect-computer', 'stop-computer', 'start-computer', 'agent-started', 'wait', 'upload', 'downloads', 'see-download', 'open', 'offline', 'clock']
  for (const verb of banned) assert.ok(!verbs.has(verb), `${verb} must not be in the live steps`)
  assert.equal(steps[0].said, 'sign-in')
  assert.ok(steps.every(step => step.verb !== 'sign-in' || !step.email))
  const lines = readSteps(STEPS)
  assert.deepEqual(lines.filter(line => line.startsWith('fill ')), ['fill textbox Issue title = Live check work item'])
  assert.deepEqual(lines.filter(line => /\bclick (?:button|menuitem) /.test(line)), ['in complementary Home: click button New issue', 'click button Create issue', 'click button Live check work item', 'click button Issue options', 'click menuitem ~Delete'])
  assert.equal(lines.at(-1), 'server new issues has no Live check work item')
})

test('the workflow runs only on a manual dispatch, and only the main site job sees the secret', () => {
  const on = WORKFLOW.slice(WORKFLOW.indexOf('\non:'), WORKFLOW.indexOf('\npermissions:'))
  assert.deepEqual(on.split('\n').filter(line => /^ {2}\S/.test(line)), ['  workflow_dispatch:'])
  assert.ok(!/pull_request|push:|schedule:|workflow_run|repository_dispatch/.test(WORKFLOW))
  assert.match(WORKFLOW, /\npermissions:\n {2}contents: read\n/)
  assert.equal(WORKFLOW.match(/secrets\./g).length, 1)
  const site = WORKFLOW.slice(WORKFLOW.indexOf('\n  site:'), WORKFLOW.indexOf('\n  stack:'))
  const stack = WORKFLOW.slice(WORKFLOW.indexOf('\n  stack:'))
  assert.match(site, /secrets\.LEGAN_LIVE_SESSION/)
  assert.match(site, /environment: live-check/)
  assert.match(site, /if: inputs\.target == 'site' && github\.ref == 'refs\/heads\/main' && github\.repository == 'Rickvu309\/legan'/)
  assert.ok(!/secrets|environment/.test(stack))
  const { jobs } = createRequire(new URL('../../app/package.json', import.meta.url))('yaml').parse(WORKFLOW)
  assert.deepEqual(Object.keys(jobs), ['site', 'stack'])
  for (const { steps } of Object.values(jobs)) {
    const checkouts = steps.filter(step => step.uses?.startsWith('actions/checkout@'))
    assert.deepEqual(checkouts.map(step => step.with), [{ 'persist-credentials': false }, { 'persist-credentials': false }])
  }
  for (const job of [site, stack]) {
    const paths = job.slice(job.indexOf('path: |')).split('\n').slice(1).map(line => line.trim()).filter(line => line.startsWith('live-out'))
    assert.deepEqual(paths, ['live-out/summary.json', 'live-out/evidence'])
  }
  assert.ok(!/https?:\/\/(?!legan\.app)/.test(WORKFLOW.replace(/description: .*/g, '')))
})

test('live names the daily limit once, asks nothing again, and says how many requests it sent', async t => {
  const asked = []
  t.mock.method(globalThis, 'fetch', async url => {
    asked.push(String(url))
    return new Response('error code: 1027', { status: 429 })
  })
  const { io, lines } = ioOf()
  assert.equal(await run(['links'], io), 1)
  const first = asked.length
  assert.ok(first <= 3 * OPEN.length, `${first} requests, all sent before the first answer`)
  assert.equal(lines.filter(line => /Error 1027/.test(line)).length, 1)
  assert.ok(lines.some(line => line.startsWith(`sent    ${first} request`)), lines.join('\n'))
  assert.equal(await run(['links'], io), 1)
  assert.equal(asked.length, first)
})

test('the step summary names the verdict and the failing lines', () => {
  assert.match(summaryMarkdown({ verdict: 'passed', target: 'site', line: 'Fine.', sent: '12 requests to public addresses' }), /Fine\.\n\nIt sent 12 requests to public addresses\./)
  const text = summaryMarkdown({ verdict: 'failed', target: 'site', line: 'A step failed.', failing: ['FAIL drawn'], passed: 3, total: 4 })
  assert.match(text, /### live site: failed\n\nA step failed\.\n\n3 of 4 steps passed\.\n\n```\nFAIL drawn\n```/)
})

test('the launcher reads the verdict from summary.json and keeps a skip from reading as a pass', () => {
  const record = { target: 'site' }
  assert.equal(verdictOf({ status: 'in_progress' }, record).done, false)
  assert.equal(verdictOf({ status: 'completed', conclusion: 'success' }, { ...record, summary: { verdict: 'passed', line: 'ok' } }).code, 0)
  assert.equal(verdictOf({ status: 'completed', conclusion: 'success' }, { ...record, summary: { verdict: 'skipped', line: 'no secret' } }).code, 2)
  assert.equal(verdictOf({ status: 'completed', conclusion: 'failure' }, { ...record, summary: { verdict: 'refused', line: 'other workspace' } }).code, 2)
  assert.equal(verdictOf({ status: 'completed', conclusion: 'failure' }, { ...record, summary: { verdict: 'failed', line: 'step' } }).code, 1)
  assert.equal(verdictOf({ status: 'completed', conclusion: 'success' }, record).code, 1)
  assert.equal(verdictOf({ status: 'completed', conclusion: 'skipped' }, record).code, 2)
  assert.equal(findRun([{ id: 1, display_title: 'live site l-1234' }, { id: 2, display_title: 'live site l-9999' }], 'l-9999').display_title, 'live site l-9999')
})

test('the launcher runs the site check only from main', async () => {
  assert.deepEqual(targetOf({}), { target: 'site', ref: 'main' })
  assert.deepEqual(targetOf({ stack: true, ref: 'minhquanvu3902/x' }), { target: 'stack', ref: 'minhquanvu3902/x' })
  assert.throws(() => targetOf({ ref: 'my-branch' }), /--ref goes with --stack/)
  const { lines, io } = ioOf()
  assert.equal(await liveDev(['--ref', 'x'], io), 2)
  assert.match(lines.join('\n'), /only from main/)
})

const APPS = [
  { key: 'task', name: 'Office', main: true, link: '/previous-release/issues?from=old-link', address: 'https://office.legan.app', old: [] },
  { key: 'factory', name: 'Factory', main: false, link: '/previous-release/factory?from=old-link', address: 'https://factory.legan.app', old: [] },
  { key: 'room', name: 'Room', main: false, link: '/previous-release/room?from=old-link', address: 'https://room.legan.app', old: [] },
]
const [TASK, FACTORY, ROOM] = APPS

test('the walk goes where people are: the site before the move, the main app after it, an app by its name, and never a guess while it changes', () => {
  const [on, off, split, changing] = ['on', 'back', 'split', 'changing'].map(state => ({ state, detail: '' }))
  const at = (asked, move) => addressOf(asked, { move, apps: APPS })
  assert.deepEqual(at(undefined, off), { site: 'https://legan.app', app: TASK })
  for (const move of [on, split]) assert.deepEqual(at('auto', move), { site: TASK.address, app: TASK })
  assert.match(at('auto', changing).problem, /changing/)
  assert.deepEqual(at('task', off), { site: TASK.address, app: TASK })
  assert.match(at('site', on).problem, /walk task$/)
  assert.match(at('site', split).problem, /only offers the apps: walk task/)
  for (const app of [FACTORY, ROOM]) {
    assert.deepEqual(at(app.key, split), { site: app.address, app })
    assert.match(at(app.key, on).problem, /has its own address only in the split/)
  }
  for (const wrong of ['https://evil.example', 'old', 'new']) assert.match(at(wrong, on).problem, /--address is auto or site or task or factory or room$/)
})

test('the workflow takes any app of the list by name, and the launcher offers the open ones', async () => {
  assert.match(WORKFLOW, /\n {6}address:\n(?: {8}.*\n)*? {8}type: string\n {8}default: auto\n/)
  const { lines, io } = ioOf()
  assert.equal(await liveDev(['--help'], io), 0)
  assert.ok(lines.join('\n').includes(`--address auto|site|${OPEN.join('|')}]`), lines.join('\n'))
  for (const key of CLOSED) assert.doesNotMatch(lines.join('\n'), new RegExp(key))
})

test('the signed-in link is opened at legan.app and must land at the address people use, and in the split at every app', () => {
  const at = move => signedLinkSteps({ site: 'https://legan.app', apps: APPS, move, slug: WORKSPACE_SLUG })
  assert.deepEqual(at('on'), ['open /legancicheck/issues?from=old-link', 'url https://office.legan.app/legancicheck/issues', 'drawn'])
  assert.equal(at('back')[1], 'url https://legan.app/legancicheck/issues')
  assert.equal(parseSteps(at('on')).length, 3)
  const opens = app => [`open /legancicheck/${app.key}`, `url ${app.address}/legancicheck/${app.key}`, 'drawn']
  assert.deepEqual(at('split'), [...at('on'), ...opens(FACTORY), ...opens(ROOM), 'open /legancicheck?choose', 'url https://legan.app/legancicheck', 'find link ~Office', 'find link ~Factory', 'find link ~Room'])
  assert.deepEqual(ownSteps(ROOM, WORKSPACE_SLUG), [...opens(ROOM), 'shot room'])
  for (const steps of [at('split'), ownSteps(ROOM, WORKSPACE_SLUG)]) assert.equal(parseSteps(steps).length, steps.length)
})

test('the walk is signed in at every address a page can lead to, and its browser stays the one it opened', async () => {
  const at = move => signedPlaces({ apps: APPS, move })
  assert.deepEqual(at('split'), APPS.map(app => app.address))
  assert.deepEqual(at('on'), [TASK.address])
  assert.deepEqual(at('back'), [])
  const set = []
  let tab = 'A'
  const page = await signedAt(at('split'), async () => ({ get log() { return tab }, setSession: async (origin, session) => set.push([origin, session]) }))()
  await page.setSession(TASK.address, TOKEN)
  assert.deepEqual(set, APPS.map(app => [app.address, TOKEN]))
  tab = 'B'
  assert.equal(page.log, 'B')
})
