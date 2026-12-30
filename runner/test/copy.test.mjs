import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import { setImmediate as immediate, setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { COPY_LIMITS, copyNote, copyRepository, filesOf, lookUp, newestCommit } from '../copy.mjs'
import { secretInRepository } from '../reach.mjs'
import { commit, put, repository, run } from './git-fixture.mjs'
import { eventually } from './harness.mjs'
import { REMOVE } from './remove.mjs'

const made = realpathSync(mkdtempSync(join(tmpdir(), 'legan-copy-first-')))
after(() => rmSync(made, REMOVE))
const first = repository(made)
function firstRepository(dir) {
  const [bare, folder] = [join(dir, 'app.git'), join(dir, 'app')]
  cpSync(first.bare, bare, { recursive: true })
  cpSync(first.folder, folder, { recursive: true })
  run(folder, 'config', '--rename-section', `url.${first.bare}`, `url.${bare}`)
  return { ...first, bare, folder }
}

function bench(t, files) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-copy-')))
  t.after(() => rmSync(dir, REMOVE))
  const made = files ? repository(dir, 'app', files) : firstRepository(dir)
  const cwd = join(dir, 'task')
  mkdirSync(cwd)
  const repo = { key: made.key, path: made.folder, remote: 'origin', defaultBranch: 'main' }
  const said = []
  const copy = more => copyRepository(repo, cwd, { log: line => said.push(line), ...more })
  const push = (what, message) => { const at = commit(made.folder, what, message); run(made.folder, 'push', '-q', 'origin', 'main'); return at }
  return { ...made, dir, cwd, repo, said, copy, push, at: name => join(cwd, 'repository', name), read: name => readFileSync(join(cwd, 'repository', name)) }
}

test('a chat gets the files of the newest commit on the remote, and nothing of the person’s own work', async t => {
  const b = bench(t)
  const other = join(b.dir, 'other')
  run(b.dir, 'clone', '-q', b.bare, other)
  for (const [key, value] of [['user.name', 'An'], ['user.email', 'an@kestrel.example'], ['commit.gpgsign', 'false']]) run(other, 'config', key, value)
  const bytes = Buffer.from([0, 255, 10, 13, 10, 0])
  const newest = commit(other, { 'docs/hướng dẫn.md': 'Xin chào\n', 'logo.bin': bytes, 'empty.txt': '' })
  run(other, 'push', '-q', 'origin', 'main')
  put(b.folder, { 'README.md': 'half an edit', 'draft.txt': 'mine' })
  const before = run(b.folder, 'status', '--porcelain')
  assert.deepEqual(await b.copy(), { commit: newest, leftOut: 0 })
  assert.equal(b.read('README.md').toString(), '# App\n')
  assert.equal(b.read('docs/hướng dẫn.md').toString(), 'Xin chào\n')
  assert.deepEqual(b.read('logo.bin'), bytes)
  assert.equal(b.read('empty.txt').length, 0)
  assert.equal(existsSync(b.at('draft.txt')), false)
  assert.equal(existsSync(b.at('.git')), false)
  assert.equal(run(b.folder, 'status', '--porcelain'), before)
  assert.equal(lstatSync(b.at('README.md')).mode & 0o222, 0)
})

test('links and submodules stay out of the copy, wherever they point', async t => {
  const b = bench(t)
  symlinkSync('README.md', join(b.folder, 'near'))
  symlinkSync('/etc', join(b.folder, 'far'))
  run(b.folder, 'update-index', '--add', '--cacheinfo', `160000,${b.first},vendor/lib`)
  run(b.folder, 'add', 'near', 'far')
  run(b.folder, 'commit', '-qm', 'Links')
  run(b.folder, 'push', '-q', 'origin', 'main')
  await b.copy()
  assert.deepEqual(readdirSync(join(b.cwd, 'repository')).toSorted(), ['README.md', 'src'])
})

