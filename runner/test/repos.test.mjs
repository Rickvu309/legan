import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { gitSaid } from '../git.mjs'
import { legan } from '../home.mjs'
import { redact, redactAll } from '../redact.mjs'
import { installOf, mayOpen, nameProblem, toolFolders } from '../reach.mjs'
import { allowOnline, installLines, repo, reportRepos, repositoryKey, signInHelp } from '../repos.mjs'
import { FIX, builder } from './builder.mjs'
import { commit, put, repository, run } from './git-fixture.mjs'
import { setup, WIDE, withEnv } from './harness.mjs'

const UNIX = { skip: process.platform === 'win32' && 'Legan builds on Linux and macOS' }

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
  assert.match(text, /only on github\.com\. Work you accept here stays on its own branch/)
  const [saved] = home.readRepos()
  assert.deepEqual(saved, { key, path: run(folder, 'rev-parse', '--show-toplevel'), remote: 'origin', defaultBranch: 'main', host: 'other', name: 'app', checks: [{ name: 'npm test', command: 'npm test', online: false }, { name: 'npm run lint', command: 'npm run lint', online: false }] })
  assert.equal(statSync(home.repos).mode & 0o777, 0o600)
  const list = await repo('list')
  assert.match(list.text, /git\.example\.com\/acme\/app in .*\n {2}npm test\n {2}npm run lint/)

  await repo('add', folder, '--check', 'npm run e2e')
  assert.deepEqual(home.readRepos()[0].checks.map(({ command }) => command), ['npm run e2e'], 'checks given again replace the saved ones')
  assert.equal((await repo('remove', 'app')).code, 0)
  assert.deepEqual(home.readRepos(), [])
  assert.equal((await repo('remove', 'app')).code, 1)
})

test('removing a repository removes the unfinished code that Legan kept there, and no branch', UNIX, async t => {
  const { dir, repo } = place(t)
  const { folder, first } = repository(dir)
  const names = () => run(folder, 'for-each-ref', '--format=%(refname)', 'refs/legan-unfinished', 'refs/legan', 'refs/heads').split('\n')
  await repo('add', folder)
  const mine = ['refs/heads/legan/wo-1-attempt-1-abcdef', 'refs/heads/main', 'refs/legan/wo-1-attempt-1-abcdef']
  for (const name of [mine[0], mine[2], 'refs/legan-unfinished/wo-1-attempt-2-abcdef', 'refs/legan-unfinished/wo-2-attempt-1-abcdef']) run(folder, 'update-ref', name, first)
  assert.match((await repo('remove', 'app')).text, /The unfinished code that Legan kept in .* is removed\. Your files and branches there stay\.$/)
  assert.deepEqual(names(), mine)
  await repo('add', folder)
  assert.match((await repo('remove', 'app')).text, /Nothing in .* was changed\.$/)
})

test('each repo list checks where Git keeps its files now', UNIX, async t => {
  const { dir, repo } = place(t)
  const { folder } = repository(dir)
  const tools = join(dir, 'sdk')
  mkdirSync(tools)
  assert.equal((await repo('add', folder, '--tools', tools)).code, 0)
  assert.doesNotMatch((await repo('list')).text, /Not usable/)
  const packs = join(folder, '.git/objects/pack')
  renameSync(packs, join(tools, 'pack'))
  symlinkSync(join(tools, 'pack'), packs)
  assert.match((await repo('list')).text, /Not usable: Builds can read the folder with this repository’s Git data/)
})

