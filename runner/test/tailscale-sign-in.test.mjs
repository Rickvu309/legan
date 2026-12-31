import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { Refused, Unreachable } from '../api.mjs'
import { createHubRequests } from '../hub-requests.mjs'
import { SIGN_IN_REASONS, createBlocks, createTailscaleSignIn, signInLink, wouldLose } from '../tailscale-sign-in.mjs'
import { tailnetOf } from '../tailscale.mjs'

const POSIX = { skip: process.platform === 'win32' && 'the sign-in runs on macOS and Linux' }
const LINK = 'https://login.tailscale.com/a/madeup0000001'
const USUAL = {
  ControlURL: 'https://controlplane.tailscale.com', RouteAll: false, ExitNodeID: '', ExitNodeIP: '', InternalExitNodePrior: '', ExitNodeAllowLANAccess: false,
  CorpDNS: true, RunSSH: false, RunWebClient: false, WantRunning: false, LoggedOut: true, ShieldsUp: false, AdvertiseTags: null, Hostname: '', NotepadURLs: false,
  AdvertiseRoutes: null, AdvertiseServices: null, Sync: null, NoSNAT: false, NoStatefulFiltering: true, NetfilterMode: 2, OperatorUser: 'mira',
  AutoUpdate: { Check: true, Apply: null }, AppConnector: { Advertise: false }, PostureChecking: false, NetfilterKind: '', DriveShares: null, Config: null,
}
const HELD = { UserProfile: { LoginName: 'mira@example.com' } }

const PROGRAM = `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs')
const args = process.argv.slice(2)
const at = name => __dirname + '/' + name
const world = () => JSON.parse(readFileSync(at('world.json'), 'utf8'))
appendFileSync(at('calls'), JSON.stringify(args) + '\\n')
appendFileSync(at('asCommand'), JSON.stringify([args[0], process.env.TAILSCALE_BE_CLI ?? null]) + '\\n')
const { state, authURL, prefs, says, complains, code } = world()
const show = value => console.log(JSON.stringify(value, null, '\\t'))
if (args[0] === 'status') show({ BackendState: state, ...(authURL && { AuthURL: authURL }), Self: {} })
else if (args[0] === 'get') console.log('false')
else if (args[0] === 'debug' && prefs) show(prefs)
else if (args[0] === 'up') {
  appendFileSync(at('ups'), process.pid + ' ' + process.env.USER + '\\n')
  for (const one of says ?? []) typeof one === 'string' ? console.log(one) : show(one)
  if (complains) console.error(complains)
  if (code !== undefined) process.exitCode = code
  else setInterval(() => { if (world().state === 'Running') { show({ BackendState: 'Running' }); process.exit(0) } }, 20)
} else process.exitCode = 1
`

function setup(t, world, more = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-tailscale-'))
  const now = { state: 'NeedsLogin', prefs: USUAL, ...world }
  const become = next => {
    writeFileSync(join(dir, 'next.json'), JSON.stringify(Object.assign(now, next)))
    renameSync(join(dir, 'next.json'), join(dir, 'world.json'))
  }
  become({})
  const program = join(dir, 'tailscale')
  writeFileSync(program, PROGRAM)
  chmodSync(program, 0o755)
  const lines = name => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8').trim().split('\n') : [])
  const calls = () => lines('calls').map(line => JSON.parse(line))
  const [said, logged] = [[], []]
  const lifetime = new AbortController()
  t.after(() => { lifetime.abort(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) })
  const signIn = createTailscaleSignIn({
    network: tailnetOf('https://legan.app', program), log: line => logged.push(line), signal: lifetime.signal, platform: 'linux', me: 'mira', root: false,
    lookMs: 20, linkMs: 3000, startMs: 3000, signInMs: 20_000, tell: async json => { said.push(json) }, ...more,
  })
  const until = async is => { for (const end = Date.now() + 15_000; !is(); await sleep(10)) if (Date.now() > end) assert.fail(`never came. Said: ${JSON.stringify(said)}. Calls: ${JSON.stringify(calls())}`) }
  const over = () => until(() => !signIn.going() && ['joined', 'failed'].includes(said.at(-1)?.step))
  const steps = () => said.map(({ step, reason }) => reason ?? step)
  return { program, signIn, become, calls, said, logged, until, over, steps, lifetime, ups: () => lines('ups').map(line => line.split(' ')), asked: () => lines('asCommand').map(line => JSON.parse(line)), changing: () => calls().filter(([word, second]) => !['status', 'get'].includes(word) && !(word === 'debug' && second === 'prefs')) }
}

