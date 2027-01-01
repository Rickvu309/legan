import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { Socket, connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { signedInNow, watchAccounts } from '../accounts.mjs'
import { grokAgain, grokLook } from '../grok-account.mjs'
import { grokNamed, watchGrok } from '../grok-mark.mjs'
import { legan } from '../home.mjs'
import { pollReport } from '../report.mjs'
import { alive, eventually, wholeLines, withEnv } from './harness.mjs'
import { EMAIL, IN, OUT, fakeGrok, listed, named } from './fake-grok.mjs'
import { logsOf } from './otel-record.mjs'
import { withGrok } from './with-grok.mjs'

const UNIX = { skip: process.platform === 'win32' && 'Legan doesn’t offer Grok Build on Windows' }
const RAW = ['made-up-user', 'made-up-team', 'other-user', 'other-team', EMAIL]

function place(t, planned, times = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-grok-mark-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const grok = fakeGrok(dir, planned)
  const signIn = join(dir, 'sign-in', 'auth.json')
  mkdirSync(join(dir, 'sign-in'))
  const replace = (text = '{}') => { writeFileSync(`${signIn}.new`, text); renameSync(`${signIn}.new`, signIn) }
  replace()
  withEnv(t, { GROK_AUTH_PATH: signIn })
  const calls = () => wholeLines(grok.calls).map(line => JSON.parse(line))
  const home = legan(join(dir, 'home'))
  home.writeConfig({ server: 'https://legan.test', machineId: 'mach_1', name: 'Desk', token: 'made-up-device-token' })
  const logged = []
  const accounts = watchAccounts({ commands: { grok: grok.command }, home, log: line => logged.push(line), grokMs: { limitMs: 2500, againMs: 100, restMs: 500, lookMs: 50, laterMs: 200, ...times } })
  const seal = value => `sealed ${value}`
  return { ...grok, dir, home, accounts, logged, signIn, replace, calls, marks: (more = {}) => grokNamed({ command: grok.command, scratch: join(dir, 'scratch'), seal, limitMs: 2500, againMs: 100, restMs: 500, ...more }) }
}

const filesIn = folder => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => readFileSync(join(entry.parentPath, entry.name), 'utf8')).join('\n')
const sentOf = ({ agent, method, fingerprint }) => ({ agent, method, fingerprint })

test('the program names its account, and only a mark of it is kept', UNIX, async t => {
  const g = place(t)
  await g.accounts.check()
  const [first] = g.accounts.report()
  assert.match(first.fingerprint, /^[0-9a-f]{64}$/)
  assert.deepEqual([first.method, first.label, first.mark], ['grok.com', 'grok.com account', null])
  const { kept } = await g.accounts.before('grok', sentOf(first))
  assert.equal(kept.mark, first.fingerprint)
  g.plant({ account: named('other-user') })
  const { problem } = await g.accounts.before('grok', sentOf(first))
  assert.equal(problem.reason, 'account_changed')
  await g.accounts.check()
  assert.notEqual(g.accounts.report()[0].fingerprint, first.fingerprint)
  g.plant({ account: named('made-up-user', 'other-team') })
  assert.equal((await g.accounts.problem('grok', sentOf(first))).reason, 'account_changed', 'the same person in another team')
  g.plant({})
  assert.equal(await g.accounts.problem('grok', sentOf(first)), null)
  assert.equal(await signedInNow('grok', { command: g.command, home: g.home }), null, 'it isn’t lent')
  assert.deepEqual(await signedInNow('grok', { command: g.command, home: g.home, own: true }), { method: 'grok.com', fingerprint: first.fingerprint, expiresAt: null })
  const everywhere = [JSON.stringify([g.accounts.report(), kept, problem, g.logged]), filesIn(g.home.home)].join('\n')
  for (const raw of RAW) assert.ok(!everywhere.includes(raw), `${raw} is nowhere`)
})

test('the question for the account passes on no models, also when the greeting names some', UNIX, async t => {
  const g = place(t, { own: ['built-in'] })
  const found = await g.marks()
  assert.deepEqual(Object.keys(found).sort(), ['look', 'mark', 'state'])
  await g.accounts.check()
  assert.doesNotMatch(JSON.stringify(g.accounts.report()), /built-in/)
})

