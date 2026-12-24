import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { follow, maskEmail, markSignedIn, readAccount, signInRefused, signedInNow, watchAccounts } from '../accounts.mjs'
import { ANYWHERE } from '../command.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { CACHED, setup, withEnv } from './harness.mjs'

const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url))
const HOUR = 60 * 60 * 1000
const later = new Date(Date.now() + 24 * HOUR).toISOString()
const earlier = new Date(Date.now() - HOUR).toISOString()

const claude = (over = {}) => ({ loggedIn: true, authMethod: 'claude.ai', email: 'minh.tran@example.com', orgId: 'org-1', subscriptionType: 'max', loginExpiresAt: later, ...over })
const codex = (over = {}) => ({ account: { type: 'chatgpt', email: 'lan@example.org', planType: 'plus', ...over } })
const plant = (ctx, agent, value) => writeFileSync(join(ctx.dir, `${agent}.account.json`), JSON.stringify(value))
const read = (ctx, agent) => readAccount(agent, { command: ctx.commands[agent], home: ctx.home })
const now = (ctx, agent) => signedInNow(agent, { command: ctx.commands[agent], home: ctx.home })
const machine = ctx => ctx.backend.machines.get(ctx.config.machineId)
const reported = (ctx, agent) => machine(ctx).accounts?.find(a => a.agent === agent)

async function cli(ctx, args, env = {}) {
  const child = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, LEGAN_HOME: ctx.home.home, LEGAN_CLAUDE: ctx.commands.claude, LEGAN_CODEX: ctx.commands.codex, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', d => { output += d })
  child.stderr.on('data', d => { output += d })
  const code = await new Promise(ok => child.on('close', ok))
  return { code, output }
}

test('a sign-in is reported as a masked label, a plan, an end date and a fingerprint that only this computer can make', async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude', claude())
  plant(ctx, 'codex', codex())
  const { account } = await read(ctx, 'claude')
  assert.deepEqual({ ...account, fingerprint: null }, { agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: null, expiresAt: later })
  assert.match(account.fingerprint, /^[0-9a-f]{64}$/)
  assert.deepEqual({ ...(await read(ctx, 'codex')).account, fingerprint: null }, { agent: 'codex', method: 'chatgpt', plan: 'plus', label: 'l•••@e•••.org', fingerprint: null, expiresAt: null })
  assert.equal((await read(ctx, 'claude')).account.fingerprint, account.fingerprint)
  plant(ctx, 'claude', claude({ email: 'MINH.tran@example.com' }))
  assert.equal((await read(ctx, 'claude')).account.fingerprint, account.fingerprint)
  plant(ctx, 'claude', claude({ email: 'other@example.com' }))
  assert.notEqual((await read(ctx, 'claude')).account.fingerprint, account.fingerprint)
  if (process.platform !== 'win32') assert.equal(statSync(join(ctx.home.home, 'accounts.key')).mode & 0o777, 0o600)
  const other = await setup(t)
  plant(other, 'claude', claude())
  assert.notEqual((await read(other, 'claude')).account.fingerprint, account.fingerprint)
})

test('a key or a token is named for what it is and never given a fingerprint', async t => {
  const ctx = await setup(t)
  for (const [authMethod, method, label] of [['api_key', 'api_key', 'API key'], ['oauth_token', 'oauth_token', 'Token set on this computer'], ['something_new', 'other', 'Another sign-in method']]) {
    plant(ctx, 'claude', claude({ authMethod, email: 'minh.tran@example.com', loginExpiresAt: null }))
    assert.deepEqual((await read(ctx, 'claude')).account, { agent: 'claude', method, plan: null, label, fingerprint: null, expiresAt: null })
  }
  plant(ctx, 'codex', { account: { type: 'apiKey' } })
  assert.equal((await read(ctx, 'codex')).account.method, 'api_key')
  withEnv(t, { CODEX_API_KEY: 'sk-planted-codex-env-key' })
  plant(ctx, 'codex', codex())
  assert.deepEqual((await read(ctx, 'codex')).account, { agent: 'codex', method: 'api_key', plan: null, label: 'API key', fingerprint: null, expiresAt: null })
})

test('a person whose address has no safe label still gets a fingerprint', async t => {
  const ctx = await setup(t)
  const seen = []
  for (const email of ['"ivan"@example.com', '"olga"@example.com']) {
    plant(ctx, 'claude', claude({ email }))
    seen.push((await read(ctx, 'claude')).account)
  }
  assert.deepEqual(seen.map(a => a.label), ['Claude account', 'Claude account'])
  assert.match(seen[0].fingerprint, /^[0-9a-f]{64}$/)
  assert.notEqual(seen[0].fingerprint, seen[1].fingerprint)
})

