import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import { dirname, join, relative } from 'node:path'
import test, { after } from 'node:test'
import { buildInstall } from '../install/build.mjs'
import { quotedByBash } from '../launcher.mjs'
import { WITH_ME } from './hub-provider.mjs'
import { BESIDE_A_HUB, BESIDE_THE_LOGS, HUB_FILES, HUB_LOGS, TEMP } from './hub-files.mjs'
import { installer, onlyFunctions, onlyMadeUp, startMadeUp, withoutItsStart } from './installer.mjs'
import { nodeOptions } from './node-options.mjs'
import { ciOnly } from './real-processes.mjs'

const POSIX = { skip: process.platform === 'win32' && 'the installer for Windows is another one' }
const CI_ONLY = ciOnly(POSIX)
const SOURCE = withoutItsStart(installer())
const REAL_STOP = `kill() { if [ "$1" != -0 ]; then echo "$*" >>"$CALLS.signals"; fi; builtin kill "$@"; }\n`
const STAND_INS = `
legan_install_node() { mkdir -p "$LEGAN_HOME/runtime/node-v$LEGAN_NODE_VERSION-$LEGAN_OS-$LEGAN_ARCH/bin"; printf '#!/bin/sh\\nexit \${NODE_SAYS:-0}\\n' >"$LEGAN_HOME/runtime/node-v$LEGAN_NODE_VERSION-$LEGAN_OS-$LEGAN_ARCH/bin/node"; chmod 700 "$LEGAN_HOME/runtime/node-v$LEGAN_NODE_VERSION-$LEGAN_OS-$LEGAN_ARCH/bin/node"; }
legan_install_runner() { mkdir -p "$LEGAN_HOME/runner"; }
legan_stop_service() { printf '%s' "$$" >"$CALLS.shell"; }
legan_start_service() { echo "start $LEGAN_SERVICE" >>"$CALLS"; if [ -n "\${STAYS_OFF:-}" ]; then : >"$LEGAN_HOME/disconnected"; return 0; fi; printf '%s' "$$" >"$LEGAN_HOME/runner.lock"; }
`

function computer(t, { system = 'Linux', uid = 1000, manager = true, linger = 'no', allowed = true, sudoUser = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-install-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const [tools, home, temp, calls, state] = ['tools', 'home', 'tmp', 'calls', 'linger'].map(name => join(dir, name))
  const legan = join(home, '.legan')
  for (const folder of [tools, temp]) mkdirSync(folder)
  mkdirSync(legan, { recursive: true })
  writeFileSync(join(legan, 'runner.json'), '{}')
  writeFileSync(calls, '')
  if (linger) writeFileSync(state, linger)
  const tool = (name, body) => writeFileSync(join(tools, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 })
  tool('uname', `case "$1" in -m) echo x86_64 ;; *) echo ${system} ;; esac`)
  tool('getconf', 'echo "glibc 2.39"')
  tool('sysctl', 'exit 1')
  tool('id', `case "$1" in -un) echo ada ;; *) echo ${uid} ;; esac`)
  tool('ps', `case "$*" in '-ww -U ${uid} '*) set -- -ww -U "$UID" "\${@:4}" ;; esac
exec /usr/bin/env PATH=/usr/bin:/bin ps "$@"`)
  for (const name of ['sudo', 'su', 'useradd', 'adduser', 'launchctl']) tool(name, `echo "${name} $*" >>'${calls}'; exit 1`)
  tool('systemctl', manager ? 'exit 0' : 'exit 1')
  tool('loginctl', `echo "loginctl $*" >>'${calls}'
[ -s '${state}' ] || { echo 'User ID 1000 is not logged in or lingering' >&2; exit 1; }
case "$*" in
  'show-user 1000 --property=Linger') echo "Linger=$(cat '${state}')" ;;
  '--no-ask-password enable-linger ada') ${allowed ? `printf yes >'${state}'` : `echo 'Could not enable linger: Access denied' >&2; exit 1`} ;;
  *) exit 2 ;;
esac`)
  const start = (command, args, env) => startMadeUp(dir, [...command, ...args], { PATH: `${tools}:/usr/bin:/bin`, HOME: home, LEGAN_HOME: legan, CALLS: calls, TMPDIR: temp, ...(sudoUser && { SUDO_USER: sudoUser }), ...env })
  const main = (args = [], env = {}, standIns = STAND_INS) => start(['-c', `${SOURCE}${standIns}legan_main "$@"`, '-'], args, env)
  const command = (args, env = {}) => {
    const folder = env.LEGAN_HOME ?? legan
    const text = readFileSync(join(folder, 'bin/legan'))
    assert.ok(quotedByBash(folder).some(quoted => text.equals(commandFor(quoted))), 'the command names the made-up folder')
    return start([join(folder, 'bin/legan')], args, env)
  }
  const functions = (body, env = {}) => start(['-c', `${SOURCE}${body}`], [], env)
  const installed = (args, env = {}) => start([join(env.LEGAN_HOME ?? legan, 'bin/legan-setup')], args, env)
  return { dir, home, tools, main, functions, installed, command, legan, calls: () => readFileSync(calls, 'utf8'), linger: value => writeFileSync(state, value), state: () => readFileSync(state, 'utf8') }
}

test('the tests here only read an installer that does not start by itself', () => {
  const functions = `legan_main() {\n  echo\n}\nlegan_write_launcher() {\n    printf 'legan_main "$@"\\n'\n}\n`
  assert.equal(withoutItsStart(`${functions}legan_main "$@"\n`), functions)
  for (const start of ['legan_main "$@" || exit 1', 'legan_main', 'legan_main $@', "legan_main '$@'", '(legan_main "$@")', 'if legan_main "$@"; then :; fi', '  legan_main "$@" # last', 'legan_main "${@}"', 'exec bash -c legan_main', 'legan_main "$@"\nlegan_main "$@"', 'legan_main "$@"\nexit 0', `    printf 'legan_main "$@"\\n'\nlegan_main`, 'legan_main() { :; }; legan_main']) assert.throws(() => withoutItsStart(`${functions}${start}\n`), /without the line that starts it/, start)
})

test('a made-up home lies in its own temp folder, as it is written and behind every link', POSIX, t => {
  const [dir, other] = ['made-up', 'other'].map(name => mkdtempSync(join(tmpdir(), `legan-install-${name}-`)))
  t.after(() => { for (const folder of [dir, other]) rmSync(folder, { recursive: true, force: true }) })
  mkdirSync(join(dir, 'home'))
  symlinkSync(join(dir, 'home'), join(dir, 'near'))
  symlinkSync(other, join(dir, 'away'))
  for (const path of ['home', 'home/', 'home//', 'home//.legan', 'home/.legan', 'x/../home', 'home/.legan/../new', 'near/.legan']) onlyMadeUp(dir, [`${dir}/${path}`])
  for (const path of [undefined, null, '', '.', 'home', '/', '//', '/usr', '/home/ada', '/home/ada/.legan', tmpdir(), other, dir, `${dir}/`, `${dir}//`, `${dir}/..`, `${dir}/home/..`, `${dir}/home/../..`, `${dir}-2/home`, `${dir}/away`, `${dir}/away/.legan`, `${dir}/away/../home`, `${dir}/x/../away`]) {
    assert.throws(() => onlyMadeUp(dir, [path]), /only a made-up home/, String(path))
    assert.throws(() => onlyMadeUp(dir, [`${dir}/home`, path]), /only a made-up home/, String(path))
  }
  assert.throws(() => onlyMadeUp('/home/ada', ['/home/ada/.legan']), /only a made-up home/)
  assert.throws(() => onlyMadeUp(dir, []), /only a made-up home/)
})

test('single functions are read from the installer only whole, once, and with every function they call', () => {
  const text = 'one\nlegan_a() {\n  legan_b\n}\nlegan_b() {\n  echo\n}\nlegan_c() {\n  echo\n}\n'
  assert.equal(onlyFunctions(['legan_a', 'legan_b'], text), 'legan_a() {\n  legan_b\n}\nlegan_b() {\n  echo\n}')
  assert.throws(() => onlyFunctions(['legan_a'], text), /no other function/)
  assert.throws(() => onlyFunctions(['legan_d'], text), /legan_d is in the installer once/)
  for (const again of ['legan_c() {\n  echo 2\n}', 'legan_c() { echo 2; }', '  legan_c () {\n  echo 2\n  }', 'function legan_c() {\n  echo 2\n}', 'true; legan_c() { echo 2; }']) assert.throws(() => onlyFunctions(['legan_c'], `${text}${again}\n`), /legan_c is in the installer once/, again)
  assert.throws(() => onlyFunctions(['legan_c'], 'legan_c() {\n  echo\n'), /legan_c has an end/)
})

const EARLIER = `case "\${1:-}" in
  uninstall) exec bash "$LEGAN_HOME/bin/legan-setup" --uninstall ;;
  restart) exec bash "$LEGAN_HOME/bin/legan-setup" --restart ;;
esac
exec "$LEGAN_HOME/node/bin/node" "$LEGAN_HOME/runner/current/cli.mjs" "$@"
`
const lastLine = output => output.trim().split('\n').at(-1)
const REFUSED = 'When you log out of this computer, Legan stops and this computer goes offline. To keep it online, run: sudo loginctl enable-linger ada'

test('an install on Linux keeps Legan on after logout, without a password and without sudo, once the service has started', CI_ONLY, t => {
  const here = computer(t)
  const { status, output } = here.main()
  assert.equal(status, 0, output)
  assert.equal(here.state(), 'yes')
  assert.match(here.calls(), /^start systemd\nloginctl show-user/)
  assert.doesNotMatch(here.calls(), /^sudo/m)
  assert.match(output, /Keeps running after you log out.*all user services stay on; turn off: loginctl disable-linger ada\)$/m)
  assert.doesNotMatch(output, /sudo loginctl/)
})

