import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fsp from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { Refused, Unreachable } from '../api.mjs'
import { getCommit } from '../code-get.mjs'
import { baseIn, failureFrom, packCommit, receiveCommit } from '../code.mjs'
import { legan } from '../home.mjs'
import { createProxyHost } from '../proxy.mjs'
import { proxySwitch } from '../proxy-switch.mjs'
import { LIMITS, TIMES, createWire } from '../proxy-wire.mjs'
import { commit, repository, run as git } from './git-fixture.mjs'
import { eventually } from './harness.mjs'

const POSIX = { skip: process.platform === 'win32' && 'It puts a shell script in place of git' }
const PROOF = 'p'.repeat(43)
const STORED = 'QZ'.repeat(12)
const BRANCH = 'legan/wo-1-attempt-1-abcdef'
const quick = { ...TIMES, pingMs: 60, idleMs: 1500, connectMs: 1500 }
const grantOf = letter => `lgg_${letter.repeat(43)}`

function build(folder, files, { message = 'Fix the sum', branch = BRANCH } = {}) {
  git(folder, 'checkout', '-q', '-b', branch)
  const head = commit(folder, files, message)
  git(folder, 'checkout', '-q', 'main')
  return head
}

function cloned(bare, folder, ...options) {
  git(join(folder, '..'), 'clone', '-q', '--no-local', ...options, bare, folder)
  git(folder, 'config', 'user.name', 'Lan')
  git(folder, 'config', 'user.email', 'lan@kestrel.example')
  return folder
}

const objects = folder => git(folder, 'cat-file', '--batch-all-objects', '--batch-check=%(objectname)').split('\n').sort()
const files = folder => readdirSync(join(folder, '.git'), { recursive: true }).map(name => String(name).replaceAll('\\', '/')).filter(name => name !== 'index').sort()
const kept = (folder, hash) => {
  try {
    git(folder, 'cat-file', '-e', hash)
    return true
  } catch {
    return false
  }
}
const stateOf = folder => ({
  refs: git(folder, 'for-each-ref'), head: git(folder, 'rev-parse', 'HEAD'), status: git(folder, '--no-optional-locks', 'status', '--porcelain'), objects: objects(folder),
  config: readFileSync(join(folder, '.git/config'), 'utf8'), files: files(folder), shallow: existsSync(join(folder, '.git/shallow')) && readFileSync(join(folder, '.git/shallow'), 'utf8'),
})

function permits() {
  const all = new Map()
  const asked = []
  const no = () => { throw new Refused(403, 'grant_refused', 'Legan gave no permission to get this code.') }
  return {
    asked,
    give(grant, permit) { all.set(grant, permit) },
    api: address => ({
      code: {
        async open({ grant, address: from, repository, commit }) {
          asked.push('open')
          const permit = all.get(grant)
          if (!permit || permit.used || permit.repository !== repository || permit.commit !== commit) no()
          permit.from = from
          return { proof: PROOF, address: address(), computer: 'Laptop' }
        },
        async redeem({ grant, session, address: from }) {
          asked.push('redeem')
          const permit = all.get(grant)
          if (!permit?.from || permit.from !== from || (permit.used && permit.used !== session)) no()
          permit.used = session
          return { repository: permit.repository, commit: permit.commit, proof: PROOF }
        },
      },
    }),
  }
}

