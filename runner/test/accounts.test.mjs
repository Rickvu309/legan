import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once as event } from 'node:events'
import { createHmac } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test, { after } from 'node:test'
import { claudeAddress, follow, maskEmail, markSignedIn, readAccount, signInRefused, signedInNow, watchAccounts } from '../accounts.mjs'
import { ANYWHERE } from '../command.mjs'
import { UNIX } from './builder.mjs'
import { within } from './clock.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { alive, CACHED, NO_TAILSCALE, setup, withEnv } from './harness.mjs'

const settingsDir = mkdtempSync(join(tmpdir(), 'legan-own-claude-'))
process.env.CLAUDE_CONFIG_DIR = settingsDir
for (const name of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY']) delete process.env[name]
after(() => rmSync(settingsDir, { recursive: true, force: true }))

const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url))
const KEY = 'a1'.repeat(32)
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
  const child = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, LEGAN_TAILSCALE: NO_TAILSCALE, LEGAN_HOME: ctx.home.home, LEGAN_CLAUDE: ctx.commands.claude, LEGAN_CODEX: ctx.commands.codex, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', d => { output += d })
  child.stderr.on('data', d => { output += d })
  try {
    const [code] = await within(30_000, event(child, 'close'), `the ${args[0]} command to close`)
    return { code, output }
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
}

test('a sign-in is reported as a masked label, a plan, an end date and a fingerprint that only this computer can make', async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude', claude())
  plant(ctx, 'codex', codex())
  const { account } = await read(ctx, 'claude')
  assert.deepEqual({ ...account, fingerprint: null }, { agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: null, mark: null, address: null, expiresAt: later })
  assert.match(account.fingerprint, /^[0-9a-f]{64}$/)
  assert.deepEqual({ ...(await read(ctx, 'codex')).account, fingerprint: null }, { agent: 'codex', method: 'chatgpt', plan: 'plus', label: 'l•••@e•••.org', fingerprint: null, mark: null, expiresAt: null })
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
    assert.deepEqual((await read(ctx, 'claude')).account, { agent: 'claude', method, plan: null, label, fingerprint: null, mark: null, address: null, expiresAt: null })
  }
  plant(ctx, 'codex', { account: { type: 'apiKey' } })
  assert.equal((await read(ctx, 'codex')).account.method, 'api_key')
  withEnv(t, { CODEX_API_KEY: 'sk-planted-codex-env-key' })
  plant(ctx, 'codex', codex())
  assert.deepEqual((await read(ctx, 'codex')).account, { agent: 'codex', method: 'api_key', plan: null, label: 'API key', fingerprint: null, mark: null, expiresAt: null })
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
  assert.deepEqual(await now(ctx, 'claude'), { unasked: true })
  const { account } = await read(ctx, 'codex')
  assert.deepEqual([account.method, account.label, account.fingerprint], ['chatgpt', 'ChatGPT account', null])
})

const says = (ctx, text) => writeFileSync(join(ctx.dir, 'codex.status.txt'), text)
const silent = ctx => rmSync(join(ctx.dir, 'codex.account.json'), { force: true })
const UNNAMED = 'Logged in using access token'

async function watched(ctx) {
  let changes = 0
  const accounts = watchAccounts({ commands: ctx.commands, home: ctx.home, me: async () => ({ accountsKey: KEY }), onChange: () => { changes++ } })
  await accounts.check()
  const [first] = accounts.report().filter(a => a.agent === 'codex')
  changes = 0
  return { accounts, first, changes: () => changes, codex: () => accounts.report().find(a => a.agent === 'codex') }
}
const withoutAddress = ({ address: _address, ...account }) => account
const sentOf = ({ method, fingerprint, mark }) => ({ method, fingerprint, mark, address: null })

test('Codex that does not say how it is signed in changes nothing: the known account stays and work goes on', async t => {
  const ctx = await setup(t)
  plant(ctx, 'codex', codex())
  const { accounts, first, changes, codex: shown } = await watched(ctx)
  assert.equal(first.label, 'l•••@e•••.org')
  silent(ctx)
  says(ctx, UNNAMED)
  assert.deepEqual(await read(ctx, 'codex'), { state: 'unclear' })
  await accounts.check()
  assert.deepEqual([shown(), changes()], [withoutAddress(first), 1], 'only where it sends its requests is no longer known')
  assert.equal(await accounts.problem('codex', sentOf(first)), null)
  assert.deepEqual(await now(ctx, 'codex'), { unasked: true }, 'lent work is told only what this check found')
})