const alive = pid => { try { process.kill(Number(pid), 0); return true } catch { return false } }
const onlySafe = calls => {
  for (const args of calls) assert.ok(!/auth-?key|reauth|reset|login-server|logout|down|switch|^set$|^login$/.test(args.join(' ')), args.join(' '))
}

test('a computer that is connected, isn’t installed, can’t be read or waits for an administrator gets no command that changes anything', POSIX, async t => {
  for (const [state, end] of [['Running', 'joined'], ['Odd', 'unreadable'], ['NeedsMachineAuth', 'needs_approval']]) {
    const s = setup(t, { state, authURL: LINK, says: [{ AuthURL: LINK }] })
    s.signIn.begin('a')
    await s.over()
    assert.deepEqual([s.steps(), s.changing()], [[end], []])
  }
  const none = setup(t, {}, { network: tailnetOf('https://legan.app', join(tmpdir(), 'legan-no-such-tailscale')) })
  none.signIn.begin('a')
  await none.over()
  assert.deepEqual([none.steps(), none.calls()], [['not_installed'], []])
})

test('a signed-out computer gives a link, waits for the approval and says that it’s connected', POSIX, async t => {
  let refreshed = 0
  const s = setup(t, { says: [{ AuthURL: LINK, QR: 'data:image/png;base64,AAAA', BackendState: 'NeedsLogin' }] }, { onChange: async () => { refreshed++ } })
  s.signIn.begin('a')
  await s.until(() => s.said.length)
  assert.deepEqual(s.said, [{ request: 'a', step: 'link', link: LINK }])
  assert.equal(s.signIn.going(), true)
  s.become({ state: 'Running' })
  await s.over()
  assert.deepEqual([s.said.at(-1), refreshed], [{ request: 'a', step: 'joined' }, 1])
  const [args, ...more] = s.changing()
  assert.deepEqual([args.slice(0, 2), args.length, more], [['up', '--json'], 3, []])
  assert.match(args[2], /^--timeout=\d+s$/)
  assert.equal(s.ups()[0][1], 'mira')
})

test('a second press while a link waits gets the same link and starts nothing', POSIX, async t => {
  const s = setup(t, { says: [{ AuthURL: LINK }] })
  s.signIn.begin('a')
  await s.until(() => s.said.length)
  s.signIn.begin('b')
  await s.until(() => s.said.length === 2)
  s.become({ state: 'Running' })
  await s.over()
  assert.deepEqual(s.said, [{ request: 'a', step: 'link', link: LINK }, { request: 'b', step: 'link', link: LINK }, { request: 'b', step: 'joined' }])
  assert.equal(s.changing().length, 1)
})

test('a press that arrives while the first link is on its way doesn’t end the sign-in', POSIX, async t => {
  const { promise, resolve } = Promise.withResolvers()
  const got = []
  const s = setup(t, { says: [{ AuthURL: LINK }] }, { tell: async json => {
    got.push(json)
    if (json.request === 'a') { await promise; throw new Refused(409, 'sign_in_over', 'Over.') }
  } })
  s.signIn.begin('a')
  await s.until(() => got.length)
  s.signIn.begin('b')
  resolve()
  await s.until(() => got.length === 3)
  assert.deepEqual([got[2], s.signIn.going()], [{ request: 'b', step: 'link', link: LINK }, true])
})