test('a key file that was left empty is replaced, never used', async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude', claude())
  writeFileSync(join(ctx.home.home, 'accounts.key'), '')
  const { account } = await read(ctx, 'claude')
  assert.match(readFileSync(join(ctx.home.home, 'accounts.key'), 'utf8'), /^[0-9a-f]{64}$/)
  const guess = createHmac('sha256', '').update(JSON.stringify(['claude', 'minh.tran@example.com', 'org-1'])).digest('hex')
  assert.notEqual(account.fingerprint, guess)
  assert.equal((await read(ctx, 'claude')).account.fingerprint, account.fingerprint)
})

test('signed out, a status that makes no sense and an older Codex are three different answers', async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude', { loggedIn: false, authMethod: 'none' })
  assert.deepEqual(await read(ctx, 'claude'), { state: 'out' })
  plant(ctx, 'claude', { loggedIn: true, garbage: 'Segmentation fault' })
  assert.deepEqual(await read(ctx, 'claude'), { state: 'unclear' })
  assert.equal(await now(ctx, 'claude'), null)
  const { account } = await read(ctx, 'codex')
  assert.deepEqual([account.method, account.label, account.fingerprint], ['chatgpt', 'ChatGPT account', null])
})

test('an address that is not a plain email never becomes a label', () => {
  assert.equal(maskEmail('ánh@ví-dụ.vn'), 'á•••@v•••.vn')
  assert.equal(maskEmail('иван@почта.рф'), 'и•••@п•••.рф')
  assert.equal(maskEmail('ivan@example.xn--p1ai'), 'i•••@e•••.xn--p1ai')
  for (const value of ['sk-ant-planted', 'a@b', '@example.com', 'x y@example.com', '\u001b[31m@x.com', '\u202eabc@x.com', 7, null]) assert.equal(maskEmail(value), null)
})

test('only a refused sign-in counts as one, not a busy refresh or an ordinary failure', () => {
  for (const [agent, text] of [
    ['claude', 'Failed to authenticate: OAuth session expired and could not be refreshed'],
    ['claude', 'Failed to authenticate: this login reached its time limit'],
    ['claude', 'Failed to authenticate: OAuth token revoked. Please log in again or contact your administrator.'],
    ['claude', 'Failed to authenticate. API Error: 401 OAuth access token has expired'],
    ['claude', 'Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"Invalid bearer token"}}'],
    ['codex', 'Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.'],
    ['codex', 'Your access token could not be refreshed because your refresh token was revoked. Please log out and sign in again.'],
  ]) assert.equal(signInRefused(agent, text), true, text)
  for (const text of ['Failed to refresh OAuth token: another Claude Code process is refreshing it or exited mid-refresh.', 'boom: the agent fell over', 'API Error: 529 Overloaded', undefined]) {
    assert.equal(signInRefused('claude', text), false, String(text))
  }
})

test('a refused sign-in stays expired until the CLI shows a new one', () => {
  const account = { method: 'claude.ai', fingerprint: 'a', expiresAt: later }
  const refused = { account, refusedAt: '2026-01-01T00:00:00.000Z' }
  const seen = { state: 'in', account }
  const fresh = { account }
  assert.deepEqual(follow(refused, seen, 0), refused)
  assert.deepEqual(follow(refused, { state: 'unclear' }, 0), refused)
  const cleared = follow(refused, { state: 'out' }, 0)
  assert.equal(cleared.refusedAt, refused.refusedAt)
  assert.deepEqual(follow(cleared, seen, 0), fresh)
  assert.deepEqual(follow(refused, seen, Date.parse(refused.refusedAt) + 1), fresh)
  assert.deepEqual(follow(refused, { state: 'in', account: { ...account, expiresAt: earlier } }, 0), refused)
  const longer = { ...account, expiresAt: new Date(Date.parse(later) + HOUR).toISOString() }
  assert.deepEqual(follow(refused, { state: 'in', account: longer }, 0), { account: longer })
  assert.deepEqual(follow(refused, { state: 'in', account: { ...account, fingerprint: 'b' } }, 0), { account: { ...account, fingerprint: 'b' } })
  assert.equal(follow(fresh, { state: 'out' }, 0), null)
})