test('no filter or setting of the repository runs for the copy', async t => {
  const b = bench(t)
  run(b.folder, 'config', 'filter.loud.smudge', `touch ${join(b.dir, 'ran')}`)
  b.push({ '.gitattributes': '*.md filter=loud\n*.txt text eol=crlf\n', 'a.txt': 'one\ntwo\n' })
  await b.copy()
  assert.equal(existsSync(join(b.dir, 'ran')), false)
  assert.equal(b.read('a.txt').toString(), 'one\ntwo\n')
})

test('files that hold keys and passwords stay out, at the top and in a folder, and are counted', async t => {
  const b = bench(t)
  const secret = [
    '.ssh/config', '.aws/credentials', '.azure/a', '.gnupg/a', '.kube/config', '.docker/config.json', '.okta/a', '.claude/settings.json', '.claude.json', '.codex/config.toml', '.netrc', '.npmrc', '.pypirc', '.pgpass',
    '.git-credentials', '.vault-token', '.terraformrc', '.terraform.d/a', '.cargo/credentials.toml', '.gem/credentials', '.local/share/keyrings/a',
    '.env', '.env.local', '.ENV.Production', '.envrc', 'prod.env', '.env-prod', '.env_old', '.env~', '.env.bak', '..env.swp', '#.env#', '.envs/prod/a', '.env.example.local',
    'server.pem', 'server.KEY', 'server.key.bak', 'server.key.2024', 'server copy.key', 'server.key copy', 'a.p8', 'a.p12', 'a.pfx', 'a.jks', 'a.keystore', 'a.ppk', 'a.kdbx', 'a.key.txt', 'example.pem',
    'id_rsa', 'id_ed25519', 'ID_ECDSA', 'id_dsa', 'id_ed25519_sk', 'id_rsa.bak', 'id_rsa_deploy',
    'credentials', 'credentials.json', 'db-credentials.yml', 'service-account.json', 'service_account_prod.json', 'client_secret_1234.json', 'secrets.yml', 'secrets.json', 'secrets.prod.yaml', 'app-secrets.toml', 'secrets.yml.old', 'passwords.txt', 'auth.json', 'auth.json~',
    '.htpasswd', '.dockercfg', '.dockerconfigjson', '_netrc', '.npmrc.bak', '.netrc.old', '.secrets/a',
    'terraform.tfstate', 'terraform.tfstate.backup', 'terraform.tfstate.1700000000.backup', 'prod.tfvars', 'prod.auto.tfvars', 'prod.tfvars.json', 'kubeconfig', 'kubeconfig.yaml', 'prod.kubeconfig', 'kubeconfig-prod', '.config/gh/hosts.yml', '.config/gcloud/a',
    'serviceAccountKey.json', 'shop-firebase-adminsdk-x1y2z-0a1b2c3d4e.json', '.dev.vars', '.dev.vars.production', 'password.txt', 'dbPassword.txt', 'vault-password.txt', '.password', '.secret', '.vault_pass',
    'clientSecret.json', 'awsCredentials.json', 'privateKey.json', 'private-key.txt', 'rootkey.csv', 'an_accessKeys.csv', 'key.properties', 'secring.gpg', '.mylogin.cnf', 'pgpass.conf', '.envrc.local', 'serviceAccountKey.json.bak',
  ]
  const kept = [
    '.env.example', '.env.sample', '.env.template', '.env.dist', '.env.local.example', 'example.env', 'terraform.tfvars.example', 'secrets.example.yml', 'credentials.json.example',
    'Library/a.cs', '.config/a.json', '.cargo/config.toml', 'id_rsa.pub', 'id_ed25519_sk.pub', 'keys.js', 'monkey', 'monkey.txt', 'environment.md', 'env.d.ts',
    'docs/secrets.md', 'docs/credentials.mdx', 'auth.ts', 'auth.config.json', 'secrets.ts', 'secret-store.go', 'credentials.test.ts', 'kubeconfig.go', 'kubeconfig_test.go', 'reset-password.json', 'tokens.json', 'package.json', 'main.tf', 'notes.old', 'keystore/a.md', 'secrets/a.md',
    'keyboard.json', 'keys.json', 'key.json', 'passwordless.md', 'password.ts', 'resetPassword.json', 'token.ts', 'pubring.gpg', 'my.properties', 'firebase.json', 'secretary.json', 'dev.vars.md', '.dev.vars.example', 'serviceAccount.example.json', 'clientSecretExample.json', 'accessKeys.ts',
  ]
  const names = [...secret, ...kept].map(name => name.toLowerCase())
  assert.deepEqual(names.filter((name, at) => names.indexOf(name) !== at), [], 'two names that differ only in case are one file on Windows and on a Mac')
  assert.ok(secretInRepository('privatekey.json'))
  const both = names => [...names, ...names.map(name => `deep/er/${name}`)]
  b.push(Object.fromEntries([...both(secret), ...both(kept)].map(name => [name, 'x\n'])))
  const { leftOut } = await b.copy()
  assert.deepEqual(both(secret).filter(name => existsSync(b.at(name))), [])
  assert.deepEqual(both(kept).filter(name => !existsSync(b.at(name))), [])
  assert.equal(leftOut, secret.length * 2)
})