test('adding a repository again keeps every option that was left out, and says which checks stay', UNIX, async t => {
  const { dir, home, repo } = place(t)
  const { folder } = repository(dir)
  const tools = join(dir, 'sdk')
  mkdirSync(tools)
  await repo('add', folder, '--name', 'Shop', '--online-check', 'npm ci', '--check', 'npm test', '--tools', tools)
  const before = home.readRepos()
  const { code, text } = await repo('add', folder)
  assert.equal(code, 0, text)
  assert.deepEqual(home.readRepos(), before)
  assert.match(text, /these checks, as before:\n {2}npm ci {2}\(with the internet, waits until you select "Run the online checks"\)\n {2}npm test {2}\(waits for the check before it\)/)
  await repo('add', folder, '--name', 'Store')
  assert.deepEqual(home.readRepos(), [{ ...before[0], name: 'Store' }])
  await repo('remove', 'Store')
  await repo('add', folder)
  assert.deepEqual(home.readRepos().map(({ name, checks, tools: opened }) => ({ name, checks, opened })), [{ name: 'app', checks: [], opened: undefined }], 'removing it first starts over')
})

const scripts = list => JSON.stringify({ scripts: list, devDependencies: { eslint: '1.0.0' } })

test('adding a repository with no options takes the install command from its lockfile and the checks from its scripts, and runs none of them', UNIX, async t => {
  const { dir, home, repo } = place(t)
  const trace = join(dir, 'ran')
  const { folder } = repository(dir, 'app', { 'package.json': scripts({ build: `touch ${trace}`, typecheck: 'tsc', lint: 'eslint .', test: 'node --test', dev: 'vite' }), 'package-lock.json': '{}' })
  const { code, text } = await repo('add', folder)
  assert.equal(code, 0, text)
  const [saved] = home.readRepos()
  assert.deepEqual([saved.install, saved.checks.map(({ command, online }) => [command, online])], ['npm ci', [['npm test', false], ['npm run lint', false], ['npm run typecheck', false], ['npm run build', false]]])
  assert.match(text, /with the internet: npm ci\n[\s\S]*npm run build\n[\s\S]*Legan found these in package-lock\.json and package\.json, and ran none of them\. To change them, add the repository again with --install "<command>" or --check "<command>"\./)
  assert.equal(existsSync(trace), false)
})

test('each package manager has its own install command and runs its own scripts', UNIX, async t => {
  for (const [files, install, checks] of [
    [{ 'pnpm-lock.yaml': '' }, 'pnpm install --frozen-lockfile', ['pnpm test', 'pnpm run lint']],
    [{ 'yarn.lock': '' }, 'yarn install --frozen-lockfile', ['yarn test', 'yarn run lint']],
    [{ 'yarn.lock': '', '.yarnrc.yml': '' }, 'yarn install --immutable', ['yarn test', 'yarn run lint']],
    [{ 'bun.lock': '' }, 'bun install --frozen-lockfile', ['bun run test', 'bun run lint']],
    [{ 'bun.lockb': '' }, 'bun install --frozen-lockfile', ['bun run test', 'bun run lint']],
    [{ 'npm-shrinkwrap.json': '{}' }, 'npm ci', ['npm test', 'npm run lint']],
  ]) {
    const { dir, home, repo } = place(t)
    const { folder } = repository(dir, 'app', { 'package.json': scripts({ test: 'x', lint: 'y' }), ...files })
    assert.equal((await repo('add', folder)).code, 0)
    const [saved] = home.readRepos()
    assert.deepEqual([saved.install, saved.checks.map(({ command }) => command)], [install, checks], Object.keys(files).join())
  }
})