test('an install that may not do that still succeeds, and its last line says what happens at logout and what to run', CI_ONLY, t => {
  const here = computer(t, { allowed: false })
  const { status, stdout, output } = here.main()
  assert.equal(status, 0, output)
  assert.equal(lastLine(stdout), REFUSED)
  assert.doesNotMatch(output, /Access denied|Setup stopped|Keeps running after you log out/)
  assert.doesNotMatch(here.calls(), /^sudo/m)
  assert.equal(lastLine(here.main([], { NODE_SAYS: '2' }).stdout), REFUSED, 'also when no agent is ready yet')
})

test('an install where Legan did not start leaves the setting alone', CI_ONLY, t => {
  const here = computer(t)
  const { status, output } = here.main([], { STAYS_OFF: '1' })
  assert.equal(status, 1, output)
  assert.match(here.calls(), /^start systemd$/m)
  assert.equal(here.state(), 'no')
  assert.doesNotMatch(here.calls(), /loginctl/)
  assert.doesNotMatch(output, /log out|linger/)
})

test('a person who turned off what Legan turned on is not overruled by the next install, which says how to turn it on again', CI_ONLY, t => {
  const here = computer(t)
  here.main()
  here.linger('no')
  const before = here.calls().length
  const { status, stdout } = here.main()
  assert.equal(status, 0, stdout)
  assert.equal(here.state(), 'no')
  assert.doesNotMatch(here.calls().slice(before), /enable-linger/)
  assert.equal(lastLine(stdout), REFUSED)
})

for (const [where, options] of Object.entries({
  'where Legan already stays on after logout': { linger: 'yes' },
  'on Linux without a user service manager': { manager: false },
  'where systemd does not know the user': { linger: '' },
  'on macOS': { system: 'Darwin' },
})) {
  test(`an install ${where} changes nothing and says nothing new`, CI_ONLY, t => {
    const here = computer(t, options)
    const { status, output } = here.main()
    assert.equal(status, 0, output)
    assert.doesNotMatch(here.calls(), /enable-linger/)
    assert.doesNotMatch(output, /log out|linger/)
    assert.equal(existsSync(join(here.legan, 'linger')), false)
  })
}