test('nobody approves: the program ends, and nothing else is done to Tailscale', POSIX, async t => {
  const s = setup(t, { says: [{ AuthURL: LINK }] }, { signInMs: 1500 })
  s.signIn.begin('a')
  await s.over()
  assert.deepEqual([s.steps(), s.changing().length], [['link', 'not_approved'], 1])
  await s.until(() => !alive(s.ups()[0][0]))
})

test('time counts by the clock, so a computer that slept has no old link', POSIX, async t => {
  let ahead = 0
  const s = setup(t, { says: [{ AuthURL: LINK }] }, { signInMs: 600_000, now: () => Date.now() + ahead })
  s.signIn.begin('a')
  await s.until(() => s.said.length)
  ahead = 600_000
  await s.over()
  assert.equal(s.steps().at(-1), 'not_approved')
  await s.until(() => !alive(s.ups()[0][0]))
})

test('the program ends with Legan, and when Legan no longer wants the sign-in', POSIX, async t => {
  const s = setup(t, { says: [{ AuthURL: LINK }] })
  s.signIn.begin('a')
  await s.until(() => s.said.length)
  s.lifetime.abort()
  await s.until(() => !alive(s.ups()[0][0]) && !s.signIn.going())
  assert.equal(s.said.length, 1)
  const refused = setup(t, { says: [{ AuthURL: LINK }] }, { tell: async () => { throw new Refused(409, 'sign_in_over', 'Over.') } })
  refused.signIn.begin('a')
  await refused.until(() => refused.ups().length && !refused.signIn.going() && !alive(refused.ups()[0][0]))
})

test('only a link to Tailscale’s own sign-in page counts', POSIX, async t => {
  assert.equal(signInLink(LINK), LINK)
  const odd = [
    'http://login.tailscale.com/a/madeup0000001', 'https://login.tailscale.com:443/a/madeup0000001', 'https://login.tailscale.com:8443/a/madeup0000001', 'https://mira@login.tailscale.com/a/madeup0000001',
    'https://login.tailscale.com@example.com/a/madeup0000001', 'https://login.tailscale.com.example.com/a/madeup0000001', 'https://login-tailscale.com/a/madeup0000001', 'https://lógin.tailscale.com/a/madeup0000001',
    'https://login.tailscale.com./a/madeup0000001', 'https://LOGIN.tailscale.com/a/madeup0000001', 'https://login.tailscale.com/admin/machines', 'https://login.tailscale.com/a/madeup0000001?next=https://example.com',
    'https://login.tailscale.com/a/../logout', 'https://login.tailscale.com/a/madeup0000001\n', ' https://login.tailscale.com/a/madeup0000001', 'javascript:alert(1)', '', null, 7, [LINK], { toString: () => LINK },
  ]
  for (const link of odd) assert.equal(signInLink(link), null, String(link))
  const s = setup(t, { says: [{ AuthURL: 'https://hub.kestrel.example/a/madeup0000001' }] })
  s.signIn.begin('a')
  await s.over()
  assert.deepEqual(s.said, [{ request: 'a', step: 'failed', reason: 'odd_link' }])
  await s.until(() => !alive(s.ups()[0][0]))
})

test('a computer with another control server is left alone', POSIX, async t => {
  for (const ControlURL of ['https://hub.kestrel.example', 'https://controlplane.tailscale.com.kestrel.example']) {
    const s = setup(t, { prefs: { ...USUAL, ControlURL }, authURL: LINK, says: [{ AuthURL: LINK }] })
    s.signIn.begin('a')
    await s.over()
    assert.deepEqual([s.steps(), s.changing()], [['other_server'], []])
  }
})