test('company rules of Codex that make no sense leave out only its address, and Claude Code is still read', async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude', claude())
  plant(ctx, 'codex', codex())
  const config = { model_provider: 'openai' }
  for (const allowedModelProviders of ['openai', true]) {
    writeFileSync(join(ctx.dir, 'codex.config.json'), JSON.stringify({ config, layers: [{ name: { type: 'system' }, config }], requirements: { allowedModelProviders } }))
    const { accounts, first } = await watched(ctx)
    assert.equal(first?.label, 'l•••@e•••.org')
    assert.equal('address' in first, false)
    assert.equal(accounts.report().find(a => a.agent === 'claude')?.label, 'm•••@e•••.com')
  }
})

test('when only the status text names the method, what is known of that account stays', async t => {
  const ctx = await setup(t)
  plant(ctx, 'codex', codex())
  const { accounts, first, changes, codex: shown } = await watched(ctx)
  assert.ok(first.fingerprint && first.mark && first.plan)
  silent(ctx)
  await accounts.check()
  assert.deepEqual([shown(), changes()], [withoutAddress(first), 1], 'only where it sends its requests is no longer known')
  assert.equal(await accounts.problem('codex', sentOf(first)), null)
  assert.deepEqual(await now(ctx, 'codex'), { method: 'chatgpt', fingerprint: null, expiresAt: null }, 'lent work is told only what this check found')
  says(ctx, 'API key configured - sk-•••')
  await accounts.check()
  assert.deepEqual([shown().method, shown().label, shown().fingerprint, changes()], ['api_key', 'API key', null, 2])
  assert.equal((await accounts.problem('codex', sentOf(first))).reason, 'account_changed')
})

test('a kind of Codex account Legan does not know takes its method from the status text, and is another method without one', async t => {
  const ctx = await setup(t)
  for (const [type, text, method] of [
    ['somethingNew', 'Logged in using ChatGPT', 'chatgpt'], ['somethingNew', 'API key configured - sk-•••', 'api_key'], ['somethingNew', UNNAMED, 'other'],
    ['gcp', UNNAMED, 'third_party'], ['amazonBedrock', UNNAMED, 'third_party'], ['chatgpt', UNNAMED, 'chatgpt'], ['toString', UNNAMED, 'other'],
  ]) {
    plant(ctx, 'codex', { account: { type } })
    says(ctx, text)
    assert.equal((await read(ctx, 'codex')).account.method, method, `${type}, ${text}`)
  }
  plant(ctx, 'codex', { account: null })
  assert.equal((await read(ctx, 'codex')).account.method, 'other', 'a model provider of the person’s own')
  silent(ctx)
  says(ctx, 'Logged in using Amazon Bedrock API key')
  assert.equal((await read(ctx, 'codex')).account.method, 'third_party')
})

test('a real change and a real sign-out of Codex still show, and stop the work', async t => {
  const ctx = await setup(t)
  plant(ctx, 'codex', codex())
  const { accounts, first, changes, codex: shown } = await watched(ctx)
  plant(ctx, 'codex', { account: { type: 'somethingNew' } })
  says(ctx, UNNAMED)
  await accounts.check()
  assert.deepEqual([shown().method, shown().fingerprint, changes()], ['other', null, 1])
  assert.equal((await accounts.problem('codex', sentOf(first))).reason, 'account_changed')
  rmSync(join(ctx.dir, 'codex.status.txt'))
  withEnv(t, { LEGAN_FAKE_SIGNED_OUT: '1' })
  assert.equal(await now(ctx, 'codex'), null)
  assert.equal((await accounts.problem('codex', sentOf(first))).reason, 'account_signed_out')
  await accounts.check()
  assert.deepEqual([shown(), changes()], [undefined, 2])
})

const other = { email: 'mai@example.net' }

test('work starts only on the account it was sent to, also when Codex does not name one', async t => {
  const ctx = await setup(t)
  plant(ctx, 'codex', codex(other))
  const { account: sent } = await readAccount('codex', { command: ctx.commands.codex, home: ctx.home, key: KEY })
  plant(ctx, 'codex', codex())
  const { accounts, first } = await watched(ctx)
  silent(ctx)
  for (const text of ['Logged in using ChatGPT', UNNAMED]) {
    says(ctx, text)
    assert.equal((await accounts.problem('codex', sentOf(sent))).reason, 'account_changed', text)
    assert.equal(accounts.due(), true)
    assert.equal(await accounts.problem('codex', sentOf(first)), null, text)
  }
})