test('a repository over the limit is not copied, and nothing is left of an older copy', async t => {
  const b = bench(t)
  await b.copy()
  b.push({ 'more.txt': 'x'.repeat(200) })
  await assert.rejects(b.copy({ limits: { ...COPY_LIMITS, bytes: 100, files: 100 } }), { reason: 'too_large' })
  await assert.rejects(b.copy({ limits: { ...COPY_LIMITS, bytes: 10_000, files: 2 } }), { reason: 'too_large' })
  assert.deepEqual(readdirSync(b.cwd), [])
})

test('the copy follows the newest commit, and an unreachable remote leaves the one that is here', async t => {
  const b = bench(t)
  const { commit: first } = await b.copy()
  const second = b.push({ 'README.md': '# Newer\n' })
  assert.notEqual(second, first)
  assert.equal((await b.copy()).commit, second)
  assert.equal(b.read('README.md').toString(), '# Newer\n')
  rmSync(b.bare, { recursive: true })
  assert.equal((await b.copy()).commit, second)
  assert.match(b.said.at(-1), /reads the one that is here/)
  run(b.folder, 'update-ref', '-d', 'refs/remotes/origin/main')
  await assert.rejects(newestCommit(b.repo, { log() {} }), { reason: 'not_ready' })
})

test('a name that points out of the copy or into Git’s own folder is never written', () => {
  const line = path => `100644 blob ${'a'.repeat(40)}       3\t${path}`
  const bad = ['../up', 'a/../../up', '/etc/x', 'a//b', './a', '.git/config', 'a/.GIT/hooks/x', 'a\\b', 'line\nbreak', '']
  assert.deepEqual(filesOf([...bad, 'a/b.txt', '.gitignore'].map(line).join('\0')).files.map(file => file.path), ['a/b.txt', '.gitignore'])
})

test('a file name Legan can’t judge is left out of the copy and counted', () => {
  const line = path => `100644 blob ${'a'.repeat(40)}       3\t${path}`
  const name = (length, end) => 'a'.repeat(length - end.length) + end
  const folder = 'f'.repeat(300)
  const kept = [name(255, ''), name(255, '.txt'), name(255, '.key.pub'), `docs/${name(255, '.txt')}`, `${folder}/a.txt`]
  const leftOut = [name(255, '.key'), name(255, '.key.bak'), ...['', '.txt', '.key', '.key.pub', '.env.example'].map(end => name(256, end)), `docs/${name(256, '.txt')}`, `${folder}/.env`, `.ssh/${folder}/a.txt`]
  const seen = filesOf([...kept, ...leftOut].map(line).join('\0'))
  assert.deepEqual(seen.files.map(file => file.path), kept)
  assert.equal(seen.leftOut, leftOut.length)
})

test('a repository with too many files is refused before a file is judged', () => {
  const line = path => `100644 blob ${'a'.repeat(40)}       3\t${path}`
  const listed = ['a.txt', '.env', 'b.txt'].map(line).join('\0')
  assert.deepEqual(filesOf(listed, 2), { tooMany: true })
  assert.equal(filesOf(listed, 3).files.length, 2)
})