test('a repository without packages, or in a language Legan does not know, gets no command', UNIX, async t => {
  for (const files of [{ 'index.html': '<h1>Hi</h1>' }, { 'go.mod': 'module app' }, { 'package.json': '{ not json' }, { 'package.json': JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1', start: 'x' } }) }]) {
    const { dir, home, repo } = place(t)
    const { folder } = repository(dir, 'app', files)
    const { code, text } = await repo('add', folder)
    assert.equal(code, 0, text)
    const [saved] = home.readRepos()
    assert.deepEqual([saved.install, saved.checks], [undefined, []], Object.keys(files).join())
    assert.match(text, /It has no checks yet/)
    assert.doesNotMatch(text, /Legan found/)
  }
})

test('packages with no lockfile get no install command, and Legan says so', UNIX, async t => {
  const { dir, home, repo } = place(t)
  const { folder } = repository(dir, 'app', { 'package.json': scripts({ test: 'x' }) })
  const { text } = await repo('add', folder)
  assert.equal(home.readRepos()[0].install, undefined)
  assert.match(text, /package\.json names packages but there is no lockfile, so Legan installs nothing\. Give the command with --install "<command>"\./)
})

test('what the owner gives wins over what Legan finds, and what is saved stays', UNIX, async t => {
  const { dir, home, repo } = place(t)
  const { folder } = repository(dir, 'app', { 'package.json': scripts({ test: 'x', lint: 'y' }), 'package-lock.json': '{}' })
  const saved = () => { const [{ install, checks }] = home.readRepos(); return [install, checks.map(({ command }) => command)] }
  await repo('add', folder, '--install', 'make deps', '--check', 'make test')
  assert.deepEqual(saved(), ['make deps', ['make test']])
  await repo('add', folder)
  assert.deepEqual(saved(), ['make deps', ['make test']])
  await repo('add', folder, '--install', '')
  await repo('add', folder)
  assert.deepEqual(saved(), [undefined, ['make test']], 'an install command that was taken off stays off')
  await repo('remove', 'app')
  assert.match((await repo('add', folder, '--check', 'make test')).text, /Legan found the install command in package-lock\.json/)
  assert.deepEqual(saved(), ['npm ci', ['make test']])
  await repo('remove', 'app')
  await repo('add', folder, '--install', '')
  assert.deepEqual(saved(), [undefined, ['npm test', 'npm run lint']])
})

test('only a repository outside GitHub is told that Legan can’t open its pull requests', UNIX, async t => {
  const { dir, repo } = place(t)
  const { folder } = repository(dir)
  const url = 'https://github.com/acme/app.git'
  run(folder, 'config', '--add', `url.${join(dir, 'app.git')}.insteadOf`, url)
  assert.match((await repo('add', folder)).text, /pull requests only on github\.com/)
  run(folder, 'remote', 'set-url', 'origin', url)
  const { code, text } = await repo('add', folder)
  assert.equal(code, 0, text)
  assert.match(text, /^Legan may now build work in github\.com\/acme\/app/)
  assert.doesNotMatch(text, /pull requests only/)
})

test('the owner allows the internet per check and names extra tool folders, and adding it again keeps the name and the folders', UNIX, async t => {
  const { dir, home, repo } = place(t)
  const { folder, key } = repository(dir)
  const tools = join(dir, 'sdk')
  mkdirSync(tools)
  assert.equal((await repo('add', folder, '--name', 'Shop', '--online-check', 'npm ci', '--check', 'npm test', '--tools', tools)).code, 0)
  const [saved] = home.readRepos()
  assert.deepEqual(saved.checks.map(({ command, online }) => [command, online]), [['npm ci', true], ['npm test', false]])
  assert.match((await repo('list')).text, /npm ci {2}\(with the internet, waits until you select "Run the online checks"\)\n {2}npm test {2}\(waits for the check before it\)\n {2}Builds can also read .*sdk/)
  const [reported] = await reportRepos(home)
  assert.deepEqual(reported.checks.map(({ online }) => online), [true, false])
  assert.ok(!JSON.stringify(reported).includes(dir), 'no folder of the owner is reported')

  const line = allowOnline(saved, 'npm test')
  assert.equal(line, `~/.legan/bin/legan repo add ${key} --online-check "npm ci" --online-check "npm test"`)
  assert.equal((await repo('add', key, '--online-check', 'npm ci', '--online-check', 'npm test')).code, 0, 'the printed command works from any folder')
  const [again] = home.readRepos()
  assert.deepEqual([again.name, again.tools.length, again.checks.every(({ online }) => online)], ['Shop', 1, true])
  assert.equal(allowOnline({ key, checks: [{ command: `echo "it's $HOME"`, online: false }] }, ''), `~/.legan/bin/legan repo add ${key} --check 'echo "it'\\''s $HOME"'`)
  assert.equal((await repo('add', folder, '--tools', homedir())).code, 1)
  assert.equal((await repo('add', folder, '--tools', join(dir, 'nowhere'))).code, 1)
})

test('the owner names one install command, adding the repository again keeps it, and an empty one takes it off', UNIX, async t => {
  const { dir, home, repo } = place(t)
  const { folder, key } = repository(dir)
  assert.equal((await repo('add', folder, '--online-check', 'npm ci', '--check', 'npm test')).code, 0)
  assert.equal(home.readRepos()[0].install, undefined)
  assert.deepEqual(installLines(home.readRepos()), [`${key}: Add your install command with --install, so the agent can run your tests.`])
  const { code, text } = await repo('add', folder, '--install', ' npm ci ', '--check', 'npm test')
  assert.equal(code, 0)
  assert.match(text, /Before the agent starts it runs, with the internet: npm ci/)
  assert.match((await repo('list')).text, /Installs with npm ci {2}\(with the internet\)\n {2}npm test/)
  assert.deepEqual([(await reportRepos(home))[0].install, installLines(home.readRepos())], ['npm ci', []])
  await repo('add', folder, '--check', 'npm test')
  assert.equal(home.readRepos()[0].install, 'npm ci')
  await repo('add', folder, '--install', '', '--check', 'npm test')
  assert.equal(Object.hasOwn(home.readRepos()[0], 'install'), false)
  for (const wrong of ['a\nb', 'x'.repeat(501)]) assert.equal((await repo('add', folder, '--install', wrong)).code, 1)
  assert.match((await repo('help')).text, /--install "<command>"/)
})

test('the owner names files that hold tests, and adding the repository again keeps them', UNIX, async t => {
  const { dir, home, repo } = place(t)
  const { folder } = repository(dir)
  assert.equal((await repo('add', folder, '--tests', 'checks/**', '--tests', '*.t')).code, 0)
  assert.match((await repo('list')).text, /Test files also match checks\/\*\*, \*\.t/)
  assert.deepEqual((await reportRepos(home))[0].tests, ['checks/**', '*.t'])
  await repo('add', folder, '--check', 'npm test')
  assert.deepEqual(home.readRepos()[0].tests, ['checks/**', '*.t'])
  await repo('add', folder, '--tests', '')
  assert.equal(Object.hasOwn(home.readRepos()[0], 'tests'), false)
  assert.equal((await repo('add', folder, '--tests', 'x'.repeat(201))).code, 1)
})

test('the owner names variables for builds, adding the repository again keeps them, and an empty one takes them off', UNIX, async t => {
  const { dir, home, repo } = place(t)
  const { folder } = repository(dir)
  assert.match((await repo('add', folder, '--env', 'SHOP_HOST', '--env', ' SHOP_REGION ')).text, /Builds can also see the variables SHOP_HOST, SHOP_REGION\./)
  assert.deepEqual((await reportRepos(home))[0].env, ['SHOP_HOST', 'SHOP_REGION'])
  assert.match((await repo('list')).text, /Builds can also see the variables SHOP_HOST, SHOP_REGION/)
  await repo('add', folder, '--check', 'npm test')
  assert.deepEqual(home.readRepos()[0].env, ['SHOP_HOST', 'SHOP_REGION'])
  for (const [wrong, why] of [['SHOP_TOKEN', /looks like a password, a key or a token/], ['SHOP_HOST=db.test', /Give only the name/], ['two words', /isn’t the name of a variable/]]) {
    const { code, text } = await repo('add', folder, '--env', wrong)
    assert.equal(code, 1)
    assert.match(text, why)
  }
  await repo('add', folder, '--env', '')
  assert.equal(Object.hasOwn(home.readRepos()[0], 'env'), false)
})

test('a folder that is home, holds a sign-in or sits inside one is never opened to a build', UNIX, t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-reach-'))
  const old = process.env.HOME
  t.after(() => {
    process.env.HOME = old
    rmSync(dir, { recursive: true, force: true })
  })
  process.env.HOME = dir
  for (const name of ['.nvm', '.local/bin', '.local/share/keyrings', '.ssh/keys', '.config/gh', 'work']) mkdirSync(join(dir, name), { recursive: true })
  symlinkSync(join(dir, '.ssh'), join(dir, '.pyenv'))
  assert.deepEqual(toolFolders([join(dir, 'work')]).map(path => path.slice(dir.length + 1)), ['.nvm', '.local/bin', 'work'])
  for (const path of [dir, '/', join(dir, '.local'), join(dir, '.local/share'), join(dir, '.ssh/keys'), join(dir, '.pyenv'), join(dir, 'gone')]) assert.equal(mayOpen(path), null, path)
})

test('the folder of Legan is never opened to a build, wherever it is and however it is reached', UNIX, t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-reach-')))
  const { HOME, LEGAN_HOME } = process.env
  t.after(() => {
    process.env.HOME = HOME
    if (LEGAN_HOME === undefined) delete process.env.LEGAN_HOME
    else process.env.LEGAN_HOME = LEGAN_HOME
    rmSync(dir, { recursive: true, force: true })
  })
  process.env.HOME = join(dir, 'me')
  delete process.env.LEGAN_HOME
  for (const name of ['me/.legan/sources', 'me/.legan/hub', 'me/work', 'disk/legan/sources', 'disk/tools']) mkdirSync(join(dir, name), { recursive: true })
  symlinkSync(join(dir, 'me/.legan'), join(dir, 'me/work/link'))
  symlinkSync(join(dir, 'disk/legan'), join(dir, 'me/other'))
  const closed = names => { for (const name of names) assert.equal(mayOpen(join(dir, name)), null, name) }
  closed(['me/.legan', 'me/.legan/sources', 'me/.legan/hub', 'me/work/link', 'me/work/link/sources'])
  assert.equal(mayOpen(join(dir, 'disk')), join(dir, 'disk'))
  process.env.LEGAN_HOME = join(dir, 'me/other')
  closed(['me/.legan/sources', 'disk/legan', 'disk/legan/sources', 'me/other', 'disk'])
  assert.deepEqual(['me/work', 'disk/tools'].map(name => mayOpen(join(dir, name))), [join(dir, 'me/work'), join(dir, 'disk/tools')])
})