test('settings of the person are never put at risk', POSIX, async t => {
  assert.equal(wouldLose(USUAL, { me: 'mira', app: false }), false)
  assert.equal(wouldLose({ ...USUAL, RouteAll: true }, { me: 'mira', app: true }), false)
  const theirs = {
    RouteAll: true, ExitNodeID: 'n1', CorpDNS: false, RunSSH: true, ShieldsUp: true, AdvertiseTags: ['tag:x'], Hostname: 'studio', AdvertiseRoutes: ['10.0.0.0/8'], NoSNAT: true,
    NoStatefulFiltering: false, NetfilterMode: 0, OperatorUser: 'anna', AutoUpdate: { Check: true, Apply: true }, AppConnector: { Advertise: true }, PostureChecking: true,
    DriveShares: [{ name: 'files' }], RelayServerPort: 7, RelayServerStaticEndpoints: ['192.0.2.1:7'], AdvertiseServices: ['svc:x'], ExitNodeIP: '192.0.2.1', AutoExitNode: 'any', InternalExitNodePrior: 'n1', RunWebClient: true, Sync: false, Tailnet: 'n2', SomethingNew: true,
  }
  for (const [key, value] of Object.entries(theirs)) assert.equal(wouldLose({ ...USUAL, [key]: value }, { me: 'mira', app: false }), true, key)
  for (const [key, value] of [['RelayServerPort', 0], ['AutoUpdate', { Check: false, Apply: null }], ['SomethingNew', 0]]) assert.equal(wouldLose({ ...USUAL, [key]: value }, { me: 'mira', app: false }), true, key)
  const same = { RelayServerPort: null, Sync: true, AdvertiseTags: [], AdvertiseRoutes: [], AdvertiseServices: [], DriveShares: [], RelayServerStaticEndpoints: [], ProfileName: 'work', AutoUpdate: { Check: true, Apply: false } }
  for (const [key, value] of Object.entries(same)) assert.equal(wouldLose({ ...USUAL, [key]: value }, { me: 'mira', app: false }), false, key)
  const s = setup(t, { prefs: { ...USUAL, AutoUpdate: { Check: true, Apply: true } }, says: [{ AuthURL: LINK }] })
  s.signIn.begin('a')
  await s.over()
  assert.deepEqual([s.steps(), s.changing()], [['own_settings'], []])
  const late = setup(t, { complains: 'Error: changing settings via \'tailscale up\' requires mentioning all', code: 1 })
  late.signIn.begin('a')
  await late.over()
  assert.deepEqual(late.steps(), ['own_settings'])
})

test('automatic updates that are off don’t stop a sign-in', POSIX, async t => {
  const s = setup(t, { prefs: { ...USUAL, AutoUpdate: { Check: true, Apply: false } }, says: [{ AuthURL: LINK }] })
  s.signIn.begin('a')
  await s.until(() => s.said.length)
  assert.deepEqual(s.said, [{ request: 'a', step: 'link', link: LINK }])
})

test('a second press just before the end, with an answer that got lost, never says the link after the end', POSIX, async t => {
  const s = setup(t, { prefs: { ...USUAL, OperatorUser: userInfo().username }, says: [{ AuthURL: LINK }] })
  const told = []
  let lost = 0
  const signIn = async json => {
    if (json.request === 'b' && json.step === 'link' && lost++ < 3) throw new Unreachable('lost')
    told.push(`${json.request} ${json.step}`)
  }
  const requests = createHubRequests({
    home: {}, network: tailnetOf('https://legan.app', s.program), log: () => {}, signal: s.lifetime.signal, platform: 'linux', retryMs: [2500], onNetwork: async () => {},
    api: { hub: { requests: { start: async () => ({ action: 'tailscale_sign_in' }), answer: async () => {}, signIn } } },
  })
  await requests.take({ request: 'a' })
  await s.until(() => told.length)
  await requests.take({ request: 'b' })
  await s.until(() => lost)
  s.become({ state: 'Running' })
  await s.until(() => told.includes('b joined'))
  await sleep(100)
  assert.deepEqual([told, lost], [['a link', 'b joined'], 1])
})