test('a file is judged by its own name', () => {
  for (const folder of ['', 'docs/', 'tài liệu/', 'проект/', 'İstanbul/', 'İzmir/İİ/']) {
    for (const name of ['.env.production', 'secrets.yml', 'id_rsa', 'server.key', '.ssh/x']) assert.equal(secretInRepository(folder + name), true, folder + name)
    for (const name of ['readme.md', 'id_rsa.pub']) assert.equal(secretInRepository(folder + name), false, folder + name)
  }
})

test('the remote is asked once in five minutes, also when it doesn’t answer', async t => {
  t.mock.method(performance, 'now', () => now)
  let now = 1_000_000
  const b = bench(t)
  const fetched = new Map()
  const { commit: first } = await b.copy({ fetched })
  const other = join(b.dir, 'other')
  run(b.dir, 'clone', '-q', b.bare, other)
  for (const [key, value] of [['user.name', 'An'], ['user.email', 'an@kestrel.example'], ['commit.gpgsign', 'false']]) run(other, 'config', key, value)
  const second = commit(other, { 'README.md': '# Newer\n' })
  run(other, 'push', '-q', 'origin', 'main')
  now += 4 * 60_000
  assert.equal((await b.copy({ fetched })).commit, first)
  now += 60_000
  assert.equal((await b.copy({ fetched })).commit, second)
  rmSync(b.bare, { recursive: true })
  now += 5 * 60_000
  await b.copy({ fetched })
  assert.equal(b.said.length, 1)
  now += 60_000
  assert.equal((await b.copy({ fetched })).commit, second)
  assert.equal(b.said.length, 1)
  run(b.folder, 'update-ref', '-d', 'refs/remotes/origin/main')
  await assert.rejects(b.copy({ fetched }), { reason: 'not_ready' })
  assert.equal(b.said.length, 2)
})

test('two files whose names are one name on this computer: the second is counted and the agent is told', async t => {
  const b = bench(t)
  const blob = run(b.folder, 'rev-parse', 'HEAD:README.md')
  for (const name of ['notes/Plan.md', 'notes/PLAN.md']) run(b.folder, 'update-index', '--add', '--cacheinfo', `100644,${blob},${name}`)
  run(b.folder, 'commit', '-qm', 'Names')
  run(b.folder, 'push', '-q', 'origin', 'main')
  const { clashed = 0 } = await b.copy()
  assert.equal(readdirSync(b.at('notes')).length + clashed, 2)
  assert.equal(clashed, existsSync(b.at('notes/pLAN.md')) ? 1 : 0)
  const twice = execFileSync('git', ['mktree'], { cwd: b.folder, encoding: 'utf8', input: `100644 blob ${blob}\tone\n100644 blob ${blob}\tone\n` }).trim()
  run(b.folder, 'push', '-q', '-f', 'origin', `${run(b.folder, 'commit-tree', twice, '-m', 'Twice')}:refs/heads/main`)
  const seen = await b.copy()
  assert.equal(seen.clashed, 1)
  assert.match(copyNote({ repository: 'a/b', ...seen }), /One file is missing, because this computer takes the name for the same as another file’s/)
})

test('a file whose name or path is too long for this computer is counted, the agent is told, and the other files are there', { skip: process.platform === 'win32' && 'Windows answers long names in its own way' }, async t => {
  const b = bench(t)
  const blob = run(b.folder, 'rev-parse', 'HEAD:README.md')
  const names = ['notes/plan.md', `notes/${'ế'.repeat(200)}`, `${'f'.repeat(300)}/a.md`, `${'f'.repeat(300)}/b.md`, `${'deep/'.repeat(1000)}a.md`]
  execFileSync('git', ['update-index', '--index-info'], { cwd: b.folder, input: names.map(name => `100644 ${blob}\t${name}\n`).join('') })
  run(b.folder, 'commit', '-qm', 'Names')
  run(b.folder, 'push', '-q', 'origin', 'main')
  const seen = await b.copy()
  const fits = existsSync(b.at(names[1])) ? 1 : 0
  assert.deepEqual([seen.tooLong, seen.clashed, seen.leftOut], [4 - fits, undefined, 0])
  assert.ok(existsSync(b.at('README.md')) && existsSync(b.at('notes/plan.md')))
  assert.match(copyNote({ repository: 'a/b', ...seen }), new RegExp(`${4 - fits} files are missing, because their names or paths are too long for this computer`))
  assert.match(copyNote({ repository: 'a/b', ...seen, tooLong: 1 }), /One file is missing, because its name or path is too long for this computer/)
})