test('a name that belongs to a password, a key, a token or a database address is refused, and an ordinary one is not', () => {
  for (const name of ['STRIPE_KEY', 'SIGNING_KEY', 'SSH_KEY', 'KEY', 'stripeKey', 'DEPLOY_KEYS', 'KEY2', 'GITHUB_PAT', 'NPM_AUTH', 'DB_PASS', 'PASSPHRASE', 'GPG_PASSPHRASE', 'MYSQL_PWD', 'SENTRY_DSN', 'BEARER', 'PRIVATE_PEM', 'COOKIE', 'SESSION_COOKIE', 'sessionCookie', 'COOKIE_VALUE', 'PGPASS']) assert.match(nameProblem(name) ?? '', /a password, a key or a token/, name)
  for (const name of ['DATABASE_URL', 'DATABASE_PRIVATE_URL', 'TEST_DATABASE_URL', 'DB_URI', 'POSTGRES_URL', 'MONGODB_URI', 'REDIS_URL', 'DATABASE_CONNECTION_STRING', 'JDBC_URL', 'SPRING_DATASOURCE_URL', 'CELERY_BROKER_URL', 'CELERY_RESULT_BACKEND', 'SLACK_WEBHOOK', 'DATABASE_URL_UNPOOLED', 'DATABASE_URL_2', 'DB2_URL', 'SQLCONNSTR_SHOP']) assert.match(nameProblem(name) ?? '', /often holds a password/, name)
  for (const name of ['PATH', 'AUTHOR', 'GIT_AUTHOR_NAME', 'MONKEY_MODE', 'COMPASS_DIR', 'KEYBOARD', 'PWD', 'PATTERN', 'BYPASS_CACHE', 'SITE_URL', 'DATABASE_NAME', 'SHOP_HOST', 'COOKIE_DOMAIN', 'SESSION_COOKIE_NAME', 'WEBHOOK_PORT', 'BROKER_HOST', 'SMTP_PORT', 'DATASOURCE_NAME', 'PIP_INDEX_URL', 'GOPROXY', 'NPM_CONFIG_REGISTRY', 'HTTPS_PROXY']) assert.equal(nameProblem(name), null, name)
})