test('the end waits until a link that is on its way has arrived', POSIX, async t => {
  const { promise, resolve } = Promise.withResolvers()
  const said = []
  let refreshed = false
  const s = setup(t, { says: [{ AuthURL: LINK }] }, { onChange: async () => { refreshed = true }, tell: async ({ request, step }) => {
    said.push(`${request} ${step}`)
    if (request === 'b' && step === 'link') await promise
  } })
  s.signIn.begin('a')
  await s.until(() => said.length)
  s.signIn.begin('b')
  s.become({ state: 'Running' })
  await s.until(() => refreshed)
  await sleep(100)
  assert.deepEqual(said, ['a link', 'b link'])
  resolve()
  await s.until(() => said.length === 3)
  assert.equal(said[2], 'b joined')
})

test('a link isn’t said again once its time is over', POSIX, async t => {
  let ahead = 0
  let counted
  const said = []
  const s = setup(t, { says: [{ AuthURL: LINK }] }, { signInMs: 600_000, lookMs: 1500, now: () => Date.now() + ahead, tell: async (json, counts) => { said.push(json.reason ?? json.step); counted ??= counts } })
  s.signIn.begin('a')
  await s.until(() => said.length)
  assert.equal(counted(), true)
  ahead = 600_000
  s.signIn.begin('b')
  assert.equal(counted(), false)
  await s.until(() => said.length > 1)
  assert.deepEqual(said, ['link', 'not_approved'])
})

test('a link that Tailscale already shows is used without a command', POSIX, async t => {
  const s = setup(t, { prefs: { ...USUAL, ShieldsUp: true, Config: HELD }, authURL: LINK })
  s.signIn.begin('a')
  await s.until(() => s.said.length)
  s.become({ state: 'Running' })
  await s.over()
  assert.deepEqual([s.said, s.changing()], [[{ request: 'a', step: 'link', link: LINK }, { request: 'a', step: 'joined' }], []])
})

test('without the right to start a sign-in the page hears it once, and the computer goes on by itself', POSIX, async t => {
  const s = setup(t, { prefs: { ...USUAL, OperatorUser: undefined }, says: [{ AuthURL: LINK }] })
  s.signIn.begin('a')
  await s.until(() => s.calls().length > 8)
  assert.deepEqual([s.steps(), s.changing()], [['needs_rights'], []])
  s.become({ prefs: USUAL })
  await s.until(() => s.said.length === 2)
  assert.deepEqual(s.said[1], { request: 'a', step: 'link', link: LINK })
  const never = setup(t, { prefs: { ...USUAL, OperatorUser: '' } }, { signInMs: 2000 })
  never.signIn.begin('a')
  await never.over()
  assert.deepEqual([never.steps(), never.changing()], [['needs_rights', 'not_allowed'], []])
})

test('Tailscale that was only switched off starts without an approval and without a flag', POSIX, async t => {
  const s = setup(t, { state: 'Stopped', prefs: { ...USUAL, ShieldsUp: true, Hostname: 'studio', Config: HELD } })
  s.signIn.begin('a')
  await s.until(() => s.ups().length)
  s.become({ state: 'Running' })
  await s.over()
  assert.deepEqual([s.steps(), s.changing()], [['joined'], [['up']]])
  const stays = setup(t, { state: 'Stopped', prefs: { ...USUAL, Config: HELD } }, { startMs: 1000 })
  stays.signIn.begin('a')
  await stays.over()
  assert.deepEqual([stays.steps(), stays.changing()], [['did_not_start'], [['up']]])
  await stays.until(() => !alive(stays.ups()[0][0]))
  const nobody = setup(t, { state: 'Stopped', says: [{ AuthURL: LINK }] })
  nobody.signIn.begin('a')
  await nobody.until(() => nobody.said.length)
  assert.deepEqual([nobody.steps(), nobody.changing().map(args => args.slice(0, 2))], [['link'], [['up', '--json']]])
  const closed = setup(t, { state: 'Stopped', prefs: null })
  closed.signIn.begin('a')
  await closed.over()
  assert.deepEqual([closed.steps(), closed.changing()], [['not_open'], []])
})

