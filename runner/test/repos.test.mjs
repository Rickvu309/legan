import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { legan } from '../home.mjs'
import { redact, redactAll } from '../redact.mjs'
import { repo, reportRepos, repositoryKey } from '../repos.mjs'
import { commit, put, repository, run } from './git-fixture.mjs'
import { setup } from './harness.mjs'

const UNIX = { skip: process.platform === 'win32' && 'Windows keeps document work only' }

function place(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-repos-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(join(dir, 'home'))
  const legRepo = async (...args) => {
    const lines = []
    const code = await repo(home, args, line => lines.push(line))
    return { code, text: lines.join('\n') }
  }
  return { dir, home, repo: legRepo }
}

test('a repository is known by its remote, however the address is written', () => {
  for (const url of ['git@github.com:Acme/App.git', 'https://github.com/acme/app', 'https://user:pass@github.com/acme/app.git/', 'ssh://git@github.com:22/acme/app.git', 'ssh://git@ssh.github.com:443/acme/app.git']) assert.equal(repositoryKey(url), 'github.com/acme/app', url)
  assert.equal(repositoryKey('git@gitlab.example.com:Group/sub/App.git'), 'gitlab.example.com/Group/sub/App')
  for (const url of ['', null, '/srv/app.git', '../app', 'file:///srv/app.git', 'C:\\code\\app', 'https://github.com/', 'https://github.com/a/../b', 'ext::sh -c "touch x"', '-oProxyCommand=x']) assert.equal(repositoryKey(url), null, String(url))
})

test('adding a repository keeps its remote, default branch and checks in a file only this user can read', UNIX, async t => {
  const { dir, home, repo } = place(t)
  const { folder, key } = repository(dir)
  const { code, text } = await repo('add', join(folder, 'src'), '--check', 'npm test', '--check', 'npm run lint', '--check', 'npm test')
  assert.equal(code, 0, text)
  const [saved] = home.readRepos()
  assert.deepEqual(saved, { key, path: run(folder, 'rev-parse', '--show-toplevel'), remote: 'origin', defaultBranch: 'main', host: 'other', name: 'app', checks: [{ name: 'npm test', command: 'npm test' }, { name: 'npm run lint', command: 'npm run lint' }] })
  assert.equal(statSync(home.repos).mode & 0o777, 0o600)
  const list = await repo('list')
  assert.match(list.text, /git\.example\.com\/acme\/app in .*\n {2}npm test\n {2}npm run lint/)

  await repo('add', folder, '--name', 'Shop')
  assert.deepEqual(home.readRepos().map(({ name, checks }) => ({ name, checks })), [{ name: 'Shop', checks: [] }], 'adding it again replaces its checks')
  assert.equal((await repo('remove', 'Shop')).code, 0)
  assert.deepEqual(home.readRepos(), [])
  assert.equal((await repo('remove', 'Shop')).code, 1)
})