test('a run may read the folder of a Codex that lives under its own home, and nothing beside or above it', UNIX, t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-install-')))
  const { HOME } = process.env
  t.after(() => {
    process.env.HOME = HOME
    rmSync(dir, { recursive: true, force: true })
  })
  withEnv(t, { CODEX_HOME: join(dir, '.codex') })
  process.env.HOME = dir
  const release = join(dir, '.codex/packages/standalone/releases/0.177.3/bin')
  for (const folder of [release, join(dir, '.local/bin')]) mkdirSync(folder, { recursive: true })
  const at = path => {
    writeFileSync(path, '')
    rmSync(join(dir, '.local/bin/codex'), { force: true })
    symlinkSync(path, join(dir, '.local/bin/codex'))
    return installOf(join(dir, '.local/bin/codex'))
  }
  assert.deepEqual(at(join(release, 'codex')), [release])
  for (const path of ['.codex/packages/codex', '.codex/codex']) assert.deepEqual(at(join(dir, path)), [], path)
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

test('adding a repository says how to sign Git in when the server asks who is there', UNIX, async t => {
  const { dir, home, repo } = place(t)
  const { folder } = repository(dir, 'private')
  const asks = createServer((_, answer) => answer.writeHead(401, { 'www-authenticate': 'Basic realm="Git"' }).end())
  await new Promise(ready => asks.listen(0, '127.0.0.1', ready))
  t.after(() => asks.close())
  const here = `127.0.0.1:${asks.address().port}`
  run(folder, 'config', 'credential.helper', '')
  run(folder, 'remote', 'set-url', 'origin', `http://${here}/acme/private.git`)
  const other = await repo('add', folder)
  assert.equal(other.code, 1)
  assert.ok(other.text.includes(`Git on this computer isn’t signed in to ${here}. Sign in there, then try again.`), other.text)
  assert.doesNotMatch(other.text, /terminal prompts|fatal/)
  assert.deepEqual(home.readRepos(), [])
})

test('the help for signing Git in names the commands for GitHub, and stays out of other failures', () => {
  const commands = 'Git on this computer isn’t signed in to GitHub. Run "gh auth login" and then "gh auth setup-git", then try again.'
  for (const said of ["fatal: could not read Username for 'https://github.com': terminal prompts disabled", "fatal: could not read Password for 'https://ada@github.com': terminal prompts disabled", "remote: Invalid username or token.\nfatal: Authentication failed for 'https://github.com/acme/app.git/'"]) assert.equal(signInHelp(said), commands, said)
  for (const said of ['', "fatal: unable to access 'https://github.com/acme/app.git/': Could not resolve host: github.com", 'git@github.com: Permission denied (publickey).', "remote: Repository not found.\nfatal: repository 'https://github.com/acme/app.git/' not found"]) assert.equal(signInHelp(said), null, said)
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

test('a periodic look checks unchanged repositories once, even when the watcher wakes up next', async t => {
  const probeEveryMs = 1000001
  const wakeCheckMs = 1000002
  const ctx = await setup(t, { probeEveryMs, wakeCheckMs })
  const reads = t.mock.method(ctx.home, 'readRepos')
  const timers = t.mock.method(globalThis, 'setInterval')
  const tick = ms => {
    for (const { arguments: [callback, gap] } of timers.mock.calls) if (gap === ms) callback()
  }
  const mark = () => ctx.backend.machines.get(ctx.config.machineId)?.looked?.mark
  ctx.start()
  await ctx.backend.until(mark, WIDE, 'the first look')
  const first = mark()
  const before = reads.mock.callCount()
  tick(probeEveryMs)
  await ctx.backend.until(() => mark() > first, WIDE, 'the periodic look')
  tick(wakeCheckMs)
  assert.equal(reads.mock.callCount() - before, 1)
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
  assert.deepEqual(machine().repos, [{ key, name: 'app', defaultBranch: 'main', host: 'other', checks: [{ name: 'npm test', command: 'npm test', online: false }] }])
  assert.match(readFileSync(ctx.home.repos, 'utf8'), /npm test/)
})

test('of what Git prints, the line that says what went wrong is the one shown', () => {
  assert.equal(gitSaid('ERROR: Repository not found.\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n'), 'fatal: Could not read from remote repository.')
  assert.equal(gitSaid('something else\n'), 'something else')
})

test('token shapes and named secrets are taken out of text, and ordinary text stays', () => {
  const secrets = ['sk-ant-api03-abcdefghijklmnop1234', `ghp_${'a1'.repeat(18)}`, `github_pat_${'A1'.repeat(20)}`, 'AKIAABCDEFGHIJKLMNOP', 'xoxb-1234567890-abcdef', `npm_${'x'.repeat(36)}`, 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcdefghijk123']
  for (const secret of secrets) assert.equal(redact(`before ${secret} after`), 'before [redacted] after')
  assert.equal(redact('git clone https://me:hunter2@github.com/a/b'), 'git clone https://[redacted]@github.com/a/b')
  assert.ok(!redact('-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----').includes('abc'))
  for (const key of ['-----BEGIN PRIVATE KEY-----\\nMIIEvQIBADANBg\\n-----END PRIVATE KEY-----', '+-----BEGIN RSA PRIVATE KEY-----\n+Proc-Type: 4,ENCRYPTED\n+\n+MIIEvQIBADANBg==']) assert.ok(!redact(key).includes('MIIEvQ'), key)
  assert.match(redact('+// -----BEGIN PRIVATE KEY-----\ndiff --git a/b.js b/b.js\n+run()\n'), /diff --git a\/b\.js b\/b\.js\n\+run\(\)/)
  assert.deepEqual(redactAll({ a: ['mine', 1, null] }, ['mine']), { a: ['[redacted]', 1, null] })
  const plain = 'const task-skeleton = sk-small; commit 45603dbb41a6691af1ad8ca9afbcafdf684ff48a at https://host:80/x'
  assert.equal(redact(plain), plain)
})

test('the help and the list say of each kind of check what a build does with it', UNIX, async t => {
  const b = await builder(t)
  const asked = async (...args) => {
    const lines = []
    const code = await repo(b.home, args, line => lines.push(line))
    return { code, text: lines.join('\n') }
  }
  const { code, text } = await asked('add')
  assert.equal(code, 64)
  const of = option => new RegExp(`^ +--${option} .*(?:\\n {30,}.*)*`, 'm').exec(text)[0]
  const waits = words => /\bwaits\b/.test(words)
  const [press] = /"Run [^"]+"/.exec(of('online-check')) ?? []
  assert.ok(press && readFileSync(new URL('../../app/src/pages/factory/review/OnlineChecks.tsx', import.meta.url), 'utf8').includes(press.replaceAll('"', "'")), 'the help names the button of the review')

  await asked('add', b.folder, '--check', 'echo first', '--online-check', 'echo sent', '--check', 'echo last')
  const { evidence } = await b.last(b.order(FIX))
  const [first, sent, last] = evidence.checks.map(check => !!check.waits)
  const [alone, behind] = of('check').split(/(?<=\.) /)
  assert.deepEqual([waits(alone), waits(of('online-check')), waits(behind)], [first, sent, last], 'the help')
  for (const printed of [(await asked('list')).text, (await asked('add', b.folder)).text]) {
    assert.deepEqual(['first', 'sent', 'last'].map(name => waits(printed.split('\n').find(line => line.includes(`echo ${name}`)))), [first, sent, last], printed)
  }
  assert.deepEqual([first, sent, last], [false, true, true])
})