test('no link, an answer that can’t be read and a refusal each have a word, and what Tailscale wrote is told to nobody', POSIX, async t => {
  for (const [end, world] of Object.entries({
    no_link: { says: ['something new', { Address: LINK }] },
    not_allowed: { complains: `Access denied: checkprefs access denied ${LINK}`, code: 1 },
    not_open: { complains: `failed to connect to local tailscaled; ${LINK}`, code: 1 },
    failed: { complains: `backend error: ${LINK}`, code: 1 },
  })) {
    const s = setup(t, world, { linkMs: 800, platform: 'darwin' })
    s.signIn.begin('a')
    await s.over()
    assert.deepEqual(s.said, [{ request: 'a', step: 'failed', reason: end }])
    assert.ok(!s.logged.join('\n').includes('login.tailscale'), s.logged.join('\n'))
    onlySafe(s.changing())
  }
})

test('a link that only Tailscale’s status shows is found, and a computer that waits for an administrator says so at once', POSIX, async t => {
  const quiet = setup(t, { authURL: LINK }, { linkMs: 500 })
  quiet.signIn.begin('a')
  await quiet.until(() => quiet.said.length)
  assert.deepEqual(quiet.said, [{ request: 'a', step: 'link', link: LINK }])
  const waits = setup(t, { says: [{ BackendState: 'NeedsMachineAuth' }] }, { linkMs: 60_000 })
  waits.signIn.begin('a')
  await waits.until(() => waits.ups().length)
  waits.become({ state: 'NeedsMachineAuth' })
  await waits.over()
  assert.deepEqual(waits.steps(), ['needs_approval'])
})

test('the link is in no line of the log, also when Legan can’t be told', POSIX, async t => {
  const s = setup(t, { says: [{ AuthURL: LINK }] }, { tell: async ({ link }) => { throw new Error(`fetch failed ${link}`) } })
  s.signIn.begin('a')
  await s.until(() => s.logged.length === 2)
  assert.ok(!s.logged.join('\n').includes('madeup'), s.logged.join('\n'))
})

test('Tailscale’s answers are read in pieces, on one line or many, and anything else is left out', () => {
  const read = []
  const take = createBlocks(block => read.push(block.n))
  const text = `odd\n${JSON.stringify({ n: 1, deep: { a: 1 } }, null, 2)}\n{"n":2}\n}\n{"n":\n"3"}\n`
  for (const letter of text) take(letter)
  assert.deepEqual(read, [1, 2, '3'])
})

test('every word the computer can end with is on the list', () => {
  const source = readFileSync(new URL('../tailscale-sign-in.mjs', import.meta.url), 'utf8')
  for (const word of ['not_installed', 'odd_link', 'not_approved', 'did_not_start']) assert.ok(SIGN_IN_REASONS.includes(word) && source.includes(`'${word}'`))
  assert.equal(new Set(SIGN_IN_REASONS).size, SIGN_IN_REASONS.length)
})

test('on a Mac every question and every start of a sign-in asks Tailscale’s program as a command, and nowhere else', POSIX, async t => {
  const own = Object.getOwnPropertyDescriptor(process, 'platform')
  const shell = process.env.TAILSCALE_BE_CLI
  delete process.env.TAILSCALE_BE_CLI
  t.after(() => {
    Object.defineProperty(process, 'platform', own)
    if (shell !== undefined) process.env.TAILSCALE_BE_CLI = shell
  })
  for (const [name, says] of [['linux', null], ['darwin', '1']]) {
    Object.defineProperty(process, 'platform', { ...own, value: name })
    for (const world of [{ says: [{ AuthURL: LINK, BackendState: 'NeedsLogin' }] }, { state: 'Stopped', prefs: { ...USUAL, LoggedOut: false, Config: HELD } }]) {
      const s = setup(t, world)
      s.signIn.begin('hrq_1')
      await s.until(() => s.ups().length > 0)
      s.become({ state: 'Running' })
      await s.over()
      assert.deepEqual([...new Set(s.asked().map(([word]) => word))].sort(), ['debug', 'get', 'status', 'up'])
      assert.deepEqual(new Set(s.asked().map(([, given]) => given)), new Set([says]), name)
    }
  }
})