test('an uninstall leaves it on and says so whenever it is on, and names Legan only where Legan turned it on', CI_ONLY, t => {
  const says = /Legan turned that on.*To turn it off, run: loginctl disable-linger ada/
  const ours = computer(t)
  assert.equal(ours.main().status, 0)
  assert.equal(ours.main().status, 0, 'a second install keeps what the first one did')
  const { status, output } = ours.main(['--uninstall'])
  assert.equal(status, 0, output)
  assert.match(output, says)
  assert.equal(ours.state(), 'yes')
  assert.equal(existsSync(ours.legan), false, 'nothing of Legan is left')
  assert.doesNotMatch(ours.calls(), /disable-linger/)

  const theirs = computer(t, { linger: 'yes' })
  theirs.main()
  const kept = theirs.main(['--uninstall']).output
  assert.match(kept, /still run while you are logged out\. That setting stays on, because other programs may need it\. To turn it off, run: sudo loginctl disable-linger ada/)
  assert.doesNotMatch(kept, /Legan turned/)
  assert.equal(theirs.state(), 'yes')

  const undone = computer(t)
  undone.main()
  undone.linger('no')
  assert.doesNotMatch(undone.main(['--uninstall']).output, /linger/)
})

test('run as root, it says how to make a normal user, and to log in as that user', CI_ONLY, t => {
  const here = computer(t, { uid: 0 })
  const { status, stderr } = here.main()
  assert.equal(status, 1)
  assert.match(stderr, /Legan runs as you, not as the administrator/)
  assert.deepEqual(stderr.split('\n').filter(line => line.startsWith('  ')), [
    '  adduser legan',
    '  adduser legan sudo',
    '  install -d -m 700 -o legan -g legan /home/legan/.ssh',
    '  install -m 600 -o legan -g legan ~/.ssh/authorized_keys /home/legan/.ssh/',
  ])
  assert.match(stderr, /ssh legan@.*Don't switch to it with su/s)
  assert.doesNotMatch(stderr, /without sudo/)
  assert.equal(here.calls(), '')
})

test('run with sudo or as root on a Mac, it says to leave sudo out', CI_ONLY, t => {
  for (const options of [{ uid: 0, sudoUser: 'ada' }, { uid: 0, system: 'Darwin' }]) {
    const { status, stderr } = computer(t, options).main()
    assert.equal(status, 1)
    assert.match(stderr, /Run the command again without sudo, in your own terminal/)
    assert.doesNotMatch(stderr, /adduser/)
  }
})

const NODE = 'node-v24.9.0-linux-x64'
const RUN = 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6'
const ID = '0b9f1c1e-2a3b-4c5d-8e9f-0123456789ab'
const TOP = ['runner.json', 'runner-state.json', 'repos.json', 'accounts.json', 'accounts.key', 'accounts.shared-key', 'hub-use.json'].flatMap(name => [name, name + TEMP])
const OWN = [
  ...TOP, 'accounts.signed-in', 'runner.lock', 'runner.lock.started', 'runner.log', 'runner.log.1', 'runner-errors.log', 'downloads', 'disconnected', 'background.pid', 'linger', 'command', 'proxy.json', 'proxy-live.json', 'proxy-check', ...HUB_LOGS,
  'bin/legan', `bin/legan${TEMP}`, 'bin/legan-setup', 'runtime/node-v24.1.0-linux-x64/bin/node', 'runner/0.1.0/cli.mjs', 'runner/0.2.0/test/a.mjs', 'runner/0.3.0.part/cli.mjs', 'runner/failures',
  'runner-left/run_1.json', `runner-left/run_1.json${TEMP}`, `runner-runs/${RUN}.jsonl`, `runner-runs/${RUN}.jsonl${TEMP}`, 'sources/list.json', `sources/list.json${TEMP}`, 'sources/run-a1B2c3/key', 'sources/run-a1B2c3/settings.json', 'sources/run-a1B2c3/agent', `proxy-sessions/${ID}.json`, 'hub-sessions/12-0123456789abcdef/settings.json', '.setup.a1B2c3/node.tar.gz',
  'grok/checked.json', 'grok/refused.json', `grok/runs/12-${ID}/config.toml`, `grok/conversations/${ID}/sessions/a/chat_history.jsonl`, `grok/conversations/${ID}/config.toml`,
  ...HUB_FILES.map(name => `hub/${name}`),
]
const OTHERS = [
  'letter.txt', 'my-runner.json', 'old.hub.log', 'sources/walk-a1B2c3/key', 'sources/run-photo/key', 'sources/run-holiday/key', 'runner.txt', 'runner-notes.tmp', 'accounts.json.old', '.setup.notes/a.txt', '.profile', 'node.txt', 'bin/tool', 'bin/legan-tool', 'runtime/notes.txt', 'runtime/node-v24/bin/node', 'runtime/python/a', 'runner/notes.txt', 'runner/shoes/a', 'runner/1.0/a', 'runner/1.2.3-mine/a', 'runner/.hidden',
  'runner-left/notes.txt', 'runner-runs/morning.jsonl', 'sources/book.txt', 'sources/run-notes/a', 'sources/run-mixed0/key', 'sources/run-mixed0/notes.txt', 'sources/run-photos/key.txt', 'sources/list.json.old', 'proxy-sessions/list.json', 'hub-sessions/12-friends/a', ...BESIDE_THE_LOGS, ...BESIDE_A_HUB.map(name => `hub/${name}`), 'grok/auth.json', 'grok/runs/notes.txt', 'grok/used/notes', 'grok/conversations/holiday/sessions/a', 'tasks/list.txt', 'work/letter.txt', 'unsent/draft.txt',
]
const put = (folder, names) => { for (const name of names) { mkdirSync(dirname(join(folder, name)), { recursive: true }); writeFileSync(join(folder, name), name) } }
const walk = folder => readdirSync(folder, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(join(folder, entry.name)) : [join(folder, entry.name)])
const filesIn = folder => walk(folder).map(path => relative(folder, path)).sort()
const same = (folder, names) => { for (const name of names) assert.equal(readFileSync(join(folder, name), 'utf8'), name) }
function asInstalled(folder) {
  put(folder, OWN)
  for (const name of ['checked', 'refused']) writeFileSync(join(folder, `grok/${name}.json`), '{"version":"1.0.121"}')
  symlinkSync(join(folder, 'runtime/node-v24.1.0-linux-x64'), join(folder, 'node'))
  symlinkSync(join(folder, 'runner/0.2.0'), join(folder, 'runner/current'))
  symlinkSync(join(folder, 'runner/0.3.0'), join(folder, `runner/current${TEMP}`))
}

const dist = mkdtempSync(join(tmpdir(), 'legan-install-dist-'))
after(() => rmSync(dist, { recursive: true, force: true }))
buildInstall(dist, { version: '0.2.0' })
const built = join(dist, 'runner/0.2.0')
const { command } = await import(pathToFileURL(join(built, 'uninstaller.mjs')).href)
const { renewLauncher } = await import(pathToFileURL(join(built, 'launcher.mjs')).href)
const commandFor = (quoted, rest = command) => Buffer.concat([Buffer.from('#!/usr/bin/env bash\nexport LEGAN_HOME='), quoted, Buffer.from(`\n${rest}`)])
function withRunner(folder) {
  const node = join(folder, 'runtime/node-v24.1.0-linux-x64/bin/node')
  rmSync(node)
  symlinkSync(process.execPath, node)
  cpSync(built, join(folder, 'runner/0.2.0'), { recursive: true })
  writeFileSync(join(folder, 'bin/legan'), commandFor(quotedByBash(folder)[0]))
}
const ROUTES = {
  'the installer': (here, env = {}) => here.main(['--uninstall'], env),
  '“legan uninstall”': (here, env = {}) => { withRunner(env.LEGAN_HOME ?? here.legan); return here.command(['uninstall'], env) },
}

for (const [route, uninstall] of Object.entries(ROUTES)) test(`an uninstall with ${route} removes every file and folder of Legan, and keeps task folders that hold files`, CI_ONLY, t => {
  const here = computer(t)
  asInstalled(here.legan)
  for (const name of ['tasks', 'unsent']) mkdirSync(join(here.legan, name))
  const { output } = uninstall(here)
  assert.match(output, /^Legan is removed from this computer\.[^]*The hub on this computer is gone too[^]*The AI addresses on this computer are gone too/m)
  assert.equal(output.match(/The hub on this computer is gone/g).length, 1)
  assert.doesNotMatch(output, /Everything else/)
  assert.equal(existsSync(here.legan), false)
  asInstalled(here.legan)
  put(here.legan, ['tasks/one/draft.md'])
  const again = uninstall(here)
  assert.equal(again.status, 0, again.output)
  assert.doesNotMatch(again.output, /Everything else/)
  assert.deepEqual(readdirSync(here.legan), ['tasks'])
  assert.deepEqual(filesIn(here.legan), ['tasks/one/draft.md'])
})

for (const [route, uninstall] of Object.entries(ROUTES)) for (const where of ['.legan', '.', 'apart', 'Dữ liệu’s “new” one']) test(`an uninstall with ${route} keeps every other file, with Legan in ${where === '.' ? 'the home folder' : where}`, CI_ONLY, t => {
  const here = computer(t)
  const folder = join(here.home, where)
  rmSync(here.legan, { recursive: true })
  asInstalled(folder)
  put(folder, OTHERS)
  mkdirSync(join(here.dir, 'far'))
  put(join(here.dir, 'far'), ['a.txt'])
  symlinkSync(join(here.dir, 'far'), join(folder, 'runner/9.9.9'))
  const { status, output } = uninstall(here, { LEGAN_HOME: folder })
  assert.equal(status, 0, output)
  assert.deepEqual(filesIn(folder), [...OTHERS, 'runner/9.9.9'].sort())
  same(folder, OTHERS)
  assert.equal(output.split('\n').filter(line => line === `Everything else in ${folder} is left as it is.`).length, 1, output)
  assert.deepEqual(filesIn(join(here.dir, 'far')), ['a.txt'])
})

test('an uninstall in these tests sees the programs of whoever runs them, and waits only while a program of Legan goes on', POSIX, async t => {
  const here = computer(t, { uid: 2 ** 30 })
  const waits = () => {
    const { status, stdout } = spawnSync('bash', ['-c', `${onlyFunctions(['legan_still_works', 'legan_work_ended'])}\nsleep() { echo wait; }\nlegan_work_ended`], { encoding: 'utf8', env: { PATH: `${here.tools}:/usr/bin:/bin`, HOME: here.home, LEGAN_HOME: here.legan } })
    return [status, stdout.split('wait').length - 1]
  }
  assert.deepEqual(waits(), [0, 0])
  const work = await running(t, join(realpathSync(here.legan), 'runner/0.2.0/keeper.mjs'), [])
  assert.deepEqual(waits(), [1, 40])
  work.kill('SIGKILL')
  await once(work, 'exit')
  assert.deepEqual(waits(), [0, 0])
})

test('an uninstall takes a folder that is written with a slash at its end', CI_ONLY, t => {
  const here = computer(t)
  asInstalled(here.legan)
  mkdirSync(join(here.home, '.local/bin'), { recursive: true })
  symlinkSync(join(here.legan, 'bin/legan'), join(here.home, '.local/bin/legan'))
  const { status, output } = here.main(['--uninstall'], { LEGAN_HOME: `${here.legan}/` })
  assert.equal(status, 0, output)
  assert.deepEqual([existsSync(here.legan), readdirSync(join(here.home, '.local/bin'))], [false, []])
})

const WAYS = { 'an uninstall': ['--uninstall'], 'an install': [], 'a restart': ['--restart'] }
const STOPS = STAND_INS.replace(/^legan_stop_service\(\).*$/m, REAL_STOP)
async function running(t, file, args) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, 'setInterval(() => {}, 1000)')
  const child = spawn(process.execPath, [file, ...args], { stdio: 'ignore', env: { ...process.env, NODE_OPTIONS: nodeOptions(WITH_ME) } })
  t.after(() => child.kill('SIGKILL'))
  await once(child, 'spawn')
  return child
}