test('a clone without all files says that the copy failed, soon, and leaves nothing behind', async t => {
  const b = bench(t)
  run(b.bare, 'config', 'uploadpack.allowFilter', 'true')
  const some = join(b.dir, 'some')
  run(b.dir, 'clone', '-q', '--no-checkout', '--filter=blob:none', pathToFileURL(b.bare).href, some)
  const slow = join(b.dir, 'slow.sh')
  writeFileSync(slow, '#!/bin/sh\nsleep 20\n', { mode: 0o755 })
  run(some, 'config', 'remote.origin.uploadpack', slow)
  const started = Date.now()
  await assert.rejects(copyRepository({ ...b.repo, path: some }, b.cwd, { log() {}, limits: { ...COPY_LIMITS, fetchMs: 300, readMs: 2000 } }), { reason: 'failed' })
  assert.ok(Date.now() - started < 8000)
  assert.deepEqual(readdirSync(b.cwd), [])
})

const many = (b, count, folders = 100) => {
  const blob = run(b.folder, 'rev-parse', 'HEAD:README.md')
  execFileSync('git', ['update-index', '--index-info'], { cwd: b.folder, input: Array.from({ length: count }, (_, n) => `100644 ${blob}\tmany/${n % folders}/${n}.md\n`).join('') })
  run(b.folder, 'commit', '-qm', 'Many')
  run(b.folder, 'push', '-q', 'origin', 'main')
}

test('a copy that is stopped halfway, or can’t write a file, has no write left running and leaves nothing', async t => {
  const b = bench(t)
  many(b, 1200)
  const part = join(b.cwd, '.legan-repository/many')
  const halfway = copying => eventually(() => existsSync(join(part, '0/0.md')), 'the first file of the copy', undefined, { during: copying, pause: immediate })
  const stop = new AbortController()
  const stopping = b.copy({ signal: stop.signal })
  await halfway(stopping).finally(() => stop.abort())
  await assert.rejects(stopping, { name: 'AbortError' })
  assert.deepEqual(readdirSync(b.cwd), [])
  const failing = b.copy()
  await halfway(failing)
  rmSync(join(part, '99'), { recursive: true, force: true })
  writeFileSync(join(part, '../full'), '')
  await assert.rejects(failing, { code: 'ENOENT' })
  assert.deepEqual(readdirSync(b.cwd), [])
  await sleep(100)
  assert.deepEqual(readdirSync(b.cwd), [])
  assert.equal((await b.copy()).clashed, undefined)
})

test('a repository with as many files as the limit allows is copied whole', async t => {
  const b = bench(t)
  many(b, COPY_LIMITS.files - 2)
  const started = performance.now()
  await b.copy()
  t.diagnostic(`${COPY_LIMITS.files} files in ${Math.round(performance.now() - started)} ms`)
  assert.equal(readdirSync(b.at('many'), { recursive: true }).length, COPY_LIMITS.files - 2 + 100)
})