test('the runner reports an account, its expiry after a refused run, a new sign-in, and a sign-out', async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude', claude())
  const { lines } = ctx.start({ probeEveryMs: 150 })
  await ctx.backend.until(() => reported(ctx, 'claude'), 30000, 'the account')
  assert.deepEqual([reported(ctx, 'claude').expiresAt, reported(ctx, 'claude').refused], [later, false])

  const run = ctx.backend.queueRun({ prompt: '[refused]' })
  await ctx.backend.until(() => run.status === 'failed', 30000, 'the refused run')
  const failed = [...run.events.values()].at(-1)
  assert.deepEqual([failed.error, failed.reason], [`Your Claude Code sign-in on “test-computer” has expired. To sign in again, run this on that computer: ${ANYWHERE} account login claude`, 'account_expired'])
  await ctx.backend.until(() => Date.parse(reported(ctx, 'claude')?.expiresAt) <= Date.now(), 30000, 'the expiry')
  assert.equal(reported(ctx, 'claude').refused, true, 'the runner says that it guessed this expiry')
  const polls = machine(ctx).polls
  await ctx.backend.until(() => machine(ctx).polls > polls + 5, 30000, 'more status checks')
  assert.ok(Date.parse(reported(ctx, 'claude').expiresAt) <= Date.now(), 'a good status does not clear a refused sign-in')
  assert.ok(Date.parse((await now(ctx, 'claude')).expiresAt) <= Date.now())
  assert.ok(lines.some(l => /its sign-in on this computer no longer works/.test(l)))

  await new Promise(ok => setTimeout(ok, 20))
  markSignedIn(ctx.home)
  await ctx.backend.until(() => reported(ctx, 'claude')?.expiresAt === later, 30000, 'the new sign-in')
  assert.equal(reported(ctx, 'claude').refused, false)

  const before = reported(ctx, 'claude').fingerprint
  plant(ctx, 'claude', claude({ email: 'other@example.com' }))
  await ctx.backend.until(() => reported(ctx, 'claude').fingerprint !== before, 30000, 'the other person')
  assert.notEqual((await now(ctx, 'claude')).fingerprint, before)

  plant(ctx, 'claude', { loggedIn: false })
  await ctx.backend.until(() => !reported(ctx, 'claude'), 30000, 'the sign-out')
  assert.equal(await now(ctx, 'claude'), null)
})

test('an expiry is called real when the date the program gave has passed, also after a refused run', async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude', { ...claude(), loginExpiresAt: earlier })
  const accounts = watchAccounts({ commands: ctx.commands, home: ctx.home })
  await accounts.check()
  accounts.ended('claude', 'API Error: 401 OAuth token has expired')
  assert.deepEqual(accounts.report().filter(a => a.agent === 'claude').map(a => [a.expiresAt, a.refused]), [[earlier, false]])
})

test('accounts are checked again only for a reason: a sign-in made here, or one that was refused', async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude', claude())
  const accounts = watchAccounts({ commands: ctx.commands, home: ctx.home })
  await accounts.check()
  assert.equal(accounts.due(), false)
  await new Promise(ok => setTimeout(ok, 20))
  markSignedIn(ctx.home)
  assert.equal(accounts.due(), true)
  await accounts.check()
  assert.equal(accounts.due(), false)
  assert.equal(accounts.ended('claude', 'boom'), null)
  assert.equal(accounts.due(), false, 'an ordinary failure is no reason')
  assert.equal(accounts.ended('claude', 'API Error: 401 OAuth token has expired').reason, 'account_expired')
  assert.equal(accounts.due(), true)
  await accounts.check()
  assert.equal(accounts.due(), false)
})

test('a refused key says what to replace, stays refused over a restart, and works again after a run that succeeds', async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude', { loggedIn: true, authMethod: 'api_key' })
  const { runner } = ctx.start()
  await ctx.backend.until(() => reported(ctx, 'claude'), 30000, 'the account')
  const run = ctx.backend.queueRun({ prompt: '[refused]' })
  await ctx.backend.until(() => run.status === 'failed', 30000, 'the refused run')
  assert.match([...run.events.values()].at(-1).error, /its key or token no longer works\. Replace it on that computer/)
  await ctx.backend.until(() => reported(ctx, 'claude')?.expiresAt, 30000, 'the refusal')
  await runner.close()
  machine(ctx).accounts = null
  ctx.start()
  await ctx.backend.until(() => reported(ctx, 'claude'), 30000, 'the restarted runner')
  assert.ok(reported(ctx, 'claude').expiresAt)
  ctx.backend.queueRun({ prompt: '[many]' })
  await ctx.backend.until(() => reported(ctx, 'claude')?.expiresAt === null, 30000, 'the account to work again')
  assert.equal(reported(ctx, 'claude').refused, false)
})