for (const system of ['Linux', 'Darwin']) for (const [way, args] of Object.entries(WAYS)) test(`${way} on ${system} ends the runner in the background only when it is its own`, CI_ONLY, async t => {
  for (const [what, place, command, own] of [
    ['its own', 'home/.legan/runner/current/cli.mjs', ['background'], true],
    ['its own, through a link', 'a link/runner/current/cli.mjs', ['background'], true],
    ['its own, through x/../', 'home/x/../.legan/runner/current/cli.mjs', ['background'], true],
    ['a runner of another Legan', 'home/second/runner/current/cli.mjs', ['background']],
    ['a runner of another Legan, whose folder ends the same', 'copy/home/.legan/runner/current/cli.mjs', ['background']],
    ['another program', 'home/tool.mjs', ['background']],
    ['another program in its folder', 'home/.legan/tasks/tool.mjs', ['background']],
    ['another command', 'home/.legan/runner/current/cli.mjs', ['status']],
  ]) {
    const here = computer(t, { system })
    asInstalled(here.legan)
    symlinkSync(here.legan, join(here.dir, 'a link'))
    mkdirSync(join(here.home, 'x'))
    const file = `${here.dir}/${place}`
    const child = await running(t, file, command)
    writeFileSync(join(here.legan, 'background.pid'), String(child.pid))
    writeFileSync(`${join(here.dir, 'calls')}.signals`, '')
    const { status, output } = here.main(args, {}, STOPS)
    assert.equal(status, 0, output)
    assert.equal(readFileSync(`${join(here.dir, 'calls')}.signals`, 'utf8'), own ? `${child.pid}\n` : '', what)
    assert.equal(existsSync(join(here.legan, 'background.pid')), false, what)
  }
  const here = computer(t, { system })
  asInstalled(here.legan)
  writeFileSync(join(here.legan, 'background.pid'), '99999999')
  writeFileSync(`${join(here.dir, 'calls')}.signals`, '')
  assert.equal(here.main(args, {}, STOPS).status, 0)
  assert.equal(readFileSync(`${join(here.dir, 'calls')}.signals`, 'utf8'), '')
  assert.equal(existsSync(join(here.legan, 'background.pid')), false)
})