test('the key that marks are made with is in nothing the runner sends or logs, from the report to the end of a run', UNIX, async t => {
  const sent = []
  for (const name of ['write', 'end']) {
    const own = Socket.prototype[name]
    Socket.prototype[name] = function (part, ...rest) {
      if (typeof part === 'string' || part instanceof Uint8Array) sent.push(Buffer.from(part))
      return own.call(this, part, ...rest)
    }
    t.after(() => { Socket.prototype[name] = own })
  }
  const g = await withGrok(t)
  const { runner, lines } = g.start({ probeEveryMs: 150 })
  const reported = () => g.machine().accounts?.find(({ agent }) => agent === 'grok')
  await g.backend.until(() => reported()?.fingerprint, 15000, 'the mark')
  assert.equal((await g.run({ prompt: 'write', folder: 'marked' })).queued.status, 'done')
  await runner.close()
  const key = readFileSync(join(g.home.home, 'accounts.key'), 'utf8').trim()
  assert.match(key, /^[0-9a-f]{64}$/)
  assert.equal(reported().fingerprint, createHmac('sha256', key).update(JSON.stringify(['grok', 'made-up-user', 'made-up-team'])).digest('hex'))
  const everything = Buffer.concat(sent)
  for (const seen of [reported().fingerprint, 'note.md']) assert.ok(everything.includes(seen), 'the record holds what is sent')
  for (const form of [key, Buffer.from(key, 'hex'), Buffer.from(key, 'hex').toString('base64'), Buffer.from(key).toString('base64')]) assert.ok(!everything.includes(form))
  assert.ok(!lines.join('\n').includes(key))
})

test('without a clear answer there is no mark', UNIX, async t => {
  const auth = (more = {}) => logsOf({ 'user.id': 'made-up-user', 'team.id': 'made-up-team', auth_method: 'cached_token', ...more })
  const g = place(t)
  for (const [name, account] of [
    ['two accounts in one answer', { team: 'made-up-team', logs: [logsOf({ 'user.id': 'made-up-user', 'team.id': 'made-up-team', auth_method: 'cached_token' }, { 'user.id': 'other-user', 'team.id': 'made-up-team', auth_method: 'cached_token' })] }],
    ['two accounts in two messages', { team: 'made-up-team', logs: [auth(), auth({ 'user.id': 'other-user' })] }],
    ['no account id', { team: 'made-up-team', logs: [logsOf({ 'team.id': 'made-up-team', auth_method: 'cached_token' })] }],
    ['an empty account id', { team: 'made-up-team', logs: [auth({ 'user.id': '' })] }],
    ['a team that only one side names', { team: null, logs: [auth()] }],
    ['a team that the stream leaves out', { team: 'made-up-team', logs: [logsOf({ 'user.id': 'made-up-user', auth_method: 'cached_token' })] }],
    ['an answer without the team’s field', { logs: [auth()] }],
    ['another way of signing in', { team: 'made-up-team', logs: [auth({ auth_method: 'api_key' })] }],
    ['no way of signing in', { team: 'made-up-team', logs: [logsOf({ 'user.id': 'made-up-user', 'team.id': 'made-up-team' })] }],
    ['a message that isn’t one', { team: 'made-up-team', logs: [Buffer.from('not a record').toString('base64')] }],
    ['a message without the secret of this check', { ...named(), secret: 'guessed' }],
    ['a message that is too long', { team: 'made-up-team', logs: [auth({ more: 'x'.repeat(2_000_000) })] }],
    ['a silent stream', { team: 'made-up-team', logs: [] }],
  ]) {
    g.plant({ account })
    const found = await g.marks({ limitMs: 1200 })
    assert.equal(found.mark, undefined, name)
    assert.notEqual(found.state, 'in', name)
  }
  g.plant({ account: named('made-up-user', null) })
  assert.match((await g.marks()).mark, /null/, 'an account without a team says so itself')
})

test('a first message that is lost is asked for again', UNIX, async t => {
  const g = place(t, { account: { ...named(), silent: 3 } })
  assert.equal((await g.marks()).state, 'in')
  assert.ok(g.calls().filter(({ authenticate }) => authenticate).length >= 4)
})