test('a chat reuses just the blob names of its own commit without sending them in copy metadata', async t => {
  const b = bench(t, { 'plain.txt': 'a', '.env': 'omitted', 'a/[id]': 'b' })
  symlinkSync('plain.txt', join(b.folder, 'link'))
  run(b.folder, 'update-index', '--add', '--cacheinfo', `160000,${b.first},vendor/lib`)
  run(b.folder, 'add', 'link')
  run(b.folder, 'commit', '-qm', 'Add links')
  run(b.folder, 'push', '-q', 'origin', 'main')
  let index
  const seen = await b.copy({ onIndex: value => { index = value } })
  assert.deepEqual(seen, { commit: index.commit, leftOut: 1 })
  const names = ['plain.txt', '.env', 'link', 'vendor/lib', 'a/[id]', 'a/[id]', '../bad', 'new', 1].map(path => ({ path, isNew: true }))
  const expected = await lookUp(b.repo, seen.commit, names)
  assert.deepEqual(await lookUp(b.repo, seen.commit, names, { index }), expected)
  assert.deepEqual(await lookUp(b.repo, b.first, [{ path: 'link' }], { index }), [{ path: 'link', mark: 'not_found' }])
  await assert.rejects(lookUp({ ...b.repo, path: b.cwd }, seen.commit, names, { index }))
  await assert.rejects(lookUp(b.repo, seen.commit, names, { index, signal: AbortSignal.abort() }), { name: 'AbortError' })
  rmSync(join(b.folder, '.git'), REMOVE)
  assert.deepEqual(await lookUp(b.repo, seen.commit, names, { index }), expected)
})

test('a chat with more blobs than its file budget falls back to Git', async t => {
  const b = bench(t, { 'plain.txt': 'a' })
  symlinkSync('plain.txt', join(b.folder, 'link'))
  run(b.folder, 'add', 'link')
  run(b.folder, 'commit', '-qm', 'Link')
  run(b.folder, 'push', '-q', 'origin', 'main')
  const seen = await b.copy({ limits: { ...COPY_LIMITS, files: 1 }, onIndex: () => assert.fail('partial index') })
  assert.deepEqual(await lookUp(b.repo, seen.commit, [{ path: 'link' }]), [{ path: 'link', mark: 'there' }])
})

test('as many names as a run can hold are looked up at once', async t => {
  const b = bench(t)
  const names = Array.from({ length: 12_000 }, (_, n) => ({ path: `src/${'long-folder-name/'.repeat(15)}${n}.mjs`, isNew: false }))
  const marks = await lookUp(b.repo, b.first, [...names, { path: 'README.md', isNew: false }])
  assert.deepEqual([marks.length, marks[0].mark, marks.at(-1).mark], [12_001, 'not_found', 'there'])
})

test('a file that a draft names is there, new or not found, by the commit and never by the disk', async t => {
  const b = bench(t, { 'README.md': '# App\n', 'src/stock.mjs': 'x\n', 'app/[id]/page.tsx': 'x\n', '.env': 'KEY=1\n' })
  put(b.folder, { 'src/on-disk.mjs': 'never committed\n' })
  rmSync(join(b.folder, 'README.md'))
  const cases = [
    ['src/stock.mjs', false, 'there'], ['src/stock.mjs', true, 'there'], ['README.md', false, 'there'], ['app/[id]/page.tsx', false, 'there'], ['.env', false, 'there'],
    ['src/low-stock.mjs', true, 'new'], ['src/low-stock.mjs', false, 'not_found'], ['src/on-disk.mjs', false, 'not_found'], ['SRC/stock.mjs', false, 'not_found'], ['src', false, 'not_found'], ['src/*.mjs', false, 'not_found'], [':(top)README.md', false, 'not_found'], ['--name-only', false, 'not_found'],
    ['../app/README.md', true, 'not_found'], [join(b.folder, 'README.md'), true, 'not_found'], ['/etc/passwd', true, 'not_found'], ['src/a\nb.mjs', true, 'not_found'], ['src/../README.md', false, 'not_found'], ['.git/config', true, 'not_found'],
  ]
  const answers = await lookUp(b.repo, b.first, cases.map(([path, isNew]) => ({ path, isNew })))
  assert.deepEqual(answers.map(({ path, mark }) => [path, mark]), cases.map(([path, , mark]) => [path, mark]))
  assert.deepEqual(await lookUp(b.repo, b.first, [{ path: '../x', isNew: true }, { path: 3 }]), [{ path: '../x', mark: 'not_found' }])
  await assert.rejects(lookUp(b.repo, 'b'.repeat(40), [{ path: 'README.md' }]))
})

function changeDefault(b) {
  const tip = commit(b.folder, { 'README.md': 'Next\n' })
  run(b.bare, 'fetch', '-q', b.folder, 'HEAD:refs/heads/next')
  run(b.bare, 'symbolic-ref', 'HEAD', 'refs/heads/next')
  return tip
}