async function serviceOf(t, system, { written = null, edit = text => text, runs = null, goesOn = false } = {}) {
  const here = computer(t, { system })
  const at = place => join(here.dir, place)
  const [second, managers, shown, signals] = ['home/a $c 100% <d> & e', 'managers', 'shown', 'calls.signals'].map(at)
  asInstalled(here.legan)
  symlinkSync(here.legan, at('a link'))
  asInstalled(second)
  const place = name => name === 'second' ? second : at(name)
  const file = join(here.home, system === 'Linux' ? '.config/systemd/user/legan-runner.service' : 'Library/LaunchAgents/app.legan.runner.plist')
  if (written) {
    const kind = system === 'Linux' ? 'systemd' : 'launchd'
    const { status, output } = here.functions(`legan_platform; legan_paths; legan_write_${kind} "$LEGAN_HOME/node/bin/node" "$LEGAN_HOME/runner/current/cli.mjs" /usr/bin:/bin`, { LEGAN_HOME: place(written) })
    assert.equal(status, 0, output)
    writeFileSync(file, edit(readFileSync(file, 'utf8')))
  }
  const text = written && readFileSync(file, 'utf8')
  const child = runs && await running(t, join(place(runs), 'runner/current/cli.mjs'), ['service'])
  for (const path of [managers, signals]) writeFileSync(path, '')
  writeFileSync(shown, child ? String(child.pid) : '')
  const ends = `if [ -s '${shown}' ]; then kill "$(cat '${shown}')"; fi; : >'${shown}'`
  const tool = (name, body) => writeFileSync(at(`tools/${name}`), `#!/bin/bash\n${body}\n`, { mode: 0o755 })
  tool('systemctl', `case "$*" in *hub*) exit 1 ;; *show-environment*|*daemon-reload*) exit 0 ;; *MainPID*) echo "MainPID=$(cat '${shown}')"; exit 0 ;; *' stop '*) ${ends} ;; esac; echo "$*" >>'${managers}'`)
  tool('launchctl', `case "$*" in *hub*) exit 1 ;; print*) [ -s '${shown}' ] || exit 1; printf '\\tpid = %s\\n' "$(cat '${shown}')"; exit 0 ;; bootout*) ${ends} ;; esac; echo "$*" >>'${managers}'`)
  if (goesOn) tool('sleep', 'exec /bin/sleep 0.01')
  const before = filesIn(second)
  const { status, output } = here.main(['--uninstall'], {}, REAL_STOP)
  assert.equal(status, 0, output)
  assert.deepEqual([existsSync(here.legan) && readdirSync(here.legan), filesIn(second)], [goesOn && ['grok'], before])
  assert.equal(output.includes(`Work that Legan started may still be going on, so ${join(here.legan, 'grok')} is still there.`), goesOn, output)
  return { file, output, managers: readFileSync(managers, 'utf8'), signals: readFileSync(signals, 'utf8'), kept: existsSync(file) && readFileSync(file, 'utf8') === text }
}
const byHand = text => text.replace(/^ExecStart=.*$/m, 'ExecStart=/bin/sh -c "exec node $HOME/runner/current/cli.mjs service"').replace(/<string>.*(?=\/runner\/current)/, '<string>~')

for (const system of ['Linux', 'Darwin']) {
  test(`with two Legans on one login on ${system}, an uninstall of one leaves the service of the other`, CI_ONLY, async t => {
    for (const [what, options] of Object.entries({
      'its file and its process': { written: 'second', runs: 'second' },
      'only its file': { written: 'second' },
      'a file changed by hand, and its process': { written: 'second', edit: byHand, runs: 'second' },
      'only its process': { runs: 'second' },
      'a file of the other, and a process of this one': { written: 'second', runs: 'home/.legan', goesOn: true },
      'a file of this one, and its process': { written: 'home/.legan', runs: 'second' },
    })) {
      const { file, output, managers, signals, kept } = await serviceOf(t, system, options)
      assert.deepEqual([managers, signals, kept], ['', '', !!options.written], what)
      const named = options.written === 'second' && !options.edit
      assert.deepEqual(output.split('\n').filter(line => line.includes('in another folder')), [`The background service on this login belongs to Legan in another folder, so it stays as it is${named ? `: ${file}` : '.'}`], what)
    }
  })

  test(`an uninstall on ${system} takes its own service, however its folder is written, and one that names no folder for sure`, CI_ONLY, async t => {
    for (const [what, options] of Object.entries({
      'its file and its process': { written: 'home/.legan', runs: 'home/.legan' },
      'only its file': { written: 'home/.legan' },
      'through a link': { written: 'a link', runs: 'a link' },
      'only its file, through a link': { written: 'a link' },
      'a file changed by hand': { written: 'second', edit: byHand },
      'a file changed by hand, and its process': { written: 'home/.legan', edit: byHand, runs: 'a link' },
      'a file that names two': { written: 'second', edit: text => text.replace(/^.*runner\/current\/cli\.mjs.*$/m, '$&\n$&') },
      'an empty file': { written: 'second', edit: () => '' },
    })) {
      const { file, output, managers, signals } = await serviceOf(t, system, options)
      assert.match(managers, system === 'Linux' ? /--user stop legan-runner\.service\n--user disable legan-runner\.service/ : /bootout gui\/\d+\/app\.legan\.runner/, what)
      assert.deepEqual([existsSync(file), signals], [false, ''], what)
      assert.doesNotMatch(output, /in another folder/, what)
    }
  })
}