test('after a new sign-in work waits until Codex names the account', async t => {
  const ctx = await setup(t)
  plant(ctx, 'codex', codex())
  const { accounts, first, codex: shown } = await watched(ctx)
  silent(ctx)
  markSignedIn(ctx.home)
  for (const text of ['Logged in using ChatGPT', UNNAMED]) {
    says(ctx, text)
    const { reason, error } = await accounts.problem('codex', sentOf(first))
    assert.equal(reason, 'account_unnamed', text)
    assert.match(error, /didn’t say which account it uses since the last sign-in there/)
    assert.equal((await now(ctx, 'codex'))?.fingerprint ?? null, null)
  }
  says(ctx, 'Logged in using ChatGPT')
  await accounts.check()
  assert.deepEqual([shown().label, shown().fingerprint], ['ChatGPT account', null], 'the page does not keep the name either')
  assert.equal((await accounts.problem('codex', sentOf(first))).reason, 'account_unnamed', 'a check that names nothing does not settle it')
  const restarted = watchAccounts({ commands: ctx.commands, home: ctx.home })
  assert.equal((await restarted.problem('codex', sentOf(first))).reason, 'account_unnamed', 'nor does a restart')
  plant(ctx, 'codex', codex())
  await accounts.check()
  assert.deepEqual(shown(), first)
  silent(ctx)
  assert.equal(await accounts.problem('codex', sentOf(first)), null, 'known again since that sign-in')
})

test('a Codex that is silent once is asked again, and the second answer counts', async t => {
  const ctx = await setup(t)
  plant(ctx, 'codex', codex())
  const { accounts, first } = await watched(ctx)
  const once = () => writeFileSync(join(ctx.dir, 'codex.silences'), '1')
  once()
  assert.equal((await now(ctx, 'codex')).fingerprint, first.fingerprint)
  markSignedIn(ctx.home)
  once()
  assert.equal(await accounts.problem('codex', sentOf(first)), null)
  plant(ctx, 'codex', codex(other))
  once()
  assert.notEqual((await now(ctx, 'codex')).fingerprint, first.fingerprint)
  once()
  assert.match((await accounts.problem('codex', sentOf(first))).error, /signed in another way/)
})

test('a Codex that never names an account starts work that names none, and work before the first check, as before', async t => {
  const ctx = await setup(t)
  const { accounts, first } = await watched(ctx)
  assert.deepEqual([first.method, first.fingerprint], ['chatgpt', null])
  markSignedIn(ctx.home)
  assert.equal(await accounts.problem('codex', sentOf(first)), null)
  const fresh = await setup(t)
  const { problem } = watchAccounts({ commands: fresh.commands, home: fresh.home })
  assert.equal(await problem('codex', { method: 'chatgpt', fingerprint: 'a'.repeat(64) }), null)
  markSignedIn(fresh.home)
  assert.equal((await problem('codex', { method: 'chatgpt', fingerprint: 'a'.repeat(64) })).reason, 'account_unnamed')
})

test('a Claude Code check that makes no sense is held to the same rules', async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude', claude())
  const { accounts } = await watched(ctx)
  const first = accounts.report().find(a => a.agent === 'claude')
  plant(ctx, 'claude', { garbage: true })
  assert.deepEqual(await now(ctx, 'claude'), { unasked: true })
  assert.equal(await accounts.problem('claude', sentOf(first)), null)
  assert.equal((await accounts.problem('claude', { ...sentOf(first), fingerprint: 'b'.repeat(64) })).reason, 'account_changed')
  markSignedIn(ctx.home)
  assert.equal((await accounts.problem('claude', sentOf(first))).reason, 'account_unnamed')
  plant(ctx, 'claude', claude())
  assert.equal(await accounts.problem('claude', sentOf(first)), null)
})

test('a refused sign-in keeps the note of when its account was last named', async t => {
  const ctx = await setup(t)
  markSignedIn(ctx.home)
  plant(ctx, 'codex', codex())
  const { accounts, first } = await watched(ctx)
  silent(ctx)
  accounts.ended('codex', '401 Unauthorized')
  assert.equal((await now(ctx, 'codex')).fingerprint, null)
  assert.ok((await now(ctx, 'codex')).expiresAt, 'the refused date still goes along')
  assert.equal(await accounts.problem('codex', sentOf(first)), null)
  accounts.ended('codex', null)
  assert.equal(await accounts.problem('codex', sentOf(first)), null)
})

