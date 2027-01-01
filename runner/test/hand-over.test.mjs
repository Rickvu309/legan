import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { connect as dial, createServer as tcp } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { Refused, Revoked, Unreachable } from '../api.mjs'
import { legan } from '../home.mjs'
import { createLeftovers } from '../leftovers.mjs'
import { createProxyHost, proxiedAgent } from '../proxy.mjs'
import { proxySwitch } from '../proxy-switch.mjs'
import { TIMES } from '../proxy-wire.mjs'
import { tailnetOf } from '../tailscale.mjs'
import { SLOW_BUILD, builder } from './builder.mjs'
import { SIGN_IN_NAMES, fakeAgent } from './fake-agents.mjs'
import { commit as change, repository, run as git } from './git-fixture.mjs'
import { NO_TAILSCALE, alive, eventually } from './harness.mjs'
import { offerUpdate } from './offered.mjs'

for (const name of SIGN_IN_NAMES) delete process.env[name]
const settingsDir = mkdtempSync(join(tmpdir(), 'legan-own-claude-'))
process.env.CLAUDE_CONFIG_DIR = settingsDir
after(() => rmSync(settingsDir, { recursive: true, force: true }))

const POSIX = { skip: process.platform === 'win32', timeout: 60_000 }
const PROOF = 'p'.repeat(43)
const STORED = 'QZ'.repeat(12)
const MB = 1024 * 1024
const quick = { ...TIMES, pingMs: 60, beatMs: 40, unheardMs: 300, connectMs: 1500 }
const AGENT = `const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.400 (Claude Code)'); process.exit(0) }
if (process.argv.includes('auth')) { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0) }
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', () => {
  eval(prompt)
  console.log(JSON.stringify({ pid: process.pid }))
  setInterval(() => {}, 1000)
  setInterval(() => console.log(JSON.stringify({ still: true })), 20)
})`
const HALF = `fs.writeFileSync('half.js', 'half\\n'); fs.appendFileSync('README.md', 'more\\n')`