test('the installed command follows the same rule', CI_ONLY, t => {
  const here = computer(t)
  put(here.home, OTHERS)
  const env = { LEGAN_HOME: here.home }
  writeFileSync(join(here.home, 'runner.json'), '{}')
  assert.equal(here.main([], env).status, 0)
  assert.ok(existsSync(join(here.home, 'bin/legan-setup')))
  rmSync(here.legan, { recursive: true })
  const { status, output } = here.installed(['--uninstall'], env)
  assert.equal(status, 0, output)
  assert.deepEqual(filesIn(here.home), OTHERS.toSorted())
})

test('an uninstall leaves folders of the same names that are not Legan’s, and links to other places', CI_ONLY, t => {
  const here = computer(t)
  const names = ['bin', 'node', 'runner', 'runtime', 'hub', 'sources', 'hub-sessions', 'proxy-sessions', 'runner-runs', 'runner-left', 'tasks', 'unsent', 'hub.log', 'hub.log.1', 'hub-use.json', 'background.pid', 'runner.lock', 'runner.log'].map(name => `${name}/mine.txt`)
  put(here.home, [...names, 'runner.json'])
  const first = here.main(['--uninstall'], { LEGAN_HOME: here.home })
  assert.equal(first.status, 0, first.output)
  assert.doesNotMatch(first.output, /The hub|The AI addresses/)
  assert.deepEqual(filesIn(here.home).filter(name => !name.startsWith('.legan')), names.toSorted())
  const linked = computer(t)
  put(linked.dir, ['far/list.json', 'far/legan', ...[...HUB_FILES, ...BESIDE_A_HUB].map(name => `keys/${name}`)])
  for (const name of ['sources', 'node', 'bin']) symlinkSync(join(linked.dir, 'far'), join(linked.legan, name))
  symlinkSync(join(linked.dir, 'keys'), join(linked.legan, 'hub'))
  mkdirSync(join(linked.legan, 'runner'))
  symlinkSync(join(linked.dir, 'far'), join(linked.legan, 'runner/current'))
  const second = linked.main(['--uninstall'])
  assert.equal(second.status, 0, second.output)
  assert.deepEqual([filesIn(linked.legan), filesIn(join(linked.dir, 'far')), filesIn(join(linked.dir, 'keys'))], [['bin', 'hub', 'node', 'runner/current', 'sources'], ['legan', 'list.json'], BESIDE_A_HUB.toSorted()])
  assert.match(second.output, /The hub on this computer is gone too/)
})