function answers(b, script) {
  const file = join(b.dir, 'answer.sh')
  writeFileSync(file, `#!/bin/sh
echo asked >> asked
${script}
exec git upload-pack "$@"
`, { mode: 0o755 })
  run(b.folder, 'config', 'remote.origin.uploadpack', file.replaceAll('\\', '/'))
  return () => readFileSync(join(b.folder, 'asked'), 'utf8').trim().split('\n').length
}

for (const keep of [false, true]) {
  test(`a chat follows the new default when the old branch ${keep ? 'stays' : 'goes'}`, async t => {
    const b = bench(t)
    const tip = changeDefault(b)
    if (!keep) run(b.bare, 'update-ref', '-d', 'refs/heads/main')
    assert.equal((await b.copy()).commit, tip)
    assert.equal(b.repo.defaultBranch, 'main')
    assert.deepEqual(b.said, [])
  })
}

test('a remote without a default branch leaves the saved branch usable', async t => {
  const b = bench(t)
  run(b.bare, 'symbolic-ref', 'HEAD', 'refs/heads/empty')
  run(b.folder, 'update-ref', '-d', 'refs/remotes/origin/main')
  assert.equal((await b.copy()).commit, b.first)
  assert.equal(b.said.length, 1)
})

test('chats remember the last default for five minutes and keep its files offline', async t => {
  let now = 0
  t.mock.method(performance, 'now', () => now)
  const b = bench(t)
  const tip = changeDefault(b)
  const fetched = new Map()
  const count = answers(b, '')
  await b.copy({ fetched })
  now += 240_000
  assert.equal((await b.copy({ fetched })).commit, tip)
  assert.equal(count(), 2)
  rmSync(b.bare, REMOVE)
  now += 60_000
  assert.equal((await b.copy({ fetched })).commit, tip)
  assert.equal(b.said.length, 1)
  run(b.folder, 'update-ref', '-d', 'refs/remotes/origin/next')
  assert.equal((await b.copy({ fetched })).commit, b.first)
})

for (const local of [true, false]) {
  test(`a chat can use the ${local ? 'current' : 'saved'} branch here when only the default name arrives`, async t => {
    const b = bench(t)
    const tip = changeDefault(b)
    if (local) run(b.folder, 'update-ref', 'refs/remotes/origin/next', tip)
    const count = answers(b, 'test "$(wc -l < asked)" -eq 1 || exit 1')
    assert.equal((await b.copy()).commit, local ? tip : b.first)
    assert.equal(count(), 2)
    assert.equal(b.said.length, 1)
  })
}

test('asking and fetching share one time limit and a chat still gets local files', async t => {
  const b = bench(t)
  changeDefault(b)
  const count = answers(b, 'sleep 3')
  const started = Date.now()
  assert.equal((await b.copy({ limits: { ...COPY_LIMITS, fetchMs: 5000 } })).commit, b.first)
  assert.ok(Date.now() - started < 9000)
  assert.equal(count(), 2)
  assert.equal(b.said.length, 1)
})

test('stopping a chat during the default lookup leaves the next chat free to ask', async t => {
  const b = bench(t)
  const tip = changeDefault(b)
  const fetched = new Map()
  const stop = new AbortController()
  answers(b, 'sleep 1')
  const copying = b.copy({ fetched, signal: stop.signal })
  await eventually(() => existsSync(join(b.folder, 'asked')), 'a remote request', undefined, { during: copying })
  stop.abort()
  await assert.rejects(copying, { name: 'AbortError' })
  assert.equal(fetched.size, 0)
  assert.deepEqual(b.said, [])
  run(b.folder, 'config', '--unset', 'remote.origin.uploadpack')
  assert.equal((await b.copy({ fetched })).commit, tip)
})

test('two simultaneous chats read the new default branch', async t => {
  const b = bench(t)
  const tip = changeDefault(b)
  const fetched = new Map()
  const read = () => newestCommit(b.repo, { fetched, log: line => b.said.push(line) })
  assert.deepEqual(await Promise.all([read(), read()]), [tip, tip])
})