test('a sign-in that worked is not called failed when Codex does not say which account it uses', async t => {
  const ctx = await setup(t)
  says(ctx, UNNAMED)
  const { code, output } = await cli(ctx, ['account', 'login', 'codex'])
  assert.equal(code, 0, output)
  assert.match(output, /sign-in to Codex worked, but Codex didn’t say which account it uses/)
  writeFileSync(join(ctx.dir, 'codex.signed-out'), '')
  const failed = await cli(ctx, ['account', 'login', 'codex'])
  assert.deepEqual([failed.code, /did not finish/.test(failed.output)], [1, true])
})

test('a refusal after a remembered sign-out stays until a run succeeds', async t => {
  const ctx = await setup(t)
  writeFileSync(join(ctx.dir, 'codex.signed-out'), '')
  says(ctx, 'Not logged in')
  const { accounts, codex: shown } = await watched(ctx)
  rmSync(join(ctx.dir, 'codex.signed-out'))
  says(ctx, 'Logged in using ChatGPT')
  await accounts.check()
  accounts.ended('codex', '401 Unauthorized')
  await accounts.check()
  assert.equal(shown().refused, true)
  accounts.ended('codex', null)
  assert.equal(shown().refused, false)
  assert.equal((await accounts.problem('codex', { method: 'chatgpt', fingerprint: 'a'.repeat(64) })).reason, 'account_unnamed', 'still no name since the sign-out')
})

test('the regular check asks once when there is no account to lose', async t => {
  const ctx = await setup(t)
  writeFileSync(join(ctx.dir, 'codex.silences'), '5')
  const { accounts } = await watched(ctx)
  await accounts.check()
  assert.equal(readFileSync(join(ctx.dir, 'codex.silences'), 'utf8'), '3')
})

test('a sign-out is remembered until the next account is named, and nothing of it shows', async t => {
  const ctx = await setup(t)
  plant(ctx, 'codex', codex())
  const { accounts, first, codex: shown } = await watched(ctx)
  says(ctx, 'Not logged in')
  writeFileSync(join(ctx.dir, 'codex.signed-out'), '')
  await accounts.check()
  assert.equal(shown(), undefined)
  assert.equal((await accounts.problem('codex', sentOf(first))).reason, 'account_signed_out')
  rmSync(join(ctx.dir, 'codex.signed-out'))
  silent(ctx)
  const refused = async watching => assert.equal((await watching.problem('codex', sentOf(first)))?.reason, 'account_unnamed')
  for (const text of [UNNAMED, 'Logged in using ChatGPT']) {
    says(ctx, text)
    await refused(accounts)
    await accounts.check()
    await refused(accounts)
    const restarted = watchAccounts({ commands: ctx.commands, home: ctx.home, me: async () => ({ accountsKey: KEY }) })
    await refused(restarted)
    await restarted.check()
    await refused(restarted)
  }
  assert.equal(shown().label, 'ChatGPT account')
  plant(ctx, 'codex', codex())
  await accounts.check()
  assert.deepEqual(shown(), first)
  silent(ctx)
  assert.equal(await accounts.problem('codex', sentOf(first)), null)
})

test('the first check after an update asks a silent Codex again, so a known account stays', async t => {
  const ctx = await setup(t)
  plant(ctx, 'codex', codex())
  markSignedIn(ctx.home)
  const { first } = await watched(ctx)
  const file = join(ctx.home.home, 'accounts.json')
  const { codex: { account } } = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ codex: { account } }))
  writeFileSync(join(ctx.dir, 'codex.silences'), '1')
  const { first: after, codex: shown } = await watched(ctx)
  assert.deepEqual([after, shown()], [first, first])
})