async function bench(t, { legan: answers = {}, times = quick, relay = (_way, chunk) => chunk, slowMs = 0 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hand-over-'))
  const scratch = join(dir, 'scratch')
  const temp = join(dir, 'temp')
  for (const folder of [scratch, temp]) mkdirSync(folder)
  const before = process.env.TMPDIR
  process.env.TMPDIR = temp
  t.after(() => { if (before === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = before })
  const { folder: repo, first: base } = repository(dir)
  const calls = []
  const act = (name, fallback) => async body => {
    calls.push(name)
    const answer = typeof answers[name] === 'function' ? await answers[name](body, calls.filter(one => one === name).length) : answers[name] ?? fallback
    if (answer instanceof Error) throw answer
    return answer
  }
  let refusal = null
  const beat = act('beat', {})
  const home = legan(join(dir, 'home'))
  proxySwitch(home).turn(true)
  home.writeSources({ own: { address: 'https://models.example', key: STORED } })
  const grants = { check: act('check', { ok: true }), redeem: act('redeem', { agent: 'claude', proof: PROOF }), beat: async body => { if (refusal) throw refusal; return beat(body) }, handover: act('handover', { ok: true }), finish: act('finish', {}) }
  const host = createProxyHost({
    home, api: { grants }, signedIn: async () => [{ agent: 'claude', method: 'claude.ai', fingerprint: 'f1' }], commands: { claude: fakeAgent(dir, 'claude', AGENT), codex: join(dir, 'no-codex') },
    address: async () => '127.0.0.1', allowed: () => true, port: 0, killGraceMs: 200, times, scratch,
  })
  const sockets = new Set()
  const between = tcp({ allowHalfOpen: true }, from => {
    const [name, port] = host.reported().address.split(':')
    const to = dial({ port, host: name, allowHalfOpen: true })
    const cut = () => { from.destroy(); to.destroy() }
    for (const [way, one, other] of [['there', from, to], ['back', to, from]]) {
      sockets.add(one)
      one.on('error', () => {}).on('end', () => other.end()).on('close', () => { if (!one.readableEnded) other.destroy() }).on('data', chunk => {
        const passed = relay(way, chunk, cut)
        if (passed) other.write(passed)
        if (!slowMs || way !== 'back') return
        one.pause()
        setTimeout(() => one.resume(), slowMs * chunk.length / MB)
      })
    }
  })
  await new Promise(ok => between.listen(0, '127.0.0.1', ok))
  t.after(async () => {
    await host.close()
    for (const socket of sockets) socket.destroy()
    between.close()
    rmSync(dir, { recursive: true, force: true })
  })
  await host.start()
  grants.open = act('open', { proof: PROOF, address: `127.0.0.1:${between.address().port}`, computer: 'Mac mini' })
  const seen = []
  const quit = new AbortController()
  let files = null
  const start = (work, { hands = true } = {}) => {
    const running = proxiedAgent({
      api: { grants }, proxy: { machine: 'mach_x', address: '127.0.0.1:1', grant: `lgg_${'a'.repeat(43)}` }, signedIn: async () => [], address: async () => '127.0.0.1', allowed: () => true, times, ...(hands && { onAway: given => { files = given } }),
    })({ agent: 'claude', model: 'haiku', prompt: work, cwd: repo, base, signal: quit.signal, onLine: line => seen.push(JSON.parse(line)) })
    running.catch(() => {})
    return running
  }
  const endedInLegan = (error = new Refused(403, 'grant_refused', 'The run has ended in Legan.')) => { refusal = error }
  const stopped = async (work, more) => {
    const running = start(work, more)
    await eventually(() => seen.length, 'the agent to start')
    const at = performance.now()
    quit.abort()
    await assert.rejects(running, { name: 'AbortError' })
    assert.ok(performance.now() - at < 1000, 'the person sees the stop at once')
    return seen.length
  }
  const nothingLeft = async () => {
    await eventually(() => host.working() === 0, 'the other computer to end')
    assert.deepEqual([alive(seen[0].pid), readdirSync(scratch), readdirSync(join(home.home, 'proxy-sessions')), readdirSync(temp).filter(name => name.startsWith('legan-patch-'))], [false, [], [], []])
  }
  const untouched = () => assert.equal(git(repo, 'status', '--porcelain'), '')
  const works = () => readdirSync(scratch).some(name => existsSync(join(scratch, name, 'work/half.js')))
  return { dir, repo, home, host, calls, works, open: grants.open, seen, start, endedInLegan, stopped, quit, nothingLeft, untouched, came: () => files.came, cut: () => files.cut() }
}

test('a stop ends the agent at once and brings its files back, and nothing stays on the other computer', POSIX, async t => {
  const b = await bench(t)
  const lines = await b.stopped(HALF)
  const beats = b.calls.filter(name => name === 'beat').length
  assert.equal(await b.came(), null)
  assert.deepEqual([readFileSync(join(b.repo, 'half.js'), 'utf8'), readFileSync(join(b.repo, 'README.md'), 'utf8')], ['half\n', '# App\nmore\n'])
  await b.nothingLeft()
  assert.equal(b.seen.length, lines, 'the page hears no more of the agent')
  assert.ok(b.calls.filter(name => name === 'beat').length <= beats + 1, 'the account is asked for no more')
  assert.deepEqual(b.calls.filter(name => name === 'handover' || name === 'finish'), ['handover', 'handover', 'finish'])
})

test('an agent that had changed nothing hands nothing over, and that is no failure', POSIX, async t => {
  const b = await bench(t)
  await b.stopped('void 0')
  assert.equal(await b.came(), null)
  await b.nothingLeft()
  b.untouched()
})

const REFUSED = {
  'the build was deleted': [new Refused(403, 'grant_refused', 'This build is no longer in Legan.'), 'grant_refused'],
  'the person lost the right': [new Refused(403, 'machine_paused', 'Laptop is paused in Legan.'), 'machine_paused'],
  'the computer with the account was removed': [new Revoked('gone'), 'machine_revoked'],
  'Legan can’t be reached': [new Unreachable('down'), 'grant_refused'],
}
for (const [name, [error, reason]] of Object.entries(REFUSED)) for (const asked of [1, 2]) test(`no file is taken over when ${name} ${asked === 1 ? 'before the files go' : 'while the files go'}`, POSIX, async t => {
  let sent = ''
  const b = await bench(t, { legan: { handover: (_body, nth) => nth >= asked ? error : { ok: true } }, relay: (way, chunk) => { if (way === 'back') sent += chunk.toString('latin1'); return chunk } })
  await b.stopped(HALF)
  assert.equal(await b.came(), reason)
  await b.nothingLeft()
  b.untouched()
  assert.equal(sent.includes('diff --git'), asked === 2)
})

test('a connection that is cut when half the files are over leaves nothing half on either computer', POSIX, async t => {
  let passed = 0
  let isStopped = false
  const b = await bench(t, {
    relay: (way, chunk, cut) => {
      if (way === 'back' && isStopped) passed += chunk.length
      if (passed > 2 * MB) return cut()
      return chunk
    },
  })
  const running = b.stopped(`${HALF}; fs.writeFileSync('big.bin', require('node:crypto').randomBytes(${4 * MB}))`)
  b.quit.signal.addEventListener('abort', () => { isStopped = true })
  await running
  assert.equal(await b.came(), 'proxy_cut')
  assert.ok(passed > 2 * MB)
  await b.nothingLeft()
  b.untouched()
})

test('the whole way back takes no longer than its limit, on both computers', POSIX, async t => {
  const b = await bench(t, { times: { ...quick, handMs: 500 }, legan: { handover: () => new Promise(() => {}) } })
  await b.stopped(HALF)
  const at = performance.now()
  assert.equal(await b.came(), 'timed_out')
  assert.ok(performance.now() - at < 3000)
  await b.nothingLeft()
  b.untouched()
})

test('a file that holds a saved key does not come back, and says so', POSIX, async t => {
  let sent = ''
  const b = await bench(t, { relay: (way, chunk) => { if (way === 'back') sent += chunk.toString('latin1'); return chunk } })
  await b.stopped(`fs.writeFileSync('key.txt', ['QZQZQZQZQZQZ', 'QZQZQZQZQZQZ'].join(''))`)
  assert.equal(await b.came(), 'change_holds_key')
  await b.nothingLeft()
  b.untouched()
  assert.ok(!sent.includes(STORED) && !b.calls.includes('handover'))
})

test('a computer with the account that is too old for this ends as before, and the page can say why', POSIX, async t => {
  let sent = Buffer.alloc(0)
  const b = await bench(t, {
    relay: (way, chunk) => {
      if (way === 'there') sent = Buffer.concat([sent, chunk])
      return way === 'back' ? Buffer.from(chunk.toString('latin1').replace('"handsOver":true', '"handsOver":null'), 'latin1') : chunk
    },
  })
  const running = b.start(HALF)
  await eventually(() => b.seen.length, 'the agent to start')
  b.quit.abort()
  await assert.rejects(running, { name: 'AbortError' })
  assert.equal(await b.came(), 'runner_outdated')
  await b.nothingLeft()
  b.untouched()
  assert.ok(!b.calls.includes('handover'))
  assert.ok(!sent.includes(Buffer.from([11, 0, 0, 0, 0])), 'it never gets a message it doesn’t know')
})

test('a build computer that is too old for this only cuts the connection, and the other one ends as before', POSIX, async t => {
  const b = await bench(t)
  const running = b.start(HALF, { hands: false })
  await eventually(() => b.seen.length, 'the agent to start')
  b.quit.abort()
  await assert.rejects(running, { name: 'AbortError' })
  await b.nothingLeft()
  b.untouched()
  assert.ok(!b.calls.includes('handover'))
})

for (const [name, end] of Object.entries({
  'the build computer needs it no more': b => b.cut(),
  'the runner with the account closes for an update': b => b.host.close(),
})) test(`the way back ends at once when ${name}`, POSIX, async t => {
  let isAsked = false
  const b = await bench(t, { legan: { handover: () => { isAsked = true; return new Promise(() => {}) } } })
  await b.stopped(HALF)
  await eventually(() => isAsked, 'the question to Legan')
  const at = performance.now()
  void end(b)
  assert.equal(await b.came(), 'proxy_cut')
  assert.ok(performance.now() - at < 2000)
  await b.nothingLeft()
  b.untouched()
})

const half = b => existsSync(join(b.repo, 'half.js')) && readFileSync(join(b.repo, 'half.js'), 'utf8')
const waits = running => Promise.race([running.then(() => 'ended', () => 'ended'), sleep(200, 'waits')])

test('a stop that the computer with the account hears from Legan first brings the files back, and the message that follows changes nothing', POSIX, async t => {
  const may = Promise.withResolvers()
  const b = await bench(t, { legan: { handover: (_body, nth) => nth === 1 ? may.promise : { ok: true } } })
  const running = b.start(HALF)
  await eventually(() => b.seen.length, 'the agent to start')
  b.endedInLegan()
  await eventually(() => b.calls.includes('handover'), 'the question to Legan')
  b.quit.abort()
  await assert.rejects(running, { name: 'AbortError' })
  await sleep(100)
  may.resolve({ ok: true })
  assert.equal(await b.came(), null)
  assert.equal(half(b), 'half\n')
  await b.nothingLeft()
  assert.deepEqual(b.calls.filter(name => name === 'handover'), ['handover', 'handover'])
})

test('files that are back before the build computer hears of the stop stay, and the run ends only with the stop', POSIX, async t => {
  const b = await bench(t)
  const running = b.start(HALF)
  await eventually(() => b.seen.length, 'the agent to start')
  b.endedInLegan()
  assert.equal(await b.came(), null)
  assert.equal(half(b), 'half\n')
  await b.nothingLeft()
  assert.equal(await waits(running), 'waits')
  b.quit.abort()
  await assert.rejects(running, { name: 'AbortError' })
})

test('a build computer that never hears of the stop ends the run as refused, with the files', POSIX, async t => {
  const b = await bench(t, { times: { ...quick, handMs: 800 } })
  const running = b.start(HALF)
  await eventually(() => b.seen.length, 'the agent to start')
  b.endedInLegan()
  await assert.rejects(running, { reason: 'grant_refused', message: 'The run has ended in Legan.' })
  assert.equal(await b.came(), null)
  assert.equal(half(b), 'half\n')
  await b.nothingLeft()
})

for (const [name, error] of Object.entries({
  'Legan refuses them': new Refused(403, 'grant_refused', 'This build is no longer in Legan.'),
  'Legan is too old to be asked': new Refused(404, 'not_found', 'Not found.'),
})) test(`a run that has ended in Legan ends as before, without its files, when ${name}`, POSIX, async t => {
  let sent = ''
  const b = await bench(t, { legan: { handover: error }, relay: (way, chunk) => { if (way === 'back') sent += chunk.toString('latin1'); return chunk } })
  const running = b.start(HALF)
  await eventually(() => b.seen.length, 'the agent to start')
  b.endedInLegan()
  await assert.rejects(running, { reason: 'grant_refused', message: 'The run has ended in Legan.' })
  assert.equal(await b.came(), 'grant_refused')
  await b.nothingLeft()
  b.untouched()
  assert.ok(!sent.includes('diff --git'))
})

for (const [name, { error, reason, hands }] of Object.entries({
  'the account changed': { error: new Refused(403, 'account_changed', 'Someone else is signed in.'), reason: 'account_changed' },
  'the computer with the account was removed': { error: new Revoked('gone'), reason: 'machine_revoked' },
  'the run took four hours': { error: new Refused(403, 'timed_out', 'The run went on for four hours.'), reason: 'timed_out' },
  'the run has ended and the build computer is too old to hear why': { error: undefined, reason: 'grant_refused', hands: false },
})) test(`nothing is handed over when ${name}`, POSIX, async t => {
  const b = await bench(t)
  const running = b.start(HALF, { hands })
  await eventually(() => b.seen.length, 'the agent to start')
  b.endedInLegan(error)
  await assert.rejects(running, { reason })
  await b.nothingLeft()
  b.untouched()
  assert.ok(!b.calls.includes('handover'))
})

test('a run that ends in Legan while the files of its finished agent are on their way still ends as stopped, with all files', POSIX, async t => {
  const onTheWay = Promise.withResolvers()
  let passed = 0
  const b = await bench(t, {
    legan: { beat: () => onTheWay.promise },
    times: { ...quick, unheardMs: 30_000 },
    slowMs: 50,
    relay: (way, chunk) => {
      if (way === 'back' && (passed += chunk.length) > MB) onTheWay.resolve(new Refused(403, 'grant_refused', 'The run has ended in Legan.'))
      return chunk
    },
  })
  const size = 16 * MB
  const running = b.start(`${HALF}; fs.writeFileSync('big.bin', require('node:crypto').randomBytes(${size})); setTimeout(() => process.exit(0), 100)`)
  await eventually(() => b.seen.length, 'the agent to start')
  assert.equal(await b.came(), null)
  assert.deepEqual([half(b), readFileSync(join(b.repo, 'big.bin')).length], ['half\n', size])
  assert.ok(b.calls.includes('handover'))
  assert.equal(await waits(running), 'waits')
  b.quit.abort()
  await assert.rejects(running, { name: 'AbortError' })
  await b.nothingLeft()
})

test('on a slow line the computer with the account stays until all files are over', POSIX, async t => {
  const size = 12 * MB
  const b = await bench(t, { slowMs: 150 })
  await b.stopped(`${HALF}; fs.writeFileSync('big.bin', require('node:crypto').randomBytes(${size}))`)
  assert.equal(await b.came(), null)
  assert.deepEqual([half(b), readFileSync(join(b.repo, 'big.bin')).length], ['half\n', size])
  await b.nothingLeft()
})

async function pair(t, times, answers = {}) {
  const there = await bench(t, { times, legan: answers })
  const b = await builder(t, { sweepLeftMs: 200, network: { ...tailnetOf('https://legan.example', NO_TAILSCALE), address: async () => '127.0.0.1', allowed: () => true, times } })
  const opened = await there.open({})
  b.backend.grants.answer = ({ step }) => step === 'open' ? opened : {}
  const start = (work = {}, prompt = HALF) => b.order(prompt, { proxy: { machine: 'mach_x', address: '127.0.0.1:1', grant: `lgg_${'a'.repeat(43)}` }, ...work })
  const stopped = async () => {
    const task = start()
    await eventually(there.works, 'the agent on the other computer')
    b.backend.askStop(task.id)
    await b.backend.settled(task.id, SLOW_BUILD)
    assert.equal(b.backend.events(task.id).at(-1).type, 'stopped')
    return task
  }
  const said = task => b.backend.until(() => b.backend.runs.get(task.id).unfinished, 60_000, 'what became of the files')
  return { ...b, there, works: there.works, begins: start, stopped, said }
}

test('a stopped attempt that follows a pull request keeps its files on the start of that attempt, also when the pull request got new commits meanwhile', { ...POSIX, timeout: 120_000 }, async t => {
  const b = await pair(t, quick)
  const pull = (files, message) => {
    git(b.folder, 'checkout', '-q', '-B', 'pull', files.from)
    const head = change(b.folder, files.put, message)
    git(b.folder, 'push', '-q', '-f', 'origin', 'pull')
    git(b.bare, 'update-ref', 'refs/pull/1/head', head)
    git(b.folder, 'checkout', '-q', 'main')
    return head
  }
  const old = pull({ from: 'main', put: { 'team.txt': 'old\n' } }, 'Old head')
  const seen = pull({ from: old, put: { 'team.txt': 'seen\n' } }, 'The head that the person saw')
  const task = b.begins({ attempt: 2, onto: { number: 1, head: seen } })
  await eventually(b.works, 'the agent on the other computer')
  pull({ from: seen, put: { 'team.txt': 'newer\n' } }, 'A teammate')
  b.backend.askStop(task.id)
  await b.backend.settled(task.id, SLOW_BUILD)
  const { commit, why } = await b.said(task)
  assert.equal(why, undefined)
  assert.deepEqual([git(b.folder, 'rev-parse', `${commit}^`), git(b.folder, 'show', `${commit}:team.txt`), git(b.folder, 'show', `${commit}:half.js`)], [b.first, 'seen', 'half'])
  assert.deepEqual(git(b.folder, 'diff', '--name-only', seen, commit).split('\n').toSorted(), ['README.md', 'half.js'])
})

test('a stopped build whose files are back before it hears of the stop is stopped with its unfinished code, and never finished, also when its agent had said that it was done', { ...POSIX, timeout: 120_000 }, async t => {
  const b = await pair(t, quick)
  const task = b.begins({}, `${HALF}; console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Done.' }))`)
  await eventually(b.works, 'the agent on the other computer')
  await eventually(() => b.there.calls.includes('beat'), 'a sign of life')
  b.there.endedInLegan()
  await eventually(() => b.there.calls.includes('finish') && b.there.host.working() === 0, 'the other computer to end')
  await sleep(300)
  assert.ok(!b.backend.events(task.id).some(({ type }) => ['done', 'failed', 'stopped'].includes(type)), 'the build waits for the stop')
  b.backend.askStop(task.id)
  await b.backend.settled(task.id, SLOW_BUILD)
  assert.equal(b.backend.events(task.id).at(-1).type, 'stopped')
  const { commit, why } = await b.said(task)
  assert.equal(why, undefined)
  assert.equal(git(b.folder, 'show', `${commit}:half.js`), 'half')
  assert.equal(git(b.folder, 'branch', '--list', 'legan/*'), '')
})

for (const [name, ends] of Object.entries({
  'when the files are back': { handMs: 30_000, answers: true },
  'when their time is over': { handMs: 1500, answers: false },
})) test(`an update of the build computer waits for the files of a stopped build, and starts ${name}`, { ...POSIX, timeout: 120_000 }, async t => {
  const asked = Promise.withResolvers()
  const may = Promise.withResolvers()
  const times = { ...quick, handMs: ends.handMs }
  const b = await pair(t, times, { handover: async () => { asked.resolve(); await may.promise; return { ok: true } } })
  const task = await b.stopped()
  await asked.promise
  const update = await offerUpdate(t, b)
  assert.ok(await update.waitsFor(/\(ending\)/), 'the way back keeps its runner')
  assert.equal(b.backend.runs.get(task.id).unfinished, undefined)
  if (ends.answers) may.resolve()
  await update.switched()
  const { commit, why, there: over } = b.backend.runs.get(task.id).unfinished
  if (ends.answers) assert.equal(git(b.folder, 'show', `${commit}:half.js`), 'half')
  else assert.deepEqual([commit, why, over], [undefined, 'timed_out', true])
})

function notes(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-left-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(join(dir, 'home'))
  const told = []
  const api = { unfinished: async (_id, { leaseToken: _lease, ...facts }) => { if (facts.why || facts.commit) told.push(facts); return { keep: true } } }
  const kept = () => existsSync(join(home.home, 'runner-left')) ? readdirSync(join(home.home, 'runner-left')) : []
  const open = () => {
    const lifetime = new AbortController()
    const left = createLeftovers({ home, api, openPlace: () => { throw new Error('no save is needed') }, signal: lifetime.signal })
    return { ...left, close: () => lifetime.abort() }
  }
  const contextOf = async () => ({ repo: { path: dir }, secrets: [] })
  const build = (left, id, facts = {}) => {
    const work = join(home.work, id)
    mkdirSync(work, { recursive: true })
    left.begin({ id, leaseToken: 'lease' }, work, { order: 'wo1', apart: true, ...facts })
    const files = Promise.withResolvers()
    let cuts = 0
    left.away(id, { came: files.promise, cut: () => { cuts++; files.resolve('proxy_cut') } })
    const ends = () => left.take({ id, ended: Promise.resolve(), release: async () => {}, contextOf })
    return { came: files.resolve, ends, cuts: () => cuts }
  }
  return { told, kept, open, build, contextOf }
}

test('the reason that no files came back reaches Legan with the word that it happened over there', POSIX, async t => {
  const n = notes(t)
  const left = n.open()
  const one = n.build(left, 'run-1')
  const ending = one.ends()
  await left.sweep({ active: () => false, contextOf: n.contextOf })
  assert.deepEqual([n.told, n.kept()], [[], ['run-1.json']], 'nothing is told while the files are on their way')
  one.came('machine_paused')
  await ending
  assert.deepEqual([n.told, n.kept()], [[{ why: 'machine_paused', there: true }], []])
})

test('a new attempt of the same work order on this computer ends the wait for the files of the one before, and of no other', POSIX, async t => {
  const n = notes(t)
  const left = n.open()
  const [works, ended, other] = [n.build(left, 'run-1'), n.build(left, 'run-2'), n.build(left, 'run-3', { order: 'wo2' })]
  const ending = [ended.ends(), other.ends()]
  left.instead('wo1')
  assert.deepEqual([works.cuts(), ended.cuts(), other.cuts()], [0, 1, 0])
  other.came('proxy_cut')
  await Promise.all(ending)
  works.came(null)
})

for (const when of ['before', 'after']) test(`a runner that closes ${when} the build has ended doesn’t wait for the files, and says so when it is back`, POSIX, async t => {
  const n = notes(t)
  const left = n.open()
  const one = n.build(left, 'run-1')
  if (when === 'before') left.close()
  const ending = one.ends()
  if (when === 'after') left.close()
  await ending
  assert.deepEqual([one.cuts() > 0, n.told, n.kept()], [true, [], ['run-1.json']])
  await n.open().sweep({ active: () => false, contextOf: n.contextOf })
  assert.deepEqual([n.told, n.kept()], [[{ why: 'proxy_cut', there: true }], []])
})

test('a runner that was killed while the agent worked over there says later that no files came back', POSIX, async t => {
  const n = notes(t)
  n.build(n.open(), 'run-1')
  await n.open().sweep({ active: () => false, contextOf: n.contextOf })
  assert.deepEqual(n.told, [{ why: 'not_brought', there: true }])
})