test('legan account lists, signs in and disconnects without touching the sign-in itself', async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude', { loggedIn: false })
  plant(ctx, 'codex', codex())
  machine(ctx).connected = [{ agent: 'codex', state: 'ready' }]
  const list = await cli(ctx, ['account', 'list'])
  assert.equal(list.code, 0, list.output)
  assert.match(list.output, /Claude Code: not signed in\. To sign in, run: legan account login claude/)
  assert.match(list.output, /Codex: l•••@e•••\.org, plus plan\. Connected to Legan\./)

  const still = await cli(ctx, ['account', 'login', 'claude'])
  assert.equal(still.code, 1)
  assert.match(still.output, /still isn't signed in/)
  plant(ctx, 'claude', claude())
  const login = await cli(ctx, ['account', 'login', 'claude', '--', '--console'])
  assert.equal(login.code, 0, login.output)
  assert.match(login.output, /signed in on this computer as m•••@e•••\.com, max plan\..*connect it in Legan/)
  assert.deepEqual(JSON.parse(readFileSync(join(ctx.dir, 'claude.logins'), 'utf8').trim().split('\n').at(-1)), { args: ['auth', 'login', '--console'], cwd: realpathSync(ctx.home.tasks) })
  assert.equal((await cli(ctx, ['account', 'login', 'claude'], { LEGAN_FAKE_LOGIN_EXIT: '1' })).code, 1)

  plant(ctx, 'claude', claude({ loginExpiresAt: earlier }))
  assert.match((await cli(ctx, ['account', 'list'])).output, /Claude Code: .*The sign-in has expired\. To sign in again, run: legan account login claude/)

  const gone = await cli(ctx, ['account', 'disconnect', 'codex'])
  assert.equal(gone.code, 0, gone.output)
  assert.match(gone.output, /Codex itself is still signed in here/)
  assert.match((await cli(ctx, ['account', 'list'])).output, /Codex: .*Not connected to Legan/)
  assert.equal((await cli(ctx, ['account', 'login', 'gemini'])).code, 64)
})

test('a secret or an address planted in what a CLI prints reaches no poll, log, file or screen', async t => {
  const secrets = ['sk-ant-oat01-PLANTED', 'eyJhbGciOiJQTEFOVEVE', '/home/minh/.claude/.credentials.json', '/home/minh/.codex/auth.json', 'minh.tran@example.com', 'lan@example.org', 'Planted Org', 'org-planted']
  const [token, jwt, claudeFile, codexFile, , , name, id] = secrets
  const ctx = await setup(t)
  plant(ctx, 'claude', claude({ orgId: id, orgName: name, accessToken: token, refreshToken: jwt, credentialsPath: claudeFile, configDirectory: '/home/minh/.claude', subscriptionType: token, stderr: `debug: ${token} from ${claudeFile} for minh.tran@example.com` }))
  plant(ctx, 'codex', { ...codex({ planType: jwt, accessToken: token }), authFile: codexFile, stderr: `auth ${jwt} ${codexFile}` })
  const { lines } = ctx.start()
  await ctx.backend.until(() => machine(ctx).accounts?.length === 2, 30000, 'both accounts')
  const run = ctx.backend.queueRun({ prompt: '[refused]' })
  await ctx.backend.until(() => run.status === 'failed', 30000, 'the refused run')
  const { output: listed } = await cli(ctx, ['account', 'list'])
  const { output: signedIn } = await cli(ctx, ['account', 'login', 'claude'])
  const files = readdirSync(ctx.home.home, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => readFileSync(join(f.parentPath, f.name), 'utf8'))
  assert.ok(existsSync(join(ctx.home.home, 'accounts.json')))
  const places = { poll: JSON.stringify(machine(ctx)), events: JSON.stringify([...run.events.values()]), log: lines.join('\n'), files: files.join('\n'), listed, signedIn }
  assert.match(places.poll, /m•••@e•••\.com/)
  for (const [place, text] of Object.entries(places)) for (const secret of secrets) assert.ok(!text.includes(secret), `${secret} is in the ${place}`)
})

test('an account check that never answers holds up neither a document run nor the news of new agents', { skip: process.platform === 'win32' && 'the stand-in needs a Unix script' }, async t => {
  const ctx = await setup(t)
  const codex = fakeAgent(ctx.dir, 'hung-codex', `if (process.argv[2] === 'app-server') setInterval(() => {}, 1000)
else require(${JSON.stringify(ctx.commands.codex)})`)
  ctx.home.writeState({ folders: {}, agents: CACHED })
  const began = performance.now()
  ctx.start({ commands: { ...ctx.commands, codex } })
  const run = ctx.backend.queueRun({ prompt: 'write a note', folder: 'doc-1' })
  await ctx.backend.settled(run.id)
  assert.equal(run.status, 'done')
  assert.ok(performance.now() - began < 5000, `it took ${Math.round(performance.now() - began)} ms`)
  await ctx.backend.until(() => machine(ctx).agents.some(agent => agent.id === 'codex'), 8000, 'the agents')
})