test('after a sign-out that was seen, what was known before counts for nothing', async t => {
  const ctx = await setup(t)
  plant(ctx, 'codex', codex())
  const { accounts, first, codex: shown } = await watched(ctx)
  accounts.ended('codex', '401 Unauthorized')
  says(ctx, 'Not logged in')
  writeFileSync(join(ctx.dir, 'codex.signed-out'), '')
  await accounts.check()
  assert.equal(shown().refused, true)
  rmSync(join(ctx.dir, 'codex.signed-out'))
  silent(ctx)
  says(ctx, 'Logged in using ChatGPT')
  assert.equal((await accounts.problem('codex', sentOf(first))).reason, 'account_unnamed')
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
  assert.deepEqual(follow(refused, seen, Date.parse(refused.refusedAt) + 1), { ...fresh, named: Date.parse(refused.refusedAt) + 1 })
  assert.deepEqual(follow(refused, { state: 'in', account: { ...account, expiresAt: earlier } }, 0), refused)
  const longer = { ...account, expiresAt: new Date(Date.parse(later) + HOUR).toISOString() }
  assert.deepEqual(follow(refused, { state: 'in', account: longer }, 0), { account: longer })
  assert.deepEqual(follow(refused, { state: 'in', account: { ...account, fingerprint: 'b' } }, 0), { account: { ...account, fingerprint: 'b' } })
  assert.deepEqual(follow(fresh, { state: 'out' }, 0), { forgot: true })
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

test('legan account list gives the prompt back when Codex does not answer, and says that it was Codex', UNIX, async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude', claude())
  const stuck = join(ctx.dir, 'stuck')
  const commands = { ...ctx.commands, codex: fakeAgent(ctx.dir, 'stuck-codex', `if (process.argv[2] === 'login') { console.log('Logged in using ChatGPT'); process.exit(0) }
process.on('SIGTERM', () => {})
require('node:fs').writeFileSync(${JSON.stringify(stuck)}, String(process.pid))
setInterval(() => {}, 1000)`) }
  const began = performance.now()
  const list = await cli({ ...ctx, commands }, ['account', 'list'])
  const took = performance.now() - began
  assert.equal(list.code, 0, list.output)
  assert.match(list.output, /Codex: didn't answer within 10 seconds, so Legan couldn't check which account it uses\./)
  assert.match(list.output, /Claude Code: m•••@e•••\.com, max plan/)
  assert.ok(took < 20000, `the prompt came back after ${Math.round(took / 1000)} s`)
  assert.equal(alive(Number(readFileSync(stuck, 'utf8'))), false, 'nothing stays behind')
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
  const codex = fakeAgent(ctx.dir, 'hung-codex', `if (process.argv.includes('app-server')) setInterval(() => {}, 1000)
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

test('until the first check has ended the runner says it has not checked, never that there is no account', async t => {
  const ctx = await setup(t, { backend: { me: { accountsKey: 'a1'.repeat(32) } } })
  plant(ctx, 'claude', claude())
  ctx.home.writeState({ folders: {}, agents: CACHED })
  ctx.start()
  await ctx.backend.until(() => reported(ctx, 'claude'), 30000, 'the account')
  const said = machine(ctx).told.map(text => JSON.parse(text).accounts)
  const first = said.findIndex(accounts => accounts !== null)
  assert.ok(first > 0, 'the first poll comes before the check has ended')
  assert.ok(said[first].some(account => account.agent === 'claude'), JSON.stringify(said))
})

test('a first check that finds nothing or fails ends with an empty list, and says so once', async t => {
  const ctx = await setup(t)
  let changes = 0
  const watch = me => watchAccounts({ commands: {}, home: ctx.home, me, onChange: () => { changes++ } })
  for (const me of [async () => ({}), () => { throw new Error('down') }]) {
    changes = 0
    const accounts = watch(me)
    assert.equal(accounts.report(), null)
    await accounts.check()
    await accounts.check()
    assert.deepEqual([accounts.report(), changes], [[], 1])
  }
})

const GATEWAY = 'https://ai.example.net/team/PLANTED-path-key'
const TOKEN = 'PLANTED-gateway-token'
const marked = async (ctx, agent, key = KEY) => (await readAccount(agent, { command: ctx.commands[agent], home: ctx.home, key })).account
const ownSettings = (t, settings) => {
  const file = join(process.env.CLAUDE_CONFIG_DIR, 'settings.json')
  mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true })
  writeFileSync(file, JSON.stringify(settings))
  t.after(() => rmSync(file, { force: true }))
}

test('the same account has one mark on every computer of a workspace, and another in another workspace', async t => {
  const [laptop, desktop] = [await setup(t), await setup(t)]
  for (const ctx of [laptop, desktop]) { plant(ctx, 'claude', claude()); plant(ctx, 'codex', codex()) }
  for (const agent of ['claude', 'codex']) {
    const { mark, fingerprint } = await marked(laptop, agent)
    assert.match(mark, /^[0-9a-f]{64}$/)
    const there = await marked(desktop, agent)
    assert.equal(there.mark, mark)
    assert.notEqual(there.fingerprint, fingerprint)
    assert.notEqual((await marked(desktop, agent, 'b2'.repeat(32))).mark, mark)
  }
  assert.notEqual((await marked(laptop, 'claude')).mark, (await marked(laptop, 'codex')).mark)
  plant(desktop, 'claude', claude({ email: 'mai.truong@example.com' }))
  const [one, two] = [await marked(laptop, 'claude'), await marked(desktop, 'claude')]
  plant(desktop, 'claude', claude({ email: 'mai.truong@elsewhere.com' }))
  const three = await marked(desktop, 'claude')
  assert.deepEqual([one.label, two.label, three.label], ['m•••@e•••.com', 'm•••@e•••.com', 'm•••@e•••.com'])
  assert.equal(new Set([one.mark, two.mark, three.mark]).size, 3)
  plant(desktop, 'claude', claude({ orgId: 'org-2' }))
  assert.notEqual((await marked(desktop, 'claude')).mark, one.mark)
})

test('an address and a token, set by variable or in the settings file, are one source on every computer', async t => {
  const [laptop, desktop] = [await setup(t), await setup(t)]
  const byToken = { loggedIn: true, authMethod: 'oauth_token' }
  for (const ctx of [laptop, desktop]) plant(ctx, 'claude', byToken)
  ownSettings(t, { env: { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_AUTH_TOKEN: TOKEN } })
  const bySettings = await marked(laptop, 'claude')
  assert.deepEqual({ ...bySettings, mark: null }, { agent: 'claude', method: 'oauth_token', plan: null, label: 'Custom address', fingerprint: null, mark: null, address: { host: 'ai.example.net', custom: true }, expiresAt: null })
  assert.match(bySettings.mark, /^[0-9a-f]{64}$/)
  rmSync(join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'))
  withEnv(t, { ANTHROPIC_BASE_URL: `${GATEWAY}/`, ANTHROPIC_AUTH_TOKEN: 'PLANTED-another-token' })
  assert.deepEqual(await marked(desktop, 'claude'), bySettings)
  process.env.ANTHROPIC_BASE_URL = 'https://ai.example.net/other'
  const other = await marked(desktop, 'claude')
  assert.equal(other.address.host, 'ai.example.net')
  assert.notEqual(other.mark, bySettings.mark)
})

test('a key in the user part or the query of an address does not make the same server another source', async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude', { loggedIn: true, authMethod: 'oauth_token' })
  withEnv(t, { ANTHROPIC_BASE_URL: 'https://ai.example.net/team', ANTHROPIC_AUTH_TOKEN: TOKEN })
  const { mark } = await marked(ctx, 'claude')
  for (const url of ['https://laptop:PLANTED@ai.example.net/team', 'https://ai.example.net/team/?key=PLANTED-1', 'https://AI.example.net:443/team#PLANTED']) {
    process.env.ANTHROPIC_BASE_URL = url
    assert.equal((await marked(ctx, 'claude')).mark, mark, url)
  }
  process.env.ANTHROPIC_BASE_URL = 'http://ai.example.net/team'
  assert.notEqual((await marked(ctx, 'claude')).mark, mark)
})

test('an address on the computer itself has no mark, so two computers never share it', async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude', { loggedIn: true, authMethod: 'oauth_token' })
  withEnv(t, { ANTHROPIC_BASE_URL: '', ANTHROPIC_AUTH_TOKEN: TOKEN })
  for (const host of ['localhost:4000', 'LOCALHOST', 'proxy.localhost', '127.0.0.1:4000', '127.8.8.8', '0.0.0.0:4000', '[::1]:4000', '[::ffff:127.0.0.1]']) {
    process.env.ANTHROPIC_BASE_URL = `http://${host}`
    const { mark, address } = await marked(ctx, 'claude')
    assert.deepEqual([mark, address.custom], [null, true], host)
  }
})

test('a key, a plan’s token and a sign-in that names no address have no mark', async t => {
  const ctx = await setup(t)
  for (const authMethod of ['api_key', 'oauth_token', 'api_key_helper', 'third_party', 'something_new']) {
    plant(ctx, 'claude', claude({ authMethod }))
    const { mark, address } = await marked(ctx, 'claude')
    assert.deepEqual([mark, address], [null, null], authMethod)
  }
  plant(ctx, 'claude', claude({ email: null }))
  assert.equal((await marked(ctx, 'claude')).mark, null)
  plant(ctx, 'codex', { account: { type: 'apiKey' } })
  assert.equal((await marked(ctx, 'codex')).mark, null)
})

test('an address without a token of its own leaves the sign-in what it is and is only named', async t => {
  const ctx = await setup(t)
  plant(ctx, 'claude', claude())
  const direct = await marked(ctx, 'claude')
  withEnv(t, { ANTHROPIC_BASE_URL: GATEWAY })
  assert.deepEqual(await marked(ctx, 'claude'), { ...direct, address: { host: 'ai.example.net', custom: false } })
  plant(ctx, 'claude', claude({ authMethod: 'oauth_token' }))
  const { mark, label, address } = await marked(ctx, 'claude')
  assert.deepEqual([mark, label, address], [null, 'Token set on this computer', { host: 'ai.example.net', custom: false }])
})

test('the address is read as Claude Code reads it: the settings file first, also when it is empty there', () => {
  const env = { ANTHROPIC_BASE_URL: 'https://shell.example.com' }
  assert.equal(claudeAddress({}, env).host, 'shell.example.com')
  assert.equal(claudeAddress({ env: { ANTHROPIC_BASE_URL: 'https://file.example.com:8443' } }, env).host, 'file.example.com:8443')
  assert.equal(claudeAddress({ env: { ANTHROPIC_BASE_URL: '' } }, env), null)
  for (const value of ['https://api.anthropic.com', 'not an address', 'file:///etc/passwd', 7]) assert.equal(claudeAddress({ env: { ANTHROPIC_BASE_URL: value } }, {}), null, String(value))
  assert.equal(claudeAddress({ env: { ANTHROPIC_BASE_URL: 'https://name:PLANTED@gate.example.com/x?key=PLANTED' } }, {}).host, 'gate.example.com')
})

test('the runner asks for the workspace key once, reports marks, and no token or path of the address leaves the computer', async t => {
  const ctx = await setup(t, { backend: { me: { accountsKey: KEY } } })
  plant(ctx, 'claude', { loggedIn: true, authMethod: 'oauth_token' })
  withEnv(t, { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_AUTH_TOKEN: TOKEN })
  const { runner, lines } = ctx.start({ probeEveryMs: 150 })
  await ctx.backend.until(() => reported(ctx, 'claude')?.mark, 30000, 'the mark')
  const { mark } = reported(ctx, 'claude')
  const polls = machine(ctx).polls
  await ctx.backend.until(() => machine(ctx).polls > polls + 3, 30000, 'more status checks')
  await runner.close()
  const asked = () => ctx.backend.log.filter(l => l.route === 'GET /api/runner/me').length
  assert.equal(asked(), 1)
  if (process.platform !== 'win32') assert.equal(statSync(join(ctx.home.home, 'accounts.shared-key')).mode & 0o777, 0o600)
  machine(ctx).accounts = null
  ctx.start()
  await ctx.backend.until(() => reported(ctx, 'claude'), 30000, 'the restarted runner')
  assert.equal(reported(ctx, 'claude').mark, mark)
  assert.equal(asked(), 1)
  const files = readdirSync(ctx.home.home).filter(name => name.startsWith('accounts')).map(name => readFileSync(join(ctx.home.home, name), 'utf8'))
  for (const text of [...machine(ctx).told, ...files, lines.join('\n')]) assert.ok(!text.includes('PLANTED'), text)
  assert.ok(![...machine(ctx).told, lines.join('\n')].some(text => text.includes(KEY)))
})

test('a computer paired again never reports a mark made with the key of the pairing before', async t => {
  const ctx = await setup(t, { backend: { me: { accountsKey: KEY } } })
  plant(ctx, 'claude', claude())
  const { runner } = ctx.start()
  await ctx.backend.until(() => reported(ctx, 'claude')?.mark, 30000, 'the mark')
  await runner.close()
  ctx.home.writeConfig({ ...ctx.home.readConfig(), machineId: 'mch_another' })
  assert.equal(watchAccounts({ commands: ctx.commands, home: ctx.home }).report().find(a => a.agent === 'claude').mark, null)
})