test('an update clears the versions before it and nothing else', CI_ONLY, t => {
  for (const where of ['.legan', '.']) {
    const here = computer(t)
    const folder = join(here.home, where)
    rmSync(here.legan, { recursive: true })
    asInstalled(folder)
    if (where === '.') put(folder, OTHERS)
    const { status, output } = here.main([], { LEGAN_HOME: folder })
    assert.equal(status, 0, output)
    const gone = [`runner/current${TEMP}`, ...OWN.filter(name => /^(runtime|runner)\//.test(name) && !name.startsWith('runner/0.2.0/'))]
    const made = [`runtime/${NODE}/bin/node`]
    assert.deepEqual(filesIn(folder), [...OWN.filter(name => !gone.includes(name)), ...(where === '.' ? OTHERS : []), ...made, 'node', 'runner/current'].sort())
    if (where === '.') same(folder, OTHERS)
    assert.deepEqual(output.match(/^Everything else in .*$/gm) ?? [], where === '.' ? ['runtime', 'runner'].map(name => `Everything else in ${join(folder, name)} is left as it is.`) : [])
    assert.equal(readlinkSync(join(folder, 'node')), join(folder, `runtime/${NODE}`))
    assert.equal(/^\s+\S+ uninstall\s+Remove Legan from this computer$/m.test(output), where === '.legan', output)
    assert.equal(/^\s+Disconnect in Legan \(Router\)$/m.test(output), where === '.', output)
    assert.equal(/uninstall/.test(output), where === '.legan')
  }
})

test('an update leaves versions behind a link, and a folder called downloads, as they are', CI_ONLY, t => {
  const here = computer(t)
  const far = ['runtime/node-v24.1.0-linux-x64/a.txt', 'runner/0.1.0/a.txt', 'runner/failures']
  put(join(here.dir, 'far'), far)
  put(here.legan, ['downloads/song.txt'])
  for (const name of ['runtime', 'runner']) symlinkSync(join(here.dir, 'far', name), join(here.legan, name))
  const { status, output } = here.main()
  assert.equal(status, 0, output)
  same(join(here.dir, 'far'), far)
  same(here.legan, ['downloads/song.txt'])
  assert.deepEqual(readdirSync(join(here.legan, 'downloads')), ['song.txt'])
})

test('the command that a setup writes is the one that the runner writes, byte for byte', CI_ONLY, async t => {
  for (const name of ['.legan', 'My Legan', "it's $x", 'Dữ liệu']) {
    const here = computer(t)
    const folder = join(here.home, name)
    put(folder, ['runner.json'])
    const { status, output } = here.main([], { LEGAN_HOME: folder, LC_ALL: 'C.UTF-8' })
    assert.equal(status, 0, output)
    const file = join(folder, 'bin/legan')
    const setup = readFileSync(file)
    const quoted = quotedByBash(folder).find(quoted => setup.equals(commandFor(quoted)))
    assert.ok(quoted, name)
    writeFileSync(file, commandFor(quoted, EARLIER))
    const lines = []
    await renewLauncher({ home: folder }, line => lines.push(line))
    assert.deepEqual([readFileSync(file).equals(setup), lines], [true, ['bin/legan is up to date.']], name)
  }
})

function withForget(here, body) {
  asInstalled(here.legan)
  put(here.legan, [...OTHERS, 'runner/0.2.0/cli.mjs'])
  const node = join(here.legan, 'node/bin/node')
  rmSync(node)
  writeFileSync(node, `#!/bin/bash\n${body}\n`, { mode: 0o700 })
}
const COULDNT = "Couldn't tell Legan to forget this computer. Remove it in Legan (Router)."

for (const [what, takes] of Object.entries({ 'a folder': 'rm -rf "${LEGAN_HOME:?}/hub" "$LEGAN_HOME/hub.log" "$LEGAN_HOME/hub-use.json"', 'its whole folder': 'rm -rf "${LEGAN_HOME:?}"' })) test(`an uninstall tells Legan through the installed runner with a copy of runner.json in a folder of its own, and every other file stays (a runner that clears ${what})`, CI_ONLY, t => {
  const here = computer(t)
  withForget(here, `[ "$2" = forget ] || exit 1
cat "$LEGAN_HOME/runner.json" >"$CALLS"
echo >>"$CALLS"
ls -A "$LEGAN_HOME" >>"$CALLS"
ls -ld "$LEGAN_HOME" "$LEGAN_HOME/runner.json" | cut -c1-10 >>"$CALLS"
env | grep -v '^_=' | grep -F '${here.legan}' | grep -v '^LEGAN_HOME=${here.legan}/.setup.[A-Za-z0-9]*$' >>"$CALLS"
${takes}
echo 'Legan no longer lists this computer.'`)
  const { status, stdout } = here.main(['--uninstall'])
  assert.equal(status, 0)
  assert.equal(here.calls(), 'runner.json\nrunner.json\ndrwx------\n-rw-------\n')
  assert.deepEqual(filesIn(here.legan), OTHERS.toSorted())
  same(here.legan, OTHERS)
  assert.equal(stdout.match(/Legan no longer lists this computer\./g).length, 1)
  assert.doesNotMatch(stdout, /Couldn't tell/)
})

test('an uninstall goes on when Legan could not be told, says so once, and leaves no copy of runner.json', CI_ONLY, t => {
  const own = "Couldn't tell Legan to forget this computer (made up). Remove it in Legan (Router)."
  for (const [what, body, said] of [
    ['it fails', 'exit 1', COULDNT], ['it is ended', 'kill -9 $$', COULDNT], ['it stops after another line', 'echo hello; exit 1', COULDNT],
    ['it says so itself', `echo "${own}"`, own], ['it says so itself and fails', `echo "${own}"; exit 1`, own], ['it can’t start', null, COULDNT],
  ]) {
    const here = computer(t)
    withForget(here, body ?? 'exit 0')
    if (body === null) rmSync(join(here.legan, 'node'))
    const { status, stdout } = here.main(['--uninstall'])
    assert.equal(status, 0, what)
    assert.deepEqual(stdout.match(/^Couldn't tell .*$/gm), [said], what)
    assert.match(stdout, /^Legan is removed from this computer\./m)
    assert.deepEqual(filesIn(here.legan), OTHERS.toSorted(), what)
  }
})

test('an uninstall that is ended while the runner tells Legan leaves no copy of runner.json', CI_ONLY, t => {
  for (const signal of ['INT', 'TERM']) {
    const here = computer(t)
    withForget(here, `[ "$2" = forget ] || exit 0; ls -A "$LEGAN_HOME" >"$CALLS"; kill -${signal} "$(cat "$CALLS.shell")" $$; sleep 1`)
    const { status } = here.main(['--uninstall'])
    assert.notEqual(status, 0, signal)
    assert.equal(here.calls(), 'runner.json\n', signal)
    assert.deepEqual(readdirSync(here.legan).filter(name => name.startsWith('.setup')).sort(), ['.setup.a1B2c3', '.setup.notes'], signal)
    assert.ok(existsSync(join(here.legan, 'runner.json')), signal)
  }
})

test('“legan uninstall” has its whole script before it removes anything', CI_ONLY, t => {
  const here = computer(t)
  asInstalled(here.legan)
  withRunner(here.legan)
  const node = join(here.legan, 'node/bin/node')
  rmSync(node)
  writeFileSync(node, `#!/bin/sh\n[ "$2" = uninstaller ] || exit 1\n'${process.execPath}' "$@"\nstatus=$?\nsleep 0.5\n[ -f "$1" ] && [ -f "$LEGAN_HOME/bin/legan" ] && [ -f "$LEGAN_HOME/runner.json" ] && echo 'all there' >>"$CALLS"\nexit $status\n`, { mode: 0o700 })
  const { status, output } = here.command(['uninstall'])
  assert.equal(status, 0, output)
  assert.match(here.calls(), /^all there$/m)
  assert.equal(existsSync(here.legan), false)
})

test('“legan uninstall” removes nothing and asks for the install command when its runner does not answer', CI_ONLY, t => {
  const whole = readFileSync(join(built, 'uninstaller.mjs'), 'utf8')
  const program = (text, mode = 0o700) => (legan, node) => { rmSync(node); writeFileSync(node, text, { mode }) }
  const uninstaller = text => legan => writeFileSync(join(legan, 'runner/0.2.0/uninstaller.mjs'), text)
  const cases = {
    'no node': (legan, node) => rmSync(node),
    'no link to node': legan => rmSync(join(legan, 'node')),
    'a node that may not start': program('x', 0o600),
    'a node that stops': program('#!/bin/sh\nexit 1\n'),
    'a node that says nothing': program('#!/bin/sh\n'),
    'a node that says something else': program('#!/bin/sh\necho 0.2.0\n'),
    'no runner': legan => rmSync(join(legan, 'runner/current')),
    'no uninstaller': legan => rmSync(join(legan, 'runner/0.2.0/uninstaller.mjs')),
    'a runner from before that command': legan => {
      const cli = join(legan, 'runner/0.2.0/cli.mjs')
      const lines = readFileSync(cli, 'utf8').split('\n')
      const before = lines.filter(line => !line.includes("command === 'uninstaller'"))
      assert.equal(before.length, lines.length - 1)
      writeFileSync(cli, before.join('\n'))
      rmSync(join(legan, 'runner/0.2.0/uninstaller.mjs'))
    },
    'half a file': uninstaller(whole.slice(0, whole.length / 2)),
    'a script without its last line': uninstaller(whole.replace(/\\nlegan_main \\"\$@\\""\n$/, '"\n')),
  }
  assert.ok(whole.endsWith('\\nlegan_main \\"$@\\""\n'))
  for (const [what, breaks] of Object.entries(cases)) {
    const here = computer(t)
    asInstalled(here.legan)
    withRunner(here.legan)
    put(here.legan, OTHERS)
    breaks(here.legan, join(here.legan, 'node/bin/node'))
    const before = filesIn(here.legan)
    const { status, stdout, stderr } = here.command(['uninstall'])
    assert.deepEqual([status, stdout], [1, ''], what)
    assert.equal(stderr, `Legan needs its runner to remove itself, and the runner in ${here.legan} does not answer. Nothing was removed. Run the install command from Legan (Router) again, then run this command again.\n`, what)
    assert.deepEqual(filesIn(here.legan), before, what)
    assert.equal(here.calls(), '', what)
  }
})

test('a first install asks for a folder of its own, and changes nothing before that', CI_ONLY, t => {
  const here = computer(t)
  rmSync(here.legan, { recursive: true })
  const at = path => join(here.dir, path)
  symlinkSync(here.home, at('to-home'))
  for (const [name, place] of Object.entries({ one: 'bin/tool', two: 'letter.txt', three: 'tasks.txt', four: 'node/bin/node', five: 'runner/1.0.0', six: 'hub/notes.txt', seven: 'sources/book/a' })) put(at(`home/with/${name}`), [place])
  symlinkSync(at('home/with'), at('to-with'))
  for (const [place, said] of [
    ['home', 'your home folder'], ['to-home', 'your home folder'], ...['one', 'two', 'three', 'four', 'five', 'six', 'seven'].map(name => [`home/with/${name}`, 'a folder that already has other files in it']), ['to-with/two', 'a folder that already has other files in it'],
  ]) {
    const folder = at(place)
    chmodSync(folder, 0o755)
    const before = readdirSync(here.dir, { recursive: true }).sort()
    const { status, stderr } = here.main(['A-CODE'], { LEGAN_HOME: folder })
    assert.equal(status, 1, place)
    assert.equal(stderr.trim(), `LEGAN_HOME on this computer is set to ${said} (${folder}). Legan needs a folder of its own, so nothing was installed. Set LEGAN_HOME to a new folder, then run a fresh command from Add computer in Legan (Router) in the same terminal.`)
    assert.deepEqual([readdirSync(here.dir, { recursive: true }).sort(), statSync(folder).mode & 0o777], [before, 0o755], place)
  }
  assert.equal(here.calls(), '')
})

test('a first install takes a new or empty folder, and what an uninstall or a setup that stopped leaves', CI_ONLY, t => {
  const kinds = {
    new: [], deep: [], empty: [], 'with a.space': [], finder: ['.DS_Store', 'bin/.DS_Store'],
    uninstalled: ['tasks/one/a.md', 'unsent/run_1.txt', 'work/run_1/code/a.js'],
    stopped: ['.setup.a1B2c3/node.tar.gz', `runtime/${NODE}/bin/node`, 'runner/0.2.0/cli.mjs', 'runner.log', 'accounts.key'],
    whole: OWN.filter(name => name !== 'runner.json'),
  }
  for (const [name, files] of Object.entries(kinds)) {
    const here = computer(t)
    const folder = join(here.home, name === 'deep' ? 'a/b/c' : name)
    if (name === 'empty') mkdirSync(folder)
    put(folder.replace(/\/a\/b\/c$/, ''), files)
    const { status, output } = here.main(['A-CODE'], { LEGAN_HOME: folder })
    assert.equal(status, 0, `${name}: ${output}`)
    same(folder, files.filter(file => /^(tasks|unsent|work)\//.test(file)))
    assert.ok(output.includes('uninstall'), name)
  }
  const usual = computer(t)
  rmSync(join(usual.legan, 'runner.json'))
  put(usual.legan, ['notes.txt'])
  assert.equal(usual.main(['A-CODE']).status, 0, 'the usual folder stays as it was')
  same(usual.legan, ['notes.txt'])
})

test('the place of the folder is read through links, in any case of its letters on a Mac, and around system folders', POSIX, t => {
  const here = computer(t)
  const dir = realpathSync(here.dir)
  symlinkSync(here.home, join(here.dir, 'link'))
  mkdirSync(join(here.dir, 'far/deep'), { recursive: true })
  symlinkSync(join(here.dir, 'far/deep'), join(here.home, 'away'))
  const decides = onlyFunctions(['legan_wrong_place', 'legan_resolve', 'legan_holds'])
  const tools = join(here.dir, 'only-tr')
  mkdirSync(tools)
  symlinkSync('/usr/bin/tr', join(tools, 'tr'))
  const place = (folder, system = 'linux') => {
    const { status, stdout, stderr } = spawnSync('/bin/bash', ['-c', `set -Eeuo pipefail\nLEGAN_OS=${system}\n${decides}\nlegan_wrong_place`], { encoding: 'utf8', cwd: here.home, env: { PATH: tools, HOME: here.home, LEGAN_HOME: folder } })
    assert.equal(status, 0, stderr)
    return stdout
  }
  const [HOME, ABOVE, SYSTEM] = ['your home folder', 'a folder that holds your home folder', 'a system folder, or to a folder that holds one']
  for (const [folder, said] of [['/', SYSTEM], ['/usr', SYSTEM], ['/etc', SYSTEM], ['/usr/local/legan', ''], [dir, ABOVE], [join(dir, 'home'), HOME], [join(dir, 'link'), HOME], [join(dir, 'link/new/one'), ''], [join(dir, 'home/.legan'), ''], [join(dir, 'home-two'), '']]) assert.equal(place(folder), said, folder)
  for (const [folder, said] of [
    [`${dir}/home/x/..`, HOME], [`${dir}/home/x/y/../..`, HOME], [`${dir}/home/x/../y/..`, HOME], [`${dir}/home/x/../..`, ABOVE], [`${dir}/home/x/./../`, HOME], [`${dir}/x/../home`, HOME], [`${dir}/x/../link`, HOME], [`${dir}/home/x/../.legan`, ''], [`${dir}/x/../home/.legan`, ''],
    [`${dir}/home/away/..`, ''], [`${dir}/home/away/../..`, ABOVE], [`${dir}/home/away/../../home`, HOME], ['/../..', SYSTEM], ['/../usr', SYSTEM], ['/x/../usr', SYSTEM],
    ['.', HOME], ['x/..', HOME], ['..', ABOVE], ['.legan', ''], ['x/../.legan', ''],
  ]) assert.equal(place(folder), said, folder)
  if (process.platform === 'linux') assert.equal(place(join(dir, 'HOME')), '')
  assert.equal(place(join(dir, 'HOME'), 'darwin'), HOME)
})