async function desks(t, { files, secrets = [], host: hostOptions = {}, holder, receiver, grants = {}, redeem } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-code-test-')))
  const temp = join(dir, 'temp')
  mkdirSync(temp)
  const source = repository(dir, 'app', files)
  const laptop = holder ? holder(source, join(dir, 'laptop')) : source.folder
  const desktop = receiver ? receiver(source, join(dir, 'desktop')) : cloned(source.bare, join(dir, 'desktop'))
  const home = { ...legan(join(dir, 'home')), readRepos: () => [{ key: source.key, path: laptop }], secrets: () => secrets }
  proxySwitch(home).turn(true)
  const legan1 = permits()
  let waiting = 0
  const lines = []
  let host = null
  const api = legan1.api(() => host.reported().address)
  host = createProxyHost({ home, api: { code: { ...api.code, ...(redeem && { redeem: body => { waiting++; return redeem(body, api.code.redeem, home) } }) }, grants }, signedIn: async () => [], commands: {}, log: line => lines.push(line), address: async () => '127.0.0.1', allowed: () => true, port: 0, times: quick, ...hostOptions })
  t.after(async () => {
    await host.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  await host.start()
  const repo = { key: source.key, path: desktop, remote: 'origin', defaultBranch: 'main' }
  const get = (hash, { grant = grantOf('a'), give = true, ...options } = {}) => {
    if (give) legan1.give(grant, { repository: source.key, commit: hash })
    return getCommit({ api, code: { grant }, repo, commit: hash, tip: options.tip ?? git(desktop, 'rev-parse', 'refs/remotes/origin/main'), temp, address: async () => '127.0.0.1', allowed: () => true, times: quick, ...options })
  }
  return { ...source, dir, temp, laptop, desktop, home, host, lines, repo, get, permits: legan1, waiting: () => waiting }
}

const refused = (reason, pattern = /./) => error => {
  assert.equal(error.reason, reason, error.stack)
  assert.match(error.message, pattern)
  return true
}

async function leavesNothing(desk, act, expected) {
  const before = stateOf(desk.desktop)
  await assert.rejects(act(), expected)
  assert.deepEqual(stateOf(desk.desktop), before)
  assert.deepEqual(readdirSync(desk.temp), [])
}

async function stranger(t, desk, act) {
  const server = createServer()
  server.on('upgrade', (req, socket) => {
    socket.on('error', () => {})
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nconnection: Upgrade\r\nupgrade: legan-proxy\r\nx-legan-proof: ${PROOF}\r\n\r\n`)
    const wire = createWire(socket, quick)
    void act(wire, socket).catch(() => {})
  })
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  t.after(() => { server.closeAllConnections(); server.close() })
  const api = { code: { open: async () => ({ proof: PROOF, address: `127.0.0.1:${server.address().port}`, computer: 'Laptop' }) } }
  return (hash, options) => desk.get(hash, { api, ...options })
}

const packOf = (folder, input) => execFileSync('git', ['pack-objects', '--revs', '--stdout', '-q'], { cwd: folder, input, stdio: ['pipe', 'pipe', 'ignore'] })
const rawOf = (folder, hash) => execFileSync('git', ['cat-file', 'commit', hash], { cwd: folder })
const sends = (raw, pack) => async wire => {
  await wire.put('settings', raw)
  await wire.putAll('pack', [pack])
  await wire.put('sent')
}

test('a commit crosses to another computer with its exact hash, and nothing beside it crosses', async t => {
  const desk = await desks(t, { files: { 'README.md': '# App\n', 'src/sum.js': 'export const sum = (a, b) => a - b\n', '.gitignore': '.env\n*.log\n' } })
  const { laptop, desktop, first } = desk
  const other = build(laptop, { 'private.txt': 'another branch\n' }, { branch: 'mine' })
  writeFileSync(join(laptop, '.env'), 'PASSWORD=made-up\n')
  writeFileSync(join(laptop, 'debug.log'), 'ignored\n')
  git(laptop, 'config', 'legan.private', 'a setting')
  const head = build(laptop, { 'src/sum.js': 'export const sum = (a, b) => a + b\n', 'notes/ghi chú.md': 'mới\n' })
  const before = stateOf(desktop)
  const held = stateOf(laptop)
  await desk.get(head)
  const after = stateOf(desktop)
  const wanted = git(laptop, 'rev-list', '--objects', '--no-object-names', head, `^${first}`).split('\n')
  assert.deepEqual(after.objects, [...before.objects, ...wanted].sort())
  const added = after.files.filter(name => !before.files.includes(name))
  assert.ok(added.length >= 2 && added.every(name => /^objects\/pack\/pack-[0-9a-f]+\.(?:pack|idx|rev)$/.test(name)), added.join())
  assert.deepEqual({ ...after, objects: null, files: null }, { ...before, objects: null, files: null })
  assert.equal(git(desktop, 'rev-parse', `${head}^`), first)
  assert.equal(git(desktop, 'show', `${head}:src/sum.js`), 'export const sum = (a, b) => a + b')
  assert.equal(kept(desktop, other), false)
  assert.deepEqual(stateOf(laptop), held)
  assert.deepEqual(readdirSync(desk.temp), [])
  git(desktop, 'fsck', '--strict', head)
  await eventually(() => desk.host.working() === 0, 'the computer with the code to be free again')
})

test('a permission works once, for one commit of one repository, and the computer with the code says nothing without one', async t => {
  const desk = await desks(t)
  const head = build(desk.laptop, { 'a.txt': 'a\n' })
  const second = build(desk.laptop, { 'b.txt': 'b\n' }, { branch: 'legan/wo-2-attempt-1-abcdef' })
  await leavesNothing(desk, () => desk.get(head, { give: false }), refused('grant_refused'))
  desk.permits.give(grantOf('b'), { repository: desk.key, commit: second })
  await leavesNothing(desk, () => desk.get(head, { grant: grantOf('b'), give: false }), refused('grant_refused'))
  desk.permits.give(grantOf('c'), { repository: 'git.example.com/acme/other', commit: head })
  await leavesNothing(desk, () => desk.get(head, { grant: grantOf('c'), give: false }), refused('grant_refused'))
  assert.deepEqual(desk.permits.asked, ['open', 'open', 'open'])
  const unasked = { api: { code: { open: async () => ({ proof: PROOF, address: desk.host.reported().address, computer: 'Laptop' }) } } }
  const [here, nowhere] = await Promise.all([head, 'f'.repeat(40)].map(hash => desk.get(hash, { ...unasked, give: false, grant: grantOf('d') }).then(() => null, error => [error.reason, error.message])))
  assert.deepEqual(here, ['grant_refused', 'Legan gave no permission to get this code.'])
  assert.deepEqual(nowhere, here)
  await desk.get(head)
  await assert.rejects(desk.get(head, { give: false }), refused('grant_refused'))
})

test('a commit that is gone, or was never a build, is not sent', async t => {
  const desk = await desks(t)
  const own = build(desk.laptop, { 'a.txt': 'a\n' }, { branch: 'mine' })
  await leavesNothing(desk, () => desk.get('f'.repeat(40)), refused('commit_gone', /no longer on the computer/))
  await leavesNothing(desk, () => desk.get(own), refused('commit_gone', /no longer on the computer/))
})

test('a repository that isn’t added now, or that Git can’t read, never makes the code count as gone', async t => {
  const desk = await desks(t)
  const head = build(desk.laptop, { 'a.txt': 'a\n' })
  const { readRepos } = desk.home
  const away = `${desk.laptop}-away`
  const unread = refused('repo_missing', /couldn’t read its folder/)
  desk.home.readRepos = () => []
  await leavesNothing(desk, () => desk.get(head), unread)
  desk.home.readRepos = readRepos
  renameSync(desk.laptop, away)
  await leavesNothing(desk, () => desk.get(head), unread)
  mkdirSync(desk.laptop)
  await leavesNothing(desk, () => desk.get(head), unread)
  rmdirSync(desk.laptop)
  renameSync(away, desk.laptop)
  await desk.get(head)
})

test('a commit that holds a saved key stays where it is, and a key the default branch already has stops nothing', async t => {
  const desk = await desks(t, { secrets: [STORED], files: { 'old.txt': `${STORED}\n`, 'a.txt': 'a\n' } })
  const attempts = [
    [{ 'src/key.txt': `one\n${STORED}\n` }, 'Add it', /^The file src\/key\.txt holds a key/],
    [{ 'image.bin': Buffer.concat([Buffer.from([0, 1, 255]), Buffer.from(STORED), Buffer.alloc(200_000)]) }, 'Add it', /^The file image\.bin holds a key/],
    [{ [`${STORED}.txt`]: 'b' }, 'Add it', /^The name of a file or folder holds a key/],
    [{ 'b.txt': 'b' }, `Use ${STORED}`, /^The message of the commit holds a key/],
  ]
  for (const [index, [files, message, words]] of attempts.entries()) {
    const head = build(desk.laptop, files, { message, branch: `legan/wo-${index + 2}-attempt-1-abcdef` })
    await leavesNothing(desk, () => desk.get(head, { grant: grantOf(String(index)) }), error => refused('change_holds_key', words)(error) && !error.message.includes(STORED))
  }
  assert.ok(!desk.lines.join('\n').includes(STORED))
  await desk.get(build(desk.laptop, { 'a.txt': 'b\n' }))
})

test('what isn’t exactly the commit Legan named is thrown away', async t => {
  const desk = await desks(t)
  const { laptop, desktop, first } = desk
  const head = build(laptop, { 'a.txt': 'a\n' })
  const other = build(laptop, { 'a.txt': 'b\n' }, { branch: 'other' })
  const good = packOf(laptop, `${head}\n^${first}\n`)
  const bad = Buffer.from(good)
  bad[bad.length - 30] ^= 1
  const nested = git(laptop, 'commit-tree', execFileSync('git', ['mktree'], { cwd: laptop, input: `160000 commit ${other}\tinside\n`, encoding: 'utf8' }).trim(), '-p', first, '-m', 'nested')
  const hooks = execFileSync('git', ['mktree'], { cwd: laptop, input: `040000 tree ${git(laptop, 'rev-parse', `${head}^{tree}`)}\t.git\n`, encoding: 'utf8' }).trim()
  const inside = git(laptop, 'commit-tree', hooks, '-p', first, '-m', 'inside')
  const orphan = git(laptop, 'commit-tree', `${head}^{tree}`, '-m', 'no parent')
  const merge = git(laptop, 'commit-tree', `${head}^{tree}`, '-p', first, '-p', other, '-m', 'two parents')
  const second = git(laptop, 'commit-tree', `${other}^{tree}`, '-p', head, '-m', 'on another build')
  const whole = hash => packOf(laptop, `${hash}\n^${first}\n`)
  const raw = hash => rawOf(laptop, hash)
  const cases = [
    [head, sends(raw(head), whole(other)), 'proxy_cut'],
    [head, sends(raw(head), bad), 'proxy_cut'],
    [head, sends(raw(head), Buffer.from('PACK but not really')), 'proxy_cut'],
    [head, sends(raw(head), good.subarray(0, -40)), 'proxy_cut'],
    [head, sends(raw(other), whole(other)), 'proxy_cut'],
    [head, sends(Buffer.concat([raw(head), Buffer.from('\n')]), good), 'proxy_cut'],
    [nested, sends(raw(nested), whole(nested)), 'patch_refused'],
    [inside, sends(raw(inside), whole(inside)), 'proxy_cut'],
    [orphan, sends(raw(orphan), whole(orphan)), 'commit_missing'],
    [merge, sends(raw(merge), whole(merge)), 'commit_missing'],
    [second, sends(raw(second), whole(second)), 'base_missing'],
    [head, async wire => { await wire.putAll('pack', [good]) }, 'proxy_cut'],
    [head, async wire => { await wire.put('sent') }, 'proxy_cut'],
    [head, async wire => { await wire.put('settings', raw(head)); await wire.put('settings', raw(head)) }, 'proxy_cut'],
    [head, async wire => { await wire.put('settings', raw(head)); await wire.put('pack', '') }, 'proxy_cut'],
    [head, async wire => { await wire.put('settings', raw(head)); await wire.put('patch', 'x') }, 'proxy_cut'],
  ]
  for (const [hash, act, reason] of cases) {
    const get = await stranger(t, desk, act)
    await leavesNothing(desk, () => get(hash), refused(reason))
  }
  const more = await stranger(t, desk, sends(raw(head), packOf(laptop, `${head}\n${other}\n^${first}\n`)))
  await more(head)
  assert.deepEqual([kept(desktop, head), kept(desktop, other)], [true, false])
})

test('a commit never starts a hook, a filter or a setting on the computer that gets it', POSIX, async t => {
  const desk = await desks(t)
  const { laptop, desktop, dir } = desk
  const ran = join(dir, 'ran')
  const script = join(dir, 'script')
  writeFileSync(script, `#!/bin/sh\necho "$0" >> '${ran}'\ncat\n`)
  chmodSync(script, 0o755)
  mkdirSync(join(desktop, '.git/hooks'), { recursive: true })
  for (const name of ['reference-transaction', 'post-checkout', 'post-merge', 'post-index-change', 'pre-auto-gc', 'fsmonitor-watchman']) {
    writeFileSync(join(desktop, '.git/hooks', name), readFileSync(script))
    chmodSync(join(desktop, '.git/hooks', name), 0o755)
  }
  for (const [name, value] of [['core.fsmonitor', script], ['filter.run.smudge', script], ['filter.run.clean', script], ['filter.run.process', script], ['diff.run.textconv', script], ['diff.external', script], ['diff.run.command', script]]) git(desktop, 'config', name, value)
  const config = `[core]\n\thooksPath = .\n\tfsmonitor = ${script}\n[include]\n\tpath = ${script}\n`
  const head = build(laptop, { '.gitattributes': '* filter=run diff=run\n', config, 'hooks/reference-transaction': readFileSync(script), 'info/attributes': '* filter=run\n', '.gitconfig': config })
  rmSync(ran, { force: true })
  await desk.get(head)
  assert.equal(existsSync(ran), false, existsSync(ran) ? readFileSync(ran, 'utf8') : '')
  assert.equal(git(desktop, 'cat-file', '-t', head), 'commit')
})

test('code over the limits is refused while it is read, on both sides', async t => {
  const desk = await desks(t)
  const { laptop } = desk
  const limits = { ...LIMITS, pack: 300_000, tree: 5_000_000, files: 20 }
  const big = build(laptop, { 'big.bin': randomBytes(400_000) })
  const { chunks } = await packCommit(laptop, big, { limits })
  await assert.rejects(Array.fromAsync(chunks), refused('tree_too_large', /more than 0 MB compressed/))
  const raw = rawOf(laptop, big)
  let sent = 0
  const endless = await stranger(t, desk, async wire => {
    await wire.put('settings', raw)
    for (const head = Buffer.from(`PACK\0\0\0\x02\0\0\0\x01`); ; sent += 65_536) await wire.put('pack', sent ? randomBytes(65_536) : Buffer.concat([head, randomBytes(65_524)]))
  })
  await leavesNothing(desk, () => endless(big, { limits }), error => ['tree_too_large', 'proxy_cut'].includes(error.reason))
  assert.ok(sent < 20_000_000, `${sent} bytes were taken`)
  await leavesNothing(desk, () => desk.get(big, { limits }), refused('tree_too_large', /more than 0 MB compressed/))
  const wide = build(laptop, { 'zeros.bin': Buffer.alloc(6_000_000) }, { branch: 'legan/wo-2-attempt-1-abcdef' })
  await assert.rejects(packCommit(laptop, wide, { limits }), refused('tree_too_large', /changed files take 6 MB/))
  await leavesNothing(desk, () => desk.get(wide, { limits, grant: grantOf('b') }), refused('tree_too_large', /changed files take 6 MB/))
  const many = build(laptop, Object.fromEntries(Array.from({ length: 21 }, (_, n) => [`n/${n}.txt`, `${n}`])), { branch: 'legan/wo-3-attempt-1-abcdef' })
  await leavesNothing(desk, () => desk.get(many, { limits, grant: grantOf('c') }), refused('tree_too_large', /changes 21 files/))
})

test('a transfer that breaks, goes silent, takes too long or is stopped has its own reason and leaves nothing', async t => {
  const desk = await desks(t)
  const { laptop, first } = desk
  const head = build(laptop, { 'big.bin': randomBytes(900_000) })
  const half = packOf(laptop, `${head}\n^${first}\n`).subarray(0, 400_000)
  const begun = async wire => {
    await wire.put('settings', rawOf(laptop, head))
    await wire.putAll('pack', [half])
  }
  const broken = await stranger(t, desk, async (wire, socket) => { await begun(wire); socket.destroy() })
  await leavesNothing(desk, () => broken(head), refused('proxy_cut', /connection .* was lost/))
  const silent = await stranger(t, desk, async (wire, socket) => { await begun(wire); socket.write = () => true })
  await leavesNothing(desk, () => silent(head), refused('proxy_cut'))
  const slow = await stranger(t, desk, begun)
  await leavesNothing(desk, () => slow(head, { longestMs: 600 }), refused('timed_out', /took too long/))
  await leavesNothing(desk, () => slow(head, { stillMs: 600 }), refused('timed_out', /No code arrived for 1 seconds/))
  const packing = await stranger(t, desk, async () => {})
  await leavesNothing(desk, () => packing(head, { readyMs: 600 }), refused('timed_out', /No code arrived for 1 seconds/))
  const stop = new AbortController()
  const stopped = await stranger(t, desk, async wire => { await begun(wire); stop.abort(new Error('stopped by the person')) })
  await leavesNothing(desk, () => stopped(head, { signal: stop.signal }), /stopped by the person/)
})

test('Tailscale that is off, a proxy that is off and a computer that doesn’t answer each have their own reason', async t => {
  const desk = await desks(t)
  const head = build(desk.laptop, { 'a.txt': 'a\n' })
  await leavesNothing(desk, () => desk.get(head, { address: async () => null }), refused('proxy_unreachable', /Tailscale isn’t running/))
  assert.deepEqual(desk.permits.asked, [])
  const nobody = { code: { open: async () => ({ proof: PROOF, address: '127.0.0.1:1', computer: 'Laptop' }) } }
  await leavesNothing(desk, () => desk.get(head, { api: nobody }), refused('proxy_unreachable'))
  const elsewhere = { code: { open: async () => ({ proof: 'q'.repeat(43), address: desk.host.reported().address, computer: 'Laptop' }) } }
  await leavesNothing(desk, () => desk.get(head, { api: elsewhere, grant: grantOf('b') }), refused('grant_refused'))
  const { address } = desk.host.reported()
  proxySwitch(desk.home).turn(false)
  await desk.host.check()
  const off = { code: { open: async () => ({ proof: PROOF, address, computer: 'Laptop' }) } }
  await leavesNothing(desk, () => desk.get(head, { api: off, grant: grantOf('c') }), refused('proxy_unreachable'))
})

test('a computer with the code that can’t reach Legan says so, and not that Legan refused', async t => {
  for (const error of [new Unreachable('No answer.'), new Error('An answer that makes no sense.')]) {
    const desk = await desks(t, { redeem: async () => { throw error } })
    const head = build(desk.laptop, { 'a.txt': 'a\n' })
    await leavesNothing(desk, () => desk.get(head), refused('legan_unreachable_there', /couldn’t reach Legan to check the permission/))
  }
})

async function dial(host, path, letter, localAddress) {
  const [name, port] = host.reported().address.split(':')
  const req = request({ host: name, port, path, localAddress, headers: { connection: 'Upgrade', upgrade: 'legan-proxy', 'x-legan-proxy': '1', authorization: `Bearer ${grantOf(letter)}` } })
  return new Promise((ok, no) => {
    req.once('upgrade', (_, socket) => ok({ status: 101, socket: socket.on('error', () => {}) }))
    req.once('response', res => { res.resume(); ok({ status: res.statusCode }) })
    req.once('error', no).end()
  })
}

async function hold(t, desk, head, letter) {
  desk.permits.give(grantOf(letter), { repository: desk.key, commit: head, from: '127.0.0.1' })
  const { status, socket } = await dial(desk.host, '/code', letter)
  assert.equal(status, 101)
  t.after(() => socket.destroy())
  return socket
}

test('turning the proxy off ends a lent run at once, also beside a transfer that nobody reads', async t => {
  const grants = { check: async () => ({ ok: true }), redeem: async () => ({ run: 'run_1', agent: 'claude', proof: PROOF }), beat: async () => ({ ok: true }), finish: async () => {} }
  const desk = await desks(t, { grants, host: { times: TIMES } })
  const head = build(desk.laptop, { 'big.bin': randomBytes(40_000_000) })
  const { socket: run } = await dial(desk.host, '/run', 'r')
  t.after(() => run.destroy())
  run.resume()
  const stalled = await hold(t, desk, head, '1')
  await eventually(() => stalled.readableLength > 10_000, 'the packed code to arrive')
  await sleep(1000)
  assert.deepEqual(desk.host.doing(), ['1 using an account here from another computer', '1 sending the code of a build to another computer'])
  const gone = new Promise(ok => run.once('close', ok))
  const started = performance.now()
  proxySwitch(desk.home).turn(false)
  const checked = desk.host.check()
  await gone
  const took = performance.now() - started
  stalled.destroy()
  await checked
  assert.ok(took < TIMES.pingMs / 2, `${Math.round(took)} ms`)
})

test('a transfer ends when the other computer leaves, and when it takes too long', async t => {
  const desk = await desks(t, { host: { codeMs: 700, times: { ...quick, idleMs: 60_000 } } })
  const head = build(desk.laptop, { 'big.bin': randomBytes(12_000_000) })
  const left = await hold(t, desk, head, '1')
  left.destroy()
  await eventually(() => desk.host.working() === 0, 'the transfer to end')
  assert.ok(!desk.lines.join('\n').includes('timed_out'), desk.lines.join('\n'))
  await hold(t, desk, head, '2')
  await eventually(() => desk.host.working() === 0, 'the transfer to end')
  assert.match(desk.lines.join('\n'), /timed_out/)
})

test('a proxy turned off while Legan is asked sends nothing', async t => {
  const desk = await desks(t, { redeem: async (body, ask, home) => { const said = await ask(body); proxySwitch(home).turn(false); return said } })
  const head = build(desk.laptop, { 'a.txt': 'a\n' })
  await leavesNothing(desk, () => desk.get(head), refused('proxy_off', /turned off on the computer with the code/))
})

test('requests without permission take no place from a good one, and ten of them shut the door for that computer', { skip: process.platform === 'darwin' && 'It needs a second local address' }, async t => {
  const [asked, both] = [Promise.withResolvers(), Promise.withResolvers()]
  const waits = new Map([...'xyz'].map(letter => [grantOf(letter), asked.promise]).concat([...'hi'].map(letter => [grantOf(letter), both.promise])))
  const desk = await desks(t, { redeem: async (body, ask) => { await waits.get(body.grant); return ask(body) } })
  const head = build(desk.laptop, { 'big.bin': randomBytes(12_000_000) })
  const bad = ['x', 'y'].map(letter => dial(desk.host, '/code', letter, '127.0.0.2'))
  await eventually(() => desk.waiting() === 2, 'two requests that wait for Legan')
  await hold(t, desk, head, 'g')
  asked.resolve()
  assert.deepEqual((await Promise.all(bad)).map(({ status }) => status), [403, 403])
  const tries = []
  for (let n = 0; n < 9; n++) tries.push((await dial(desk.host, '/code', 'z', '127.0.0.2')).status)
  assert.deepEqual(tries, [...Array(8).fill(403), 429])
  const good = [...'hi'].map(letter => {
    desk.permits.give(grantOf(letter), { repository: desk.key, commit: head, from: '127.0.0.1' })
    return dial(desk.host, '/code', letter)
  })
  await eventually(() => desk.waiting() === 13, 'two good requests that wait for Legan')
  both.resolve()
  const answers = await Promise.all(good)
  for (const { socket } of answers) if (socket) t.after(() => socket.destroy())
  assert.deepEqual(answers.map(({ status }) => status).sort(), [101, 503])
})

test('only an address inside Tailscale is asked for code', async t => {
  const desk = await desks(t)
  const head = build(desk.laptop, { 'a.txt': 'a\n' })
  const outside = { code: { open: async () => ({ proof: PROOF, address: desk.host.reported().address, computer: 'Laptop' }) } }
  await leavesNothing(desk, () => desk.get(head, { api: outside, allowed: undefined }), refused('proxy_unreachable', /no Tailscale address/))
  assert.deepEqual(desk.permits.asked, [])
})

const write = (folder, type, input) => execFileSync('git', ['hash-object', '-w', '--literally', '-t', type, '--stdin'], { cwd: folder, input, encoding: 'utf8' }).trim()

test('old features of Git add nothing to what is sent, and hide no saved key', async t => {
  const desk = await desks(t, { secrets: [STORED] })
  const { laptop, first } = desk
  git(laptop, 'checkout', '-q', '--orphan', 'own')
  const own = commit(laptop, { 'own.txt': `${STORED}\n` })
  git(laptop, 'checkout', '-q', 'main')
  const head = build(laptop, { 'a.txt': 'a\n' })
  const wanted = git(laptop, 'rev-list', '--objects', '--no-object-names', head, `^${first}`).split('\n').sort()
  mkdirSync(join(laptop, '.git/info'), { recursive: true })
  writeFileSync(join(laptop, '.git/info/grafts'), `${head} ${first} ${own}\n`)
  const { chunks } = await packCommit(laptop, head, { secrets: [STORED] })
  git(desk.dir, 'init', '-q', '--bare', 'look')
  const look = join(desk.dir, 'look')
  execFileSync('git', ['index-pack', '--stdin'], { cwd: look, input: Buffer.concat(await Array.fromAsync(chunks)), stdio: ['pipe', 'ignore', 'pipe'] })
  assert.deepEqual(git(look, 'cat-file', '--batch-all-objects', '--batch-check=%(objectname)').split('\n').sort(), wanted)
  rmSync(join(laptop, '.git/info/grafts'))
  const hidden = build(laptop, { 'key.txt': `${STORED}\n` }, { branch: 'legan/wo-2-attempt-1-abcdef' })
  git(laptop, 'replace', git(laptop, 'rev-parse', `${hidden}:key.txt`), write(laptop, 'blob', 'nothing\n'))
  await leavesNothing(desk, () => desk.get(hidden), refused('change_holds_key', /^The file key\.txt holds a key/))
})

test('the name of an empty folder is looked at too', async t => {
  const desk = await desks(t, { secrets: [STORED] })
  const { laptop, first } = desk
  const inner = write(laptop, 'tree', '')
  const outer = write(laptop, 'tree', Buffer.concat([Buffer.from(`40000 ${STORED}\0`), Buffer.from(inner, 'hex')]))
  const head = git(laptop, 'commit-tree', outer, '-p', first, '-m', 'made')
  git(laptop, 'update-ref', `refs/heads/${BRANCH}`, head)
  await leavesNothing(desk, () => desk.get(head), refused('change_holds_key', /^The name of a file or folder/))
})

test('a nested repository is refused, also when .gitmodules tells Git to pass over it', async t => {
  const desk = await desks(t, { secrets: [STORED] })
  const { laptop, first } = desk
  writeFileSync(join(laptop, '.gitmodules'), `[submodule "s"]\n\tpath = ${STORED}\n\turl = ./s\n\tignore = all\n`)
  const top = write(laptop, 'tree', Buffer.concat([Buffer.from(`160000 ${STORED}\0`), Buffer.from(first, 'hex')]))
  const head = git(laptop, 'commit-tree', top, '-p', first, '-m', 'made')
  git(laptop, 'update-ref', `refs/heads/${BRANCH}`, head)
  await assert.rejects(packCommit(laptop, head, { secrets: [STORED] }), refused('patch_refused', /holds another Git repository/))
  await leavesNothing(desk, () => desk.get(head), refused('patch_refused', /holds another Git repository/))
})

test('a parent counts only where Git reads it', async t => {
  const { laptop, first } = await desks(t)
  const tree = git(laptop, 'rev-parse', `${first}^{tree}`)
  const [author, committer] = ['author', 'committer'].map(who => `${who} Lan <lan@kestrel.example> 1 +0000`)
  const lines = (...head) => write(laptop, 'commit', `${head.join('\n')}\n\nmade\n`)
  const late = lines(`tree ${tree}`, author, committer, `parent ${first}`)
  assert.equal(git(laptop, 'rev-list', '--parents', '-1', late), late)
  assert.throws(() => baseIn(rawOf(laptop, late), late), refused('commit_missing'))
  const good = lines(`tree ${tree}`, `parent ${first}`, author, committer)
  assert.equal(baseIn(rawOf(laptop, good), good), first)
})

test('a full disk is known by the words of each system', () => {
  for (const words of ['fatal: write error: No space left on device', 'fatal: sha1 file error: Disk quota exceeded', 'fatal: sha1 file error: Disc quota exceeded', 'There is not enough space on the disk.', 'fatal: sha1 file \'pack\' write error. Out of diskspace']) assert.equal(failureFrom(new Error(words)).reason, 'disk_full', words)
  for (const code of ['ENOSPC', 'EDQUOT']) assert.equal(failureFrom(Object.assign(new Error('write'), { code })).reason, 'disk_full', code)
  assert.match(failureFrom(new Error('fatal: bad object')).message, /arrived damaged/)
  assert.match(failureFrom(Object.assign(new Error('no'), { code: 'EACCES', syscall: 'open' })).message, /couldn’t be kept on this computer/)
  for (const code of ['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'EHOSTUNREACH']) assert.equal(failureFrom(Object.assign(new Error('gone'), { code, syscall: 'read' })).reason, 'proxy_cut', code)
})

test('a repository that Git opens for the person works on both sides, and one that it refuses doesn’t', POSIX, async t => {
  const desk = await desks(t)
  const head = build(desk.laptop, { 'a.txt': 'a\n' })
  const { HOME, XDG_CONFIG_HOME } = process.env
  const home = join(desk.dir, 'person')
  mkdirSync(home)
  const back = gitInstead(t, desk.dir, real => `export GIT_TEST_ASSUME_DIFFERENT_OWNER=1 GIT_CONFIG_NOSYSTEM=1\nexec '${real}' "$@"`)
  t.after(() => { process.env.HOME = HOME; if (XDG_CONFIG_HOME !== undefined) process.env.XDG_CONFIG_HOME = XDG_CONFIG_HOME })
  const allow = (...folders) => writeFileSync(join(home, '.gitconfig'), folders.map(folder => `[safe]\n\tdirectory = ${folder}\n`).join(''))
  for (const [index, [folders, reason]] of [[[], 'repo_missing'], [[desk.laptop], 'proxy_cut'], [[desk.desktop], 'repo_missing']].entries()) {
    const tip = desk.first
    process.env.HOME = home
    delete process.env.XDG_CONFIG_HOME
    allow(...folders)
    await assert.rejects(desk.get(head, { grant: grantOf(String(index)), tip }), refused(reason))
    assert.deepEqual(readdirSync(desk.temp), [])
  }
  allow(desk.laptop, desk.desktop)
  await desk.get(head, { tip: desk.first })
  back()
  assert.equal(git(desk.desktop, 'show', `${head}:a.txt`), 'a')
})

test('turning the proxy off ends a transfer, and only two run at once', async t => {
  const desk = await desks(t)
  const head = build(desk.laptop, { 'big.bin': randomBytes(12_000_000) })
  const { host } = desk
  const held = [await hold(t, desk, head, '1'), await hold(t, desk, head, '2')]
  assert.equal(host.working(), 2)
  assert.deepEqual(host.doing(), ['2 sending the code of a build to another computer'])
  await leavesNothing(desk, () => desk.get(head), refused('proxy_busy'))
  assert.deepEqual(desk.permits.asked, ['redeem', 'redeem', 'open'])
  const gone = held.map(socket => new Promise(ok => { socket.once('close', ok); socket.resume() }))
  proxySwitch(desk.home).turn(false)
  await host.check()
  await Promise.all(gone)
  assert.equal(host.working(), 0)
})

test('a shallow clone gives and gets code, also when it lacks the commit the build starts from', async t => {
  for (const [name, options] of Object.entries({
    'the sender': { holder: ({ bare }, folder) => cloned(`file://${bare}`, folder, '--depth=1') },
    'the receiver': { receiver: ({ bare }, folder) => cloned(`file://${bare}`, folder, '--depth=1') },
    'both': { holder: ({ bare }, folder) => cloned(`file://${bare}`, folder, '--depth=1'), receiver: ({ bare }, folder) => cloned(`file://${bare}`, folder, '--depth=1') },
  })) {
    const desk = await desks(t, options)
    const head = build(desk.laptop, { 'src/sum.js': 'export const sum = (a, b) => a + b\n' })
    await desk.get(head)
    assert.equal(git(desk.desktop, 'show', `${head}:src/sum.js`), 'export const sum = (a, b) => a + b', name)
  }
  const older = 'a file that was deleted long ago\n'
  const desk = await desks(t, {
    receiver({ bare, folder }, to) {
      commit(folder, { 'old.txt': older })
      git(folder, 'rm', '-q', 'old.txt')
      git(folder, 'commit', '-qm', 'Remove it')
      git(folder, 'repack', '-adbq')
      const head = build(folder, { 'old.txt': older, 'new.txt': 'new\n' })
      commit(folder, { 'later.txt': 'later\n' })
      git(folder, 'push', '-q', 'origin', 'main')
      const desktop = cloned(`file://${bare}`, to, '--depth=1')
      assert.equal(kept(desktop, `${head}^`), false)
      return desktop
    },
  })
  const head = git(desk.laptop, 'rev-parse', BRANCH)
  await desk.get(head)
  assert.equal(git(desk.desktop, 'show', `${head}:old.txt`), older.trim())
  assert.equal(git(desk.desktop, 'diff', '--name-only', `${head}^`, head), 'new.txt\nold.txt')
  assert.equal(git(desk.desktop, 'rev-parse', '--is-shallow-repository'), 'true')
})

test('a build that doesn’t start from the default branch here is not taken', async t => {
  const desk = await desks(t)
  const { laptop, desktop } = desk
  git(laptop, 'checkout', '-q', '-b', 'side')
  commit(laptop, { 'side.txt': 'side\n' })
  git(laptop, 'checkout', '-q', '-b', BRANCH)
  const head = commit(laptop, { 'a.txt': 'a\n' })
  await leavesNothing(desk, () => desk.get(head), refused('base_missing', /isn’t on the default branch/))
  git(desktop, 'fetch', '-q', laptop, 'side')
  await leavesNothing(desk, () => desk.get(head), refused('base_missing', /isn’t on the default branch/))
})

test('a repository with long hashes works too, and a hash of the wrong length is refused', async t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-code-long-')))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  const [laptop, desktop] = ['laptop', 'desktop'].map(name => join(dir, name))
  git(dir, 'init', '-q', '-b', 'main', '--object-format=sha256', laptop)
  for (const [key, value] of [['user.name', 'Lan'], ['user.email', 'lan@kestrel.example']]) git(laptop, 'config', key, value)
  const first = commit(laptop, { 'a.txt': 'a\n' })
  cloned(laptop, desktop)
  const head = build(laptop, { 'a.txt': 'b\n' })
  const { base, chunks } = await packCommit(laptop, head)
  assert.deepEqual([base, head.length], [first, 64])
  const received = await receiveCommit({ path: desktop }, head, base, { temp: dir, tip: first })
  for await (const chunk of chunks) await received.write(chunk)
  await received.finish()
  await received.drop()
  assert.equal(git(desktop, 'show', `${head}:a.txt`), 'b')
  await assert.rejects(receiveCommit({ path: desktop }, 'a'.repeat(40), base, { temp: dir, tip: first }), refused('proxy_cut'))
  assert.deepEqual(readdirSync(dir).sort(), ['desktop', 'laptop'])
})

const failing = (at, words) => real => `case " $* " in *'${at}'*) echo '${words}' >&2; exit 128;; esac\nexec '${real}' "$@"`

function gitInstead(t, dir, script) {
  const bin = join(dir, 'bin')
  mkdirSync(bin, { recursive: true })
  const path = process.env.PATH
  const real = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  writeFileSync(join(bin, 'git'), `#!/bin/sh\n${script(real)}\n`)
  chmodSync(join(bin, 'git'), 0o755)
  process.env.PATH = `${bin}${delimiter}${path}`
  const back = () => { process.env.PATH = path }
  t.after(back)
  return back
}

test('a full disk has its own reason and leaves nothing, wherever Git meets it', POSIX, async t => {
  const desk = await desks(t)
  const head = build(desk.laptop, { 'a.txt': 'a\n' })
  const before = stateOf(desk.desktop)
  for (const [at, letter] of [[' init ', 'b'], [' index-pack ', 'c'], ['/keep/pack ', 'd']]) {
    const back = gitInstead(t, desk.dir, failing(at, 'fatal: write error: No space left on device'))
    await assert.rejects(desk.get(head, { grant: grantOf(letter), tip: desk.first }), refused('disk_full', /disk of this computer is full/), at)
    back()
    assert.deepEqual(stateOf(desk.desktop), before)
    assert.deepEqual(readdirSync(desk.temp), [])
  }
  await desk.get(head)
})

const withoutStart = {
  receiver({ bare, folder, first }, to) {
    commit(folder, { 'later.txt': 'later\n' })
    git(folder, 'push', '-q', 'origin', 'main')
    for (const n of [1, 2]) {
      git(folder, 'checkout', '-q', '-b', `legan/wo-${n}-attempt-1-shallow`, first)
      commit(folder, { [`new-${n}.txt`]: `${n}\n` })
    }
    git(folder, 'checkout', '-q', 'main')
    const desktop = cloned(`file://${bare}`, to, '--depth=1')
    assert.equal(kept(desktop, first), false)
    return desktop
  },
}
const shallowBuild = (desk, n) => git(desk.laptop, 'rev-parse', `legan/wo-${n}-attempt-1-shallow`)

test('two builds reach a shallow clone at once, also when it lacks the commit they start from', async t => {
  const desk = await desks(t, withoutStart)
  const lines = () => readFileSync(join(desk.desktop, '.git/shallow'), 'utf8').trim().split('\n')
  const before = lines()
  await Promise.all([1, 2].map(n => desk.get(shallowBuild(desk, n), { grant: grantOf(String(n)) })))
  for (const n of [1, 2]) assert.equal(git(desk.desktop, 'show', `${shallowBuild(desk, n)}:new-${n}.txt`), String(n))
  assert.deepEqual(lines().sort(), [...before, desk.first].sort())
  assert.equal(git(desk.desktop, 'log', '--format=%H', shallowBuild(desk, 1)), `${shallowBuild(desk, 1)}\n${desk.first}`)
  git(desk.desktop, 'fsck', '--strict', shallowBuild(desk, 1), shallowBuild(desk, 2))
})

function whole(folder, head) {
  git(folder, 'update-ref', 'refs/heads/legan/arrived', head)
  for (const args of [['log', '--oneline', head], ['rev-list', '--objects', '--all'], ['fsck', '--full', '--strict'], ['fetch', '-q', 'origin'], ['gc', '-q', '--prune=now'], ['fsck', '--full'], ['archive', '--output=../whole.tar', head], ['fetch', '-q', '--deepen=1', 'origin']]) git(folder, ...args)
}
const partly = {
  receiver(source, to) {
    const desktop = withoutStart.receiver(source, to)
    const { folder, first } = source
    const ids = [first, ...['', 'src', 'README.md'].map(path => git(folder, 'rev-parse', `${first}:${path}`))]
    const gone = git(folder, 'rev-parse', `${first}:src/sum.js`)
    execFileSync('git', ['unpack-objects', '-q'], { cwd: desktop, input: execFileSync('git', ['pack-objects', '--stdout', '-q'], { cwd: folder, input: `${ids.join('\n')}\n`, stdio: ['pipe', 'pipe', 'ignore'] }) })
    writeFileSync(join(desktop, '.git/shallow'), `${first}\n`, { flag: 'a' })
    assert.equal(kept(desktop, gone), false)
    return desktop
  },
}
const changedLater = ({ folder, first }) => {
  git(folder, 'checkout', '-q', 'main')
  assert.equal(git(folder, 'rev-parse', 'HEAD'), first)
  commit(folder, { 'src/sum.js': 'later\n' })
}

test('a start that is only partly in a shallow clone is fetched again, and the repository is whole afterwards', async t => {
  const cases = {
    'a file is missing': (source, to) => { changedLater(source); return partly.receiver(source, to) },
    'its line is missing': (source, to) => {
      const { folder } = source
      commit(folder, { 'second.txt': 'second\n' })
      git(folder, 'push', '-q', 'origin', 'main')
      const start = git(folder, 'rev-parse', 'HEAD')
      const desktop = withoutStart.receiver({ ...source, first: start }, to)
      const file = join(desktop, '.git/shallow')
      const lines = readFileSync(file)
      git(desktop, 'fetch', '-q', '--depth=1', 'origin', start)
      writeFileSync(file, lines)
      return desktop
    },
  }
  for (const [name, receiver] of Object.entries(cases)) {
    const desk = await desks(t, { receiver })
    const head = shallowBuild(desk, 2)
    await desk.get(head)
    assert.doesNotThrow(() => whole(desk.desktop, head), name)
  }
})

test('a start that loses a file while the code arrives is refused, and nothing is kept', async t => {
  const desk = await desks(t, { receiver: (source, to) => {
    changedLater(source)
    const desktop = withoutStart.receiver(source, to)
    const list = git(source.folder, 'rev-list', '--objects', '--no-object-names', source.first)
    execFileSync('git', ['unpack-objects', '-q'], { cwd: desktop, input: execFileSync('git', ['pack-objects', '--stdout', '-q'], { cwd: source.folder, input: `${list}\n`, stdio: ['pipe', 'pipe', 'ignore'] }) })
    writeFileSync(join(desktop, '.git/shallow'), `${source.first}\n`, { flag: 'a' })
    return desktop
  } })
  const { laptop, desktop, first } = desk
  const head = shallowBuild(desk, 1)
  const id = git(laptop, 'rev-parse', `${first}:src/sum.js`)
  const get = await stranger(t, desk, async wire => {
    await wire.put('settings', rawOf(laptop, head))
    await eventually(() => readdirSync(desk.temp, { recursive: true }).some(name => /tmp_pack/.test(name)), 'Git to wait for the code')
    rmSync(join(desktop, '.git/objects', id.slice(0, 2), id.slice(2)), { force: true })
    await wire.putAll('pack', [packOf(laptop, `${head}\n^${first}\n`)])
    await wire.put('sent')
  })
  const before = files(desktop)
  await assert.rejects(get(head), refused('base_missing', /only partly on this computer/))
  assert.deepEqual(files(desktop).filter(name => !before.includes(name)), [])
  assert.deepEqual(readdirSync(desk.temp), [])
})

test('a runner that is killed between the files and the line leaves a repository that works, and the code arrives later', async t => {
  const { open, rename } = fsp
  const back = () => { Object.assign(fsp, { open, rename }); syncBuiltinESMExports() }
  t.after(back)
  const second = (source, to) => {
    commit(source.folder, { 'second.txt': 'second\n' })
    git(source.folder, 'push', '-q', 'origin', 'main')
    return withoutStart.receiver({ ...source, first: git(source.folder, 'rev-parse', 'HEAD') }, to)
  }
  for (const [name, moves] of Object.entries({ 'after the first file': 1, 'before the line': Infinity })) {
    const desk = await desks(t, { receiver: second })
    const { laptop, desktop, dir } = desk
    const head = shallowBuild(desk, 1)
    const { raw, chunks } = await packCommit(laptop, head)
    const place = join(dir, 'killed')
    mkdirSync(place)
    const received = await receiveCommit(desk.repo, head, baseIn(raw, head), { temp: place, tip: git(desktop, 'rev-parse', 'HEAD') })
    for await (const chunk of chunks) await received.write(chunk)
    const killed = Promise.withResolvers()
    const never = () => { killed.resolve(); return new Promise(() => {}) }
    let left = moves
    fsp.rename = (...args) => left-- > 0 ? rename(...args) : never()
    fsp.open = (file, ...args) => String(file).endsWith('shallow.lock') ? never() : open(file, ...args)
    syncBuiltinESMExports()
    void received.finish().catch(killed.reject)
    await killed.promise
    back()
    assert.equal(existsSync(join(desktop, '.git/shallow.lock')), false, name)
    const copy = join(dir, 'copy')
    cpSync(desktop, copy, { recursive: true })
    assert.doesNotThrow(() => { for (const args of [['fsck'], ['gc', '-q'], ['fetch', '-q', 'origin'], ['fetch', '-q', '--deepen=1', 'origin'], ['log', '--all']]) git(copy, ...args) }, name)
    await desk.get(shallowBuild(desk, 2))
    assert.doesNotThrow(() => whole(desktop, shallowBuild(desk, 2)), name)
    await desk.get(head, { grant: grantOf('b') })
    assert.doesNotThrow(() => whole(desktop, head), name)
  }
})

test('a shallow clone stays as it was when the code is refused or the start can’t be fetched', async t => {
  const desk = await desks(t, withoutStart)
  const head = shallowBuild(desk, 1)
  const bad = await stranger(t, desk, sends(rawOf(desk.laptop, head), Buffer.from('PACK but not really')))
  await leavesNothing(desk, () => bad(head), refused('proxy_cut'))
  const { remote } = desk.repo
  desk.repo.remote = `file://${desk.dir}/nowhere.git`
  await leavesNothing(desk, () => desk.get(head, { grant: grantOf('b') }), refused('base_missing', /Git couldn’t get it: fatal/))
  desk.repo.remote = remote
  if (POSIX.skip) return
  const before = stateOf(desk.desktop)
  const tip = git(desk.desktop, 'rev-parse', 'HEAD')
  const back = gitInstead(t, desk.dir, failing(' fetch ', 'fatal: write error: No space left on device'))
  await assert.rejects(desk.get(head, { grant: grantOf('c'), tip }), refused('disk_full'))
  back()
  assert.deepEqual(stateOf(desk.desktop), before)
  await desk.get(head, { grant: grantOf('d') })
})

const TINY = { skip: !(process.env.CI && process.platform === 'linux') && 'It mounts a tiny disk, so only a Linux runner of CI does it' }
const mount = (folder, size) => {
  execFileSync('sudo', ['-n', 'mount', '-t', 'tmpfs', '-o', `size=${size},mode=0700,uid=${process.getuid()},gid=${process.getgid()}`, 'tmpfs', folder])
  return () => execFileSync('sudo', ['-n', 'umount', folder])
}

test('a disk that is really full leaves nothing behind', TINY, async t => {
  const desk = await desks(t)
  const head = build(desk.laptop, { 'big.bin': randomBytes(6_000_000) })
  const unmount = mount(desk.temp, '2m')
  try {
    await leavesNothing(desk, () => desk.get(head), refused('disk_full'))
  } finally {
    unmount()
  }
})

test('a repository whose own disk is really full stays exactly as it was', TINY, async t => {
  let unmount = null
  const onTiny = make => (source, to) => {
    mkdirSync(to)
    unmount = mount(to, '3m')
    return make(source, to)
  }
  try {
    const desk = await desks(t, { receiver: onTiny(({ bare }, to) => cloned(bare, to)) })
    for (const [index, many] of [1, 60, 150].entries()) {
      const files = Object.fromEntries(Array.from({ length: many }, (_, n) => [`n/${n}.bin`, randomBytes(6_000_000 / many)]))
      const head = build(desk.laptop, files, { branch: `legan/wo-${index + 1}-attempt-1-abcdef` })
      await leavesNothing(desk, () => desk.get(head, { grant: grantOf(String(index)) }), refused('disk_full'))
    }
    await desk.get(build(desk.laptop, { 'a.txt': 'a\n' }, { branch: 'legan/wo-9-attempt-1-abcdef' }))
  } finally {
    unmount?.()
    unmount = null
  }
  try {
    const desk = await desks(t, { receiver: onTiny(withoutStart.receiver) })
    assert.throws(() => writeFileSync(join(desk.desktop, '.git/filler'), Buffer.alloc(8_000_000)), { code: 'ENOSPC' })
    await leavesNothing(desk, () => desk.get(shallowBuild(desk, 1)), refused('disk_full'))
    rmSync(join(desk.desktop, '.git/filler'))
    await desk.get(shallowBuild(desk, 2), { grant: grantOf('b') })
  } finally {
    unmount?.()
  }
})

test('code that keeps coming is not ended for being slow, and what has arrived is counted', async t => {
  const desk = await desks(t)
  const { laptop, desktop, first } = desk
  const head = build(laptop, { 'big.bin': randomBytes(900_000) })
  const pack = packOf(laptop, `${head}\n^${first}\n`)
  const part = Math.ceil(pack.length / 6)
  const slow = await stranger(t, desk, async wire => {
    await wire.put('settings', rawOf(laptop, head))
    for (let at = 0; at < pack.length; at += part) {
      await sleep(250)
      await wire.putAll('pack', [pack.subarray(at, at + part)])
    }
    await wire.put('sent')
  })
  const counts = []
  await slow(head, { stillMs: 1000, onBytes: bytes => counts.push(bytes) })
  assert.ok(kept(desktop, head))
  assert.equal(counts.at(-1), pack.length)
  assert.deepEqual(counts, counts.toSorted((a, b) => a - b))
})

test('the last step runs inside what the caller holds, and nothing is kept when the caller refuses it', async t => {
  const desk = await desks(t)
  const head = build(desk.laptop, { 'a.txt': 'a\n' })
  const seen = []
  await leavesNothing(desk, () => desk.get(head, { keep: async () => { throw new Error('stopped by the person') } }), refused('proxy_cut'))
  await desk.get(head, { grant: grantOf('b'), stillMs: 300, keep: async finish => {
    await sleep(900)
    seen.push(kept(desk.desktop, head))
    await finish()
    seen.push(kept(desk.desktop, head))
  } })
  assert.deepEqual(seen, [false, true])
})

test('a lock that a stopped Git left behind is named, and stays where it is', async t => {
  const desk = await desks(t, { receiver: ({ bare }, folder) => {
    const work = cloned(bare, join(folder, '../writer'))
    commit(work, { 'later.txt': 'x\n' }, 'Later')
    git(work, 'push', '-q', 'origin', 'main')
    return cloned(`file://${bare}`, folder, '--depth', '1')
  } })
  const head = build(desk.laptop, { 'a.txt': 'a\n' })
  const lock = join(desk.desktop, '.git/shallow.lock')
  writeFileSync(lock, '')
  await leavesNothing(desk, () => desk.get(head), refused('shallow_locked', /\.git\/shallow\.lock/))
  assert.ok(existsSync(lock))
})