test('a repository Legan cannot build is refused when it is added, and says why', UNIX, async t => {
  const { dir, home, repo } = place(t)
  const plain = join(dir, 'plain')
  mkdirSync(plain)
  const { folder } = repository(dir)
  const cases = [
    [join(dir, 'missing'), /There is no folder/],
    [plain, /not a Git repository/],
    [repository(dir, 'modules', { '.gitmodules': '[submodule "x"]\n' }).folder, /submodules/],
    [repository(dir, 'large', { 'assets/.gitattributes': '*.psd filter=lfs diff=lfs\n' }).folder, /Git LFS/],
  ]
  const alone = repository(dir, 'alone').folder
  run(alone, 'remote', 'remove', 'origin')
  cases.push([alone, /no remote/])
  const local = repository(dir, 'local').folder
  run(local, 'remote', 'set-url', 'origin', '/srv/app.git')
  cases.push([local, /not an address on a Git server/])
  const away = repository(dir, 'away')
  rmSync(away.bare, { recursive: true })
  cases.push([away.folder, /Couldn't reach the remote origin/])
  for (const [path, reason] of cases) {
    const { code, text } = await repo('add', path)
    assert.equal(code, 1, path)
    assert.match(text, reason)
  }
  assert.equal((await repo('add', folder, '--check', 'a\nb')).code, 1)
  assert.equal((await repo('add', folder, '--chek', 'a')).code, 64)
  assert.deepEqual(home.readRepos(), [])
})

test('a repository that is gone or became another one is still reported, with its problem', UNIX, async t => {
  const { dir, home, repo } = place(t)
  const { folder } = repository(dir)
  await repo('add', folder, '--check', 'curl -H "Authorization: Bearer abcdefghijklmnopqrstuvwx"')
  const [good] = await reportRepos(home)
  assert.deepEqual(Object.keys(good), ['key', 'name', 'defaultBranch', 'host', 'checks'], 'the folder and remote name stay on the computer')
  assert.ok(!JSON.stringify(good).includes('abcdefgh'))
  run(folder, 'remote', 'set-url', 'origin', 'https://git.example.com/acme/other.git')
  assert.match((await reportRepos(home))[0].problem, /another repository/)
  renameSync(folder, `${folder}-moved`)
  assert.match((await reportRepos(home))[0].problem, /gone/)
})

test('a hook or monitor in the repository never runs while Legan reads it', UNIX, async t => {
  const { dir, repo } = place(t)
  const { folder } = repository(dir)
  const mark = join(dir, 'ran')
  put(folder, { 'hook.sh': `#!/bin/sh\ntouch ${mark}\n` })
  run(folder, 'update-index', '--add', '--chmod=+x', 'hook.sh')
  commit(folder, {}, 'Hook')
  run(folder, 'config', 'core.fsmonitor', `touch ${mark}; false`)
  assert.equal((await repo('add', folder)).code, 0)
  assert.throws(() => statSync(mark))
})

test('the poll names the repositories, and a change on the computer reaches Legan while a poll waits', UNIX, async t => {
  const ctx = await setup(t, { backend: { holdMs: 25000 }, wakeCheckMs: 50 })
  ctx.start()
  const machine = () => ctx.backend.machines.get(ctx.config.machineId)
  await ctx.backend.until(() => machine().repos)
  assert.deepEqual(machine().repos, [])
  const { folder, key } = repository(ctx.dir)
  assert.equal(await repo(ctx.home, ['add', folder, '--check', 'npm test'], () => {}), 0)
  await ctx.backend.until(() => machine().repos.length, 10000, 'the new repository')
  assert.deepEqual(machine().repos, [{ key, name: 'app', defaultBranch: 'main', host: 'other', checks: [{ name: 'npm test', command: 'npm test' }] }])
  assert.match(readFileSync(ctx.home.repos, 'utf8'), /npm test/)
})

test('token shapes and named secrets are taken out of text, and ordinary text stays', () => {
  const secrets = ['sk-ant-api03-abcdefghijklmnop1234', `ghp_${'a1'.repeat(18)}`, `github_pat_${'A1'.repeat(20)}`, 'AKIAABCDEFGHIJKLMNOP', 'xoxb-1234567890-abcdef', `npm_${'x'.repeat(36)}`, 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcdefghijk123']
  for (const secret of secrets) assert.equal(redact(`before ${secret} after`), 'before [redacted] after')
  assert.equal(redact('git clone https://me:hunter2@github.com/a/b'), 'git clone https://[redacted]@github.com/a/b')
  assert.ok(!redact('-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----').includes('abc'))
  assert.deepEqual(redactAll({ a: ['mine', 1, null] }, ['mine']), { a: ['[redacted]', 1, null] })
  const plain = 'const task-skeleton = sk-small; commit 45603dbb41a6691af1ad8ca9afbcafdf684ff48a at https://host:80/x'
  assert.equal(redact(plain), plain)
})