test('a sign-in is never begun by the check', UNIX, async t => {
  const g = place(t, { greeting: ['grok.com'] })
  assert.notEqual((await g.marks()).state, 'in')
  g.plant({ models: [listed(OUT)], greeting: ['grok.com'] })
  assert.equal((await g.marks()).state, 'out')
  g.plant({})
  await g.marks()
  assert.deepEqual([...new Set(g.calls().map(({ authenticate }) => authenticate).filter(Boolean))], ['cached_token'])
  assert.ok(g.calls().every(({ args }) => args[0] !== 'login'))
})

test('a sign-in that isn’t in the file has no mark, and a file that changes meanwhile is asked about again', UNIX, async t => {
  const g = place(t)
  rmSync(g.signIn)
  assert.equal((await g.marks()).state, 'elsewhere')
  assert.equal(g.calls().filter(({ authenticate }) => authenticate).length, 0)
  g.replace()
  g.plant({ account: { ...named(), silent: 4 } })
  const asked = g.marks()
  await eventually(() => g.calls().some(({ authenticate }) => authenticate), 'the question')
  g.replace('{"another":1}')
  g.plant({ account: named('other-user') })
  assert.match((await asked).mark, /other-user/)
})

test('the check closes prompts and contents, holds no key of the person and keeps the maker’s own address', UNIX, async t => {
  const g = place(t)
  withEnv(t, { XAI_API_KEY: 'made-up-key', OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9', OTEL_LOG_USER_PROMPTS: '1', HTTPS_PROXY: 'http://127.0.0.1:9' })
  assert.equal((await g.marks()).state, 'in')
  const { names, gates, fetches } = g.calls().find(({ args }) => args[0] === 'agent')
  assert.deepEqual([fetches, g.calls().filter(({ args, fetches: other }) => args[0] !== 'agent' && other !== undefined)], ['0', []])
  assert.ok(!names.includes('XAI_API_KEY') && !names.includes('GROK_CLI_CHAT_PROXY_BASE_URL'))
  assert.deepEqual(gates, { OTEL_LOG_USER_PROMPTS: '0', OTEL_LOG_ASSISTANT_RESPONSES: '0', OTEL_LOG_TOOL_DETAILS: '0', OTEL_LOG_TOOL_CONTENT: '0', OTEL_METRICS_EXPORTER: 'none', OTEL_TRACES_EXPORTER: 'none' })
})

async function working(t, times) {
  const g = place(t, {}, times)
  await g.accounts.check()
  const { kept } = await g.accounts.before('grok', sentOf(g.accounts.report()[0]))
  const ended = []
  const { stop } = g.accounts.during('grok', kept, problem => ended.push(problem))
  t.after(stop)
  return { ...g, ended, stop, questions: () => g.calls().filter(({ args, ended: over, authenticate }) => args[0] === 'agent' && !over && !authenticate).length }
}

test('Legan never opens the file of the sign-in, for the report, before work or during it', UNIX, async t => {
  const unread = path => { writeFileSync(`${path}.new`, '{}'); utimesSync(`${path}.new`, 1, 2); renameSync(`${path}.new`, path) }
  const opened = path => statSync(path).atimeMs !== 1000
  const g = place(t)
  const control = join(g.dir, 'control.json')
  unread(control)
  readFileSync(control)
  if (!opened(control)) return t.skip('this file system doesn’t note when a file is read')
  unread(g.signIn)
  await g.accounts.check()
  const sent = sentOf(g.accounts.report()[0])
  const { kept } = await g.accounts.before('grok', sent)
  const ended = []
  t.after(g.accounts.during('grok', kept, problem => ended.push(problem)).stop)
  const before = g.calls().length
  assert.equal(opened(g.signIn), false)
  unread(g.signIn)
  await eventually(() => g.calls().slice(before).some(({ authenticate }) => authenticate), 'the check during the work')
  await g.accounts.steady('grok')
  grokAgain()
  await g.accounts.check()
  assert.equal(await g.accounts.problem('grok', sent), null)
  assert.notEqual(await signedInNow('grok', { command: g.command, home: g.home, own: true }), null)
  assert.deepEqual([opened(g.signIn), ended], [false, []])
})

test('another account during the work ends it once, and says so', UNIX, async t => {
  const g = await working(t)
  g.plant({ account: named('other-user') })
  g.replace()
  await eventually(() => g.ended.length, 'the end')
  await new Promise(ok => setTimeout(ok, 300))
  assert.equal(g.ended.length, 1)
  assert.equal(g.ended[0].reason, 'account_changed')
  assert.match(g.ended[0].error, /account on this computer changed/)
})

test('a renewal during the work ends nothing', UNIX, async t => {
  const g = await working(t)
  for (const text of ['{"renewed":1}', '{"renewed":22}']) {
    const before = g.questions()
    g.replace(text)
    await eventually(() => g.questions() > before, 'the question')
    await new Promise(ok => setTimeout(ok, 500))
  }
  const before = g.questions()
  utimesSync(g.signIn, new Date(), new Date(Date.now() - 5000))
  await eventually(() => g.questions() > before, 'a question after a new time alone')
  await new Promise(ok => setTimeout(ok, 400))
  assert.deepEqual(g.ended, [])
})

test('a sign-in that is gone, or that twice has no clear mark, ends the work', UNIX, async t => {
  const gone = await working(t)
  gone.plant({ models: [listed(OUT)], greeting: ['grok.com'] })
  rmSync(gone.signIn)
  await eventually(() => gone.ended.length, 'the end')
  assert.deepEqual([gone.ended[0].reason, /no longer says which account/.test(gone.ended[0].error)], ['account_unnamed', true])
  const unclear = await working(t)
  const before = unclear.questions()
  unclear.plant({ account: { ...named(), team: 'another-team' } })
  unclear.replace()
  await eventually(() => unclear.ended.length, 'the end')
  assert.deepEqual([unclear.ended[0].reason, unclear.questions() - before], ['account_unnamed', 2])
  await unclear.accounts.check()
  assert.deepEqual(unclear.accounts.report().map(({ method, fingerprint }) => [method, fingerprint]), [['grok.com', null]], 'reported, without a mark')
  const stopped = await working(t)
  stopped.stop()
  stopped.plant({ account: named('other-user') })
  stopped.replace()
  await new Promise(ok => setTimeout(ok, 600))
  assert.deepEqual(stopped.ended, [])
})

test('no answer in time ends no work, reports no sign-in and starts nothing new, until a good answer comes', UNIX, async t => {
  const g = await working(t)
  const [known] = g.accounts.report()
  const before = g.questions()
  g.plant({ account: { ...named(), logs: [] } })
  g.replace()
  await eventually(() => g.questions() >= before + 3, 'the question to be asked again')
  assert.deepEqual(g.ended, [])
  await eventually(async () => {
    await g.accounts.check()
    return (g.accounts.report() ?? []).length === 0
  }, 'no sign-in to be reported')
  assert.deepEqual(g.accounts.report(), [])
  assert.equal((await g.accounts.problem('grok', sentOf(known))).reason, 'account_unnamed')
  g.plant({})
  await eventually(async () => {
    await g.accounts.check()
    const report = g.accounts.report() ?? []
    return report.length === 1 && report[0].fingerprint === known.fingerprint
  }, 'the sign-in to be reported again')
  assert.deepEqual(g.accounts.report(), [known])
  await new Promise(ok => setTimeout(ok, 1500))
  assert.deepEqual(g.ended, [])
  g.plant({ account: named('other-user') })
  g.replace('{"another":1}')
  await eventually(() => g.ended.length, 'it to be watched on')
  assert.equal(g.ended[0].reason, 'account_changed')
})

test('one answer that fails, then a good one with the same mark, ends nothing', UNIX, async t => {
  for (const once of [{ greeting: null }, { account: { ...named(), team: 'another-team' } }]) {
    const g = await working(t)
    const before = g.questions()
    g.plant(once)
    g.replace()
    await eventually(() => g.questions() > before, 'the first question')
    if (once.account) await eventually(() => g.calls().filter(({ authenticate }) => authenticate).length > 1, 'its answer')
    g.plant({})
    await new Promise(ok => setTimeout(ok, 1500))
    assert.deepEqual(g.ended, [])
  }
})

test('without an answer the work ends once at the limit, which a further change of the file doesn’t move', UNIX, async t => {
  const g = await working(t, { giveUpMs: 2500 })
  g.plant({ account: { ...named(), logs: [] } })
  g.replace()
  const began = performance.now()
  const changes = setInterval(() => g.replace(JSON.stringify({ at: Date.now() })), 400)
  t.after(() => clearInterval(changes))
  await eventually(() => g.ended.length, 'the end')
  const took = performance.now() - began
  assert.ok(took > 2300 && took < 4500, `${took} ms`)
  await new Promise(ok => setTimeout(ok, 700))
  assert.equal(g.ended.length, 1)
  assert.deepEqual([g.ended[0].reason, /couldn’t check/.test(g.ended[0].error), /changed/.test(g.ended[0].error)], ['account_unnamed', true, false])
})

const LIMIT = 60_000
const MARKS = [300_000, 600_000]
const SILENT = { state: 'silent' }

async function watchedAt(t, times, { answer = () => SILENT, onAsk = () => {}, holds = false, looks = Infinity } = {}) {
  const clock = { now: 0 }
  const [asked, ended] = [[], []]
  t.mock.method(performance, 'now', () => asked.length === times.length && looks-- <= 0 ? LIMIT : clock.now)
  const settled = Promise.withResolvers()
  const watch = watchGrok({
    kept: { look: 'before', mark: 'same' }, lookMs: 1, laterMs: 1, giveUpMs: LIMIT, heldMs: MARKS,
    onChanged: found => { ended.push(found); settled.resolve() },
    named: async () => {
      const turn = asked.length
      if (turn >= times.length) { settled.resolve(); return SILENT }
      clock.now = times[turn]
      asked.push(clock.now)
      onAsk(turn, watch)
      return answer(turn)
    },
  })
  t.after(watch.stop)
  if (holds) watch.hold()
  await Promise.race([settled.promise, new Promise(ok => setTimeout(ok, 1000))])
  await new Promise(ok => setTimeout(ok, 50))
  return { asked, ended, watch }
}

test('an ask that ends just past the limit ends the work, also before its timer had a turn', UNIX, async t => {
  for (const at of [LIMIT, LIMIT + 1]) {
    const { asked, ended } = await watchedAt(t, [LIMIT - 1, LIMIT - 1, LIMIT - 1, at])
    assert.deepEqual([asked.at(-1), ended], [at, [{ state: 'unanswered' }]])
    t.mock.restoreAll()
  }
})

test('a limit that passes between two looks at the clock ends the work', UNIX, async t => {
  for (const looks of [0, 1, 2, 3, 4, 5]) {
    const { ended } = await watchedAt(t, [LIMIT - 1, LIMIT - 1], { looks })
    assert.deepEqual([looks, ended], [looks, [{ state: 'unanswered' }]])
    t.mock.restoreAll()
  }
})

test('work on hold goes on past the limit and ends at the last mark', UNIX, async t => {
  const [first, last] = MARKS
  const { asked, ended } = await watchedAt(t, [LIMIT + 1, first - 1, first, last - 1, last - 1, last], { holds: true })
  assert.deepEqual([asked.at(-1), asked.length, ended], [last, 6, [{ state: 'unanswered' }]])
})

test('a mark that arrives at the limit still counts', UNIX, async t => {
  const same = await watchedAt(t, [LIMIT - 1, LIMIT], { answer: turn => turn ? { state: 'in', mark: 'same', look: grokLook() } : SILENT })
  assert.deepEqual([same.asked, same.ended, same.watch.same()], [[LIMIT - 1, LIMIT], [], true])
  t.mock.restoreAll()
  const other = { state: 'in', mark: 'other', look: grokLook() }
  const { ended } = await watchedAt(t, [LIMIT - 1, LIMIT], { answer: turn => turn ? other : SILENT })
  assert.deepEqual(ended, [other])
})

test('a stop at the limit ends nothing', UNIX, async t => {
  const { asked, ended, watch } = await watchedAt(t, [LIMIT - 1, LIMIT + 1], { onAsk: (turn, { stop }) => { if (turn) stop() } })
  watch.stop()
  assert.deepEqual([asked.length, ended, watch.doubts()], [2, [], false])
})

test('an answer with the same mark within the limit lets the work go on past it', UNIX, async t => {
  const g = await working(t, { giveUpMs: 4000 })
  g.plant({ account: { ...named(), logs: [] } })
  g.replace()
  await new Promise(ok => setTimeout(ok, 1000))
  g.plant({})
  await new Promise(ok => setTimeout(ok, 5500))
  assert.deepEqual(g.ended, [])
})

test('new work can wait until a changed sign-in is answered for', UNIX, async t => {
  const g = await working(t, { giveUpMs: 20_000 })
  const waits = (signal, agent = 'grok') => { const one = { over: false }; one.done = (async () => { await g.accounts.steady(agent, signal); one.over = true })(); return one }
  await waits().done
  const before = g.questions()
  g.plant({ account: { ...named(), logs: [] } })
  g.replace()
  const stop = new AbortController()
  const [waiting, stopped] = [waits(), waits(stop.signal)]
  await waits(undefined, 'codex').done
  await eventually(() => g.questions() > before + 1, 'the question to be asked again')
  assert.deepEqual([waiting.over, stopped.over], [false, false])
  stop.abort()
  await stopped.done
  assert.equal(waiting.over, false)
  g.plant({})
  await waiting.done
  assert.deepEqual(g.ended, [])
  g.plant({ account: named('other-user') })
  g.replace('{"another":1}')
  await waits().done
  assert.equal(g.ended[0].reason, 'account_changed')
  g.replace('{"more":1}')
  await waits().done
})

test('a sign-in counts as one without a mark only after two clear answers', UNIX, async t => {
  const [bare, silent, good] = [{ ...named(), team: 'another-team' }, { ...named(), logs: [] }, named()]
  for (const [account, state] of [[[bare, bare], 'bare'], [[silent, bare], null], [[bare, silent], null], [[bare, good], 'marked'], [[silent, good], 'marked']]) {
    const g = place(t, { account })
    await g.accounts.check()
    assert.deepEqual(g.accounts.report().map(({ fingerprint }) => fingerprint ? 'marked' : 'bare'), state ? [state] : [], JSON.stringify([account.map(one => [bare, silent, good].indexOf(one)), state]))
  }
  const later = place(t)
  rmSync(later.signIn)
  later.plant({ renews: later.signIn, renewsFrom: 1 })
  await later.accounts.check()
  assert.match(later.accounts.report()[0].fingerprint, /^[0-9a-f]{64}$/)
})

test('a person’s own sign-in works, also when it names a team, and one signed in as a team or an organization, or that doesn’t plainly say so, gets no work', UNIX, async t => {
  const person = { is_team_principal: false, is_organization_principal: false }
  const g = place(t)
  await g.accounts.check()
  const sent = sentOf(g.accounts.report()[0])
  for (const team of ['made-up-team', null]) {
    g.plant({ account: { ...named('made-up-user', team), stands: person } })
    grokAgain()
    await g.accounts.check()
    assert.match(g.accounts.report()[0].fingerprint, /^[0-9a-f]{64}$/)
    assert.equal(await g.accounts.problem('grok', sentOf(g.accounts.report()[0])), null, `its team: ${team}`)
  }
  for (const [stands, team, organisation] of [
    [{ ...person, is_team_principal: true }, true, false], [{ ...person, is_organization_principal: true }, false, true], [{ is_team_principal: false }, false, null],
    [{ is_organization_principal: false }, null, false], [{}, null, null], [{ ...person, is_team_principal: null }, null, false], [{ ...person, is_team_principal: 'false' }, null, false],
  ]) {
    g.plant({ account: { ...named(), stands } })
    const said = JSON.stringify(stands)
    assert.deepEqual(await g.marks(), { state: team || organisation ? 'team' : 'unsaid', stands: { team, organisation, named: true } }, said)
    const { reason, error } = await g.accounts.problem('grok', sent)
    assert.deepEqual([reason, /is signed in as a team or an organization\./.test(error), /can’t tell if .* your own account/.test(error)], ['account_unnamed', !!(team || organisation), !(team || organisation)], said)
    grokAgain()
    await g.accounts.check()
    const missed = []
    const { accounts: [sentOut] } = pollReport({ accounts: g.accounts.report() }, [], path => missed.push(path))
    assert.deepEqual([sentOut.method, sentOut.fingerprint, sentOut.whose, missed], ['grok.com', null, team ? 'team' : organisation ? 'organization' : 'unclear', []], said)
  }
  g.plant({ account: { ...named('made-up-user', null), stands: person } })
  grokAgain()
  await g.accounts.check()
  assert.equal(Object.hasOwn(g.accounts.report()[0], 'whose'), false)
  assert.equal((await g.marks()).mark, 'sealed ["grok","made-up-user",null]')
})

test('work ends when a sign-in of a team takes the place of the person’s', UNIX, async t => {
  const g = await working(t)
  g.plant({ account: { ...named(), stands: { is_team_principal: true, is_organization_principal: false } } })
  g.replace()
  await eventually(() => g.ended.length, 'the end')
  assert.deepEqual(g.ended.map(({ reason }) => reason), ['account_changed'])
})

test('rules of a company that arrive with the check are seen before they are cleared, and no work starts', UNIX, async t => {
  const g = place(t)
  await g.accounts.check()
  const sent = sentOf(g.accounts.report()[0])
  for (const rules of ['requirements.toml', 'managed_config.toml', 'team_hooks.json']) {
    g.plant({ rules })
    assert.deepEqual(await g.marks(), { state: 'rules' }, rules)
    assert.deepEqual(await g.marks({ working: true }), { state: 'rules' }, rules)
    assert.deepEqual(readdirSync(join(g.dir, 'scratch', 'check')).sort(), ['empty', 'home'])
  }
  assert.match((await g.accounts.problem('grok', sent)).error, /A company’s rules apply to Grok Build with this account\./)
})

test('a check whose end isn’t seen gives no mark, with or without rules of a company', UNIX, async t => {
  const g = place(t, { closesLate: 500 })
  const asks = closesMs => g.marks({ working: true, closesMs, lastMs: 500 })
  assert.equal((await asks(20_000)).mark, 'sealed ["grok","made-up-user","made-up-team"]')
  g.plant({ closesLate: 30_000 })
  assert.deepEqual(await asks(300), { state: 'unclear' })
  g.plant({ closesLate: 30_000, rules: 'managed_config.toml', rulesWith: 'agent' })
  assert.deepEqual(await asks(300), { state: 'rules' })
  g.plant({ rules: 'managed_config.toml', rulesWith: 'agent', leavesOpen: 5000 })
  for (const closesMs of [0, 300, 600]) assert.ok(['rules', 'unclear'].includes((await asks(closesMs)).state), `${closesMs} ms`)
  assert.deepEqual(await asks(20_000), { state: 'rules' })
})

test('a program that is too old is never asked about its sign-in', UNIX, async t => {
  const g = place(t, { version: 'grok 1.0.100 (made-up)' })
  assert.deepEqual(await g.marks(), { state: 'outdated' })
  assert.deepEqual(g.calls().map(({ args }) => args), [['--version']])
  await g.accounts.check()
  assert.deepEqual(g.accounts.report(), [])
  assert.match((await g.accounts.problem('grok', { agent: 'grok', method: 'grok.com', fingerprint: 'made-up' })).error, /too old/)
})

test('whatever a stranger sends to the check is refused, and the check goes on to its answer', UNIX, async t => {
  const g = place(t, { account: { ...named(), logs: [] } })
  const code = `import { grokNamed } from ${JSON.stringify(new URL('../grok-mark.mjs', import.meta.url).href)}
console.log(JSON.stringify(await grokNamed({ command: ${JSON.stringify(g.command)}, scratch: ${JSON.stringify(join(g.dir, 'scratch'))}, seal: String, limitMs: 25000, againMs: 100 })))`
  const runner = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => runner.kill('SIGKILL'))
  let said = ''
  runner.stdout.on('data', part => { said += part })
  const over = once(runner, 'close')
  await eventually(() => g.calls().some(({ authenticate }) => authenticate), 'the question')
  const [address, header] = g.calls().find(({ authenticate }) => authenticate).stream
  const [name, secret] = header.split('=')
  const { hostname, port } = new URL(address)
  const sends = (bytes, cut = false) => new Promise(ok => {
    let answer = ''
    const socket = connect(Number(port), hostname, () => { socket.write(Buffer.from(bytes, 'latin1')); if (cut) setTimeout(() => socket.resetAndDestroy(), 50) })
    socket.on('data', part => { answer += part }).on('error', () => {}).on('close', () => ok(answer.split('\r\n')[0]))
    setTimeout(() => socket.destroy(), 1500).unref()
  })
  const request = (value, { method = 'POST', path = '/v1/logs', body = 'no record', length = body.length, more = '' } = {}) => `${method} ${path} HTTP/1.1\r\nHost: ${hostname}\r\n${value === null ? '' : `${name}: ${value}\r\n`}${more}Content-Length: ${length}\r\n\r\n${body}`
  const wrong = { 'as many letters, more bytes': 'é'.repeat(secret.length), 'as many letters': 'a'.repeat(secret.length), 'fewer letters': 'a', 'more letters': `${secret}a`, empty: '', none: null, twice: `${secret}\r\n${name}: ${secret}` }
  for (const [what, value] of Object.entries(wrong)) assert.match(await sends(request(value)), / 404 /, what)
  assert.match(await sends(request(secret, { path: '/v1/traces' })), / 404 /)
  assert.match(await sends(request(secret, { method: 'PUT' })), / 404 /)
  assert.match(await sends(request('a', { body: 'x'.repeat(3_000_000) })), /^$| 404 /)
  for (const bytes of ['no request at all\r\n\r\n', '\0\xff\xfe', `GET / HTTP/1.1\r\nA: ${'a'.repeat(100_000)}\r\n\r\n`, `CONNECT made-up.example:443 HTTP/1.1\r\nHost: a\r\n\r\n`, request('a', { more: 'Connection: Upgrade\r\nUpgrade: websocket\r\n' }), request('a', { more: 'Expect: 100-continue\r\n' }), request('a', { more: 'Expect: made-up\r\n' })]) assert.doesNotMatch(await sends(bytes), / 200 /)
  await sends(request('a', { length: 5000 }), true)
  await sends(request(secret, { length: 5000 }), true)
  assert.equal(runner.exitCode, null)
  g.plant({})
  await over
  assert.deepEqual(JSON.parse(said).mark, JSON.stringify(['grok', 'made-up-user', 'made-up-team']))
})

test('the question for the account is gone when its runner is killed', UNIX, async t => {
  const g = place(t, { account: { ...named(), logs: [] } })
  const code = `import { grokNamed } from ${JSON.stringify(new URL('../grok-mark.mjs', import.meta.url).href)}
await grokNamed({ command: ${JSON.stringify(g.command)}, scratch: ${JSON.stringify(join(g.dir, 'scratch'))}, seal: String })`
  const runner = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: 'ignore' })
  t.after(() => runner.kill('SIGKILL'))
  await eventually(() => g.calls().some(({ authenticate }) => authenticate), 'the question')
  const { pid } = g.calls().find(({ authenticate }) => authenticate)
  t.after(() => { if (alive(pid)) process.kill(pid, 'SIGKILL') })
  assert.ok(alive(pid))
  runner.kill('SIGKILL')
  await once(runner, 'close')
  await eventually(() => !alive(pid), 'the program to end with its runner')
})

test('each way of having no mark says what to do', UNIX, async t => {
  const g = place(t)
  await g.accounts.check()
  const sent = sentOf(g.accounts.report()[0])
  const says = async planned => { g.plant(planned); return (await g.accounts.problem('grok', sent)) }
  const silent = await says({ account: { ...named(), logs: [] } })
  assert.deepEqual([silent.reason, /can’t tell which account.*internet/.test(silent.error)], ['account_unnamed', true])
  const out = await says({ models: [listed(OUT)], greeting: ['grok.com'] })
  assert.equal(out.reason, 'account_signed_out')
  withEnv(t, { XAI_API_KEY: 'made-up-key' })
  const key = await says({ models: [listed(OUT)], greeting: ['grok.com'] })
  assert.match(key.error, /API key/)
  g.plant({ models: [listed(IN)] })
  rmSync(g.signIn)
  assert.match((await g.accounts.problem('grok', sent)).error, /can’t tell which account/)
})
