import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import test from 'node:test'
import { Refused } from '../api.mjs'
import { getCommit } from '../code-get.mjs'
import { packCommit, receiveCommit } from '../code.mjs'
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
const kept = (folder, hash) => {
  try {
    git(folder, 'cat-file', '-e', hash)
    return true
  } catch {
    return false
  }
}
const stateOf = folder => ({
  refs: git(folder, 'for-each-ref'), head: git(folder, 'rev-parse', 'HEAD'), status: git(folder, 'status', '--porcelain'), objects: objects(folder),
  config: readFileSync(join(folder, '.git/config'), 'utf8'), git: readdirSync(join(folder, '.git')).sort(), packs: readdirSync(join(folder, '.git/objects/pack')).filter(name => name.startsWith('tmp_')),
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

async function desks(t, { files, secrets = [], host: hostOptions = {}, holder, receiver } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-code-test-')))
  const temp = join(dir, 'temp')
  mkdirSync(temp)
  const source = repository(dir, 'app', files)
  const laptop = holder ? holder(source, join(dir, 'laptop')) : source.folder
  const desktop = receiver ? receiver(source, join(dir, 'desktop')) : cloned(source.bare, join(dir, 'desktop'))
  const home = { ...legan(join(dir, 'home')), readRepos: () => [{ key: source.key, path: laptop }], secrets: () => secrets }
  proxySwitch(home).turn(true)
  const legan1 = permits()
  const lines = []
  let host = null
  const api = legan1.api(() => host.reported().address)
  host = createProxyHost({ home, api: { ...api, grants: {} }, signedIn: async () => [], commands: {}, log: line => lines.push(line), address: async () => '127.0.0.1', allowed: () => true, port: 0, times: quick, ...hostOptions })
  t.after(async () => {
    await host.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  await host.start()
  const repo = { key: source.key, path: desktop, remote: 'origin', defaultBranch: 'main' }
  const get = (hash, { grant = grantOf('a'), give = true, ...options } = {}) => {
    if (give) legan1.give(grant, { repository: source.key, commit: hash })
    return getCommit({ api, code: { grant }, repo, commit: hash, tip: git(desktop, 'rev-parse', 'refs/remotes/origin/main'), temp, address: async () => '127.0.0.1', allowed: () => true, times: quick, ...options })
  }
  return { ...source, dir, temp, laptop, desktop, home, host, lines, repo, get, permits: legan1 }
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
  assert.deepEqual({ ...after, objects: null }, { ...before, objects: null })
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
  await leavesNothing(desk, () => desk.get('f'.repeat(40)), refused('commit_missing', /no longer on the computer/))
  await leavesNothing(desk, () => desk.get(own), refused('commit_missing', /no longer on the computer/))
})

test('a commit that holds a saved key stays where it is, and a key the default branch already has stops nothing', async t => {
  const desk = await desks(t, { secrets: [STORED], files: { 'old.txt': `${STORED}\n`, 'a.txt': 'a\n' } })
  const attempts = [
    [{ 'src/key.txt': `one\n${STORED}\n` }, 'Add it', /^The file src\/key\.txt holds a key/],
    [{ 'image.bin': Buffer.concat([Buffer.from([0, 1, 255]), Buffer.from(STORED), Buffer.alloc(200_000)]) }, 'Add it', /^The file image\.bin holds a key/],
    [{ [`${STORED}.txt`]: 'b' }, 'Add it', /^The name of a file holds a key/],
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

test('turning the proxy off ends a transfer, and only two run at once', async t => {
  const desk = await desks(t)
  const head = build(desk.laptop, { 'big.bin': randomBytes(12_000_000) })
  const { host } = desk
  const [name, port] = host.reported().address.split(':')
  const hold = async letter => {
    desk.permits.give(grantOf(letter), { repository: desk.key, commit: head, from: '127.0.0.1' })
    const req = request({ host: name, port, path: '/code', headers: { connection: 'Upgrade', upgrade: 'legan-proxy', 'x-legan-proxy': '1', authorization: `Bearer ${grantOf(letter)}` } })
    const socket = await new Promise((ok, no) => req.once('upgrade', (_, socket) => ok(socket)).once('response', no).once('error', no).end())
    socket.on('error', () => {})
    t.after(() => socket.destroy())
    return socket
  }
  const held = [await hold('1'), await hold('2')]
  assert.equal(host.working(), 2)
  await leavesNothing(desk, () => desk.get(head), refused('proxy_busy'))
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
  const received = await receiveCommit({ path: desktop }, head, base, { temp: dir })
  for await (const chunk of chunks) await received.write(chunk)
  await received.finish()
  await received.drop()
  assert.equal(git(desktop, 'show', `${head}:a.txt`), 'b')
  await assert.rejects(receiveCommit({ path: desktop }, 'a'.repeat(40), base, { temp: dir }), refused('proxy_cut'))
  assert.deepEqual(readdirSync(dir).sort(), ['desktop', 'laptop'])
})

test('a full disk has its own reason and leaves nothing, wherever Git meets it', POSIX, async t => {
  const desk = await desks(t)
  const head = build(desk.laptop, { 'a.txt': 'a\n' })
  const bin = join(desk.dir, 'bin')
  mkdirSync(bin)
  const real = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  const path = process.env.PATH
  t.after(() => { process.env.PATH = path })
  for (const [at, letter] of [['init', 'b'], ['index-pack', 'c'], ['fetch', 'd']]) {
    writeFileSync(join(bin, 'git'), `#!/bin/sh\nfor word in "$@"; do\n  [ "$word" = ${at} ] && { echo 'fatal: write error: No space left on device' >&2; exit 128; }\ndone\nexec '${real}' "$@"\n`)
    chmodSync(join(bin, 'git'), 0o755)
    const before = stateOf(desk.desktop)
    process.env.PATH = `${bin}${delimiter}${path}`
    await assert.rejects(desk.get(head, { grant: grantOf(letter) }), refused('disk_full', /disk of this computer is full/), at)
    process.env.PATH = path
    assert.deepEqual(stateOf(desk.desktop), before)
    assert.deepEqual(readdirSync(desk.temp), [])
  }
  await desk.get(head)
})

test('a disk that is really full leaves nothing behind', { skip: !(process.env.CI && process.platform === 'linux') && 'It mounts a tiny disk, so only a Linux runner of CI does it' }, async t => {
  const desk = await desks(t)
  const head = build(desk.laptop, { 'big.bin': randomBytes(6_000_000) })
  execFileSync('sudo', ['-n', 'mount', '-t', 'tmpfs', '-o', `size=2m,mode=0700,uid=${process.getuid()},gid=${process.getgid()}`, 'tmpfs', desk.temp])
  try {
    await leavesNothing(desk, () => desk.get(head), refused('disk_full'))
  } finally {
    execFileSync('sudo', ['-n', 'umount', desk.temp])
  }
})
