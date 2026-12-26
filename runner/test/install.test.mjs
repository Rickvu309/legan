import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import test from 'node:test'

const POSIX = { skip: process.platform === 'win32' && 'the installer for Windows is another one' }
const MAY_NAME_MAIN = [/^legan_main\(\) \{$/m, /^ {4}printf 'legan_main "\$@"\\n'$/m]
function withoutItsStart(script) {
  const cut = script.replace(/legan_main "\$@"\s*$/, '')
  assert.ok(!MAY_NAME_MAIN.reduce((text, known) => text.replace(known, ''), cut).includes('legan_main'), 'the installer is read here without the line that starts it')
  return cut
}
const SOURCE = withoutItsStart(readFileSync(new URL('../install/install.sh', import.meta.url), 'utf8').replace('@@NODE_CASES@@', '').replace('@@NODE_VERSION@@', '24.9.0').replace('@@RUNNER_VERSION@@', '0.2.0'))
const STAND_INS = `
legan_install_node() { mkdir -p "$LEGAN_HOME/runtime/node-v$LEGAN_NODE_VERSION-$LEGAN_OS-$LEGAN_ARCH/bin"; printf '#!/bin/sh\\nexit \${NODE_SAYS:-0}\\n' >"$LEGAN_HOME/runtime/node-v$LEGAN_NODE_VERSION-$LEGAN_OS-$LEGAN_ARCH/bin/node"; chmod 700 "$LEGAN_HOME/runtime/node-v$LEGAN_NODE_VERSION-$LEGAN_OS-$LEGAN_ARCH/bin/node"; }
legan_install_runner() { mkdir -p "$LEGAN_HOME/runner"; }
legan_stop_service() { :; }
legan_start_service() { echo "start $LEGAN_SERVICE" >>"$CALLS"; if [ -n "\${STAYS_OFF:-}" ]; then : >"$LEGAN_HOME/disconnected"; return 0; fi; printf '%s' "$$" >"$LEGAN_HOME/runner.lock"; }
`

function computer(t, { system = 'Linux', uid = 1000, manager = true, linger = 'no', allowed = true, sudoUser = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-install-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const [tools, home, calls, state] = ['tools', 'home', 'calls', 'linger'].map(name => join(dir, name))
  const legan = join(home, '.legan')
  mkdirSync(tools)
  mkdirSync(legan, { recursive: true })
  writeFileSync(join(legan, 'runner.json'), '{}')
  writeFileSync(calls, '')
  if (linger) writeFileSync(state, linger)
  const tool = (name, body) => writeFileSync(join(tools, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 })
  tool('uname', `case "$1" in -m) echo x86_64 ;; *) echo ${system} ;; esac`)
  tool('getconf', 'echo "glibc 2.39"')
  tool('sysctl', 'exit 1')
  tool('id', `case "$1" in -un) echo ada ;; *) echo ${uid} ;; esac`)
  for (const name of ['sudo', 'su', 'useradd', 'adduser', 'launchctl']) tool(name, `echo "${name} $*" >>'${calls}'; exit 1`)
  tool('systemctl', manager ? 'exit 0' : 'exit 1')
  tool('loginctl', `echo "loginctl $*" >>'${calls}'
[ -s '${state}' ] || { echo 'User ID 1000 is not logged in or lingering' >&2; exit 1; }
case "$*" in
  'show-user 1000 --property=Linger') echo "Linger=$(cat '${state}')" ;;
  '--no-ask-password enable-linger ada') ${allowed ? `printf yes >'${state}'` : `echo 'Could not enable linger: Access denied' >&2; exit 1`} ;;
  *) exit 2 ;;
esac`)
  const inside = path => !!path && resolve(path) === path && path.startsWith(`${dir}/`) && dir.startsWith(`${tmpdir()}/`)
  const start = (command, args, env) => {
    assert.ok([env.HOME ?? home, env.LEGAN_HOME ?? legan].every(inside), 'only a made-up home in its own temp folder')
    const { status, stdout, stderr } = spawnSync('bash', [...command, ...args], { encoding: 'utf8', env: { PATH: `${tools}:/usr/bin:/bin`, HOME: home, LEGAN_HOME: legan, CALLS: calls, TMPDIR: dir, ...(sudoUser && { SUDO_USER: sudoUser }), ...env } })
    return { status, output: stdout + stderr, stdout, stderr }
  }
  const main = (args = [], env = {}) => start(['-c', `${SOURCE}${STAND_INS}legan_main "$@"`, '-'], args, env)
  const installed = (args, env = {}) => start([join(env.LEGAN_HOME ?? legan, 'bin/legan-setup')], args, env)
  return { dir, home, main, installed, legan, calls: () => readFileSync(calls, 'utf8'), linger: value => writeFileSync(state, value), state: () => readFileSync(state, 'utf8') }
}

test('the tests here only read an installer that does not start by itself', () => {
  const functions = `legan_main() {\n  echo\n}\nlegan_write_launcher() {\n    printf 'legan_main "$@"\\n'\n}\n`
  assert.equal(withoutItsStart(`${functions}legan_main "$@"\n`), functions)
  for (const start of ['legan_main "$@" || exit 1', 'legan_main', 'legan_main $@', "legan_main '$@'", '(legan_main "$@")', 'if legan_main "$@"; then :; fi', '  legan_main "$@" # last', 'legan_main "${@}"', 'exec bash -c legan_main', 'legan_main "$@"\nlegan_main "$@"', 'legan_main "$@"\nexit 0', `    printf 'legan_main "$@"\\n'\nlegan_main`, 'legan_main() { :; }; legan_main']) assert.throws(() => withoutItsStart(`${functions}${start}\n`), /without the line that starts it/, start)
})

const lastLine = output => output.trim().split('\n').at(-1)
const REFUSED = 'When you log out of this computer, Legan stops and this computer goes offline. To keep it online, run: sudo loginctl enable-linger ada'

test('an install on Linux keeps Legan on after logout, without a password and without sudo, once the service has started', POSIX, t => {
  const here = computer(t)
  const { status, output } = here.main()
  assert.equal(status, 0, output)
  assert.equal(here.state(), 'yes')
  assert.match(here.calls(), /^start systemd\nloginctl show-user/)
  assert.doesNotMatch(here.calls(), /^sudo/m)
  assert.match(output, /keeps running after you log out.*all its services keep running, not only Legan\. To turn it off, run: loginctl disable-linger ada$/m)
  assert.doesNotMatch(output, /sudo loginctl/)
})

test('an install that may not do that still succeeds, and its last line says what happens at logout and what to run', POSIX, t => {
  const here = computer(t, { allowed: false })
  const { status, stdout, output } = here.main()
  assert.equal(status, 0, output)
  assert.equal(lastLine(stdout), REFUSED)
  assert.doesNotMatch(output, /Access denied|Setup stopped|keeps running after you log out/)
  assert.doesNotMatch(here.calls(), /^sudo/m)
  assert.equal(lastLine(here.main([], { NODE_SAYS: '2' }).stdout), REFUSED, 'also when no agent is ready yet')
})

test('an install where Legan did not start leaves the setting alone', POSIX, t => {
  const here = computer(t)
  const { status, output } = here.main([], { STAYS_OFF: '1' })
  assert.equal(status, 1, output)
  assert.match(here.calls(), /^start systemd$/m)
  assert.equal(here.state(), 'no')
  assert.doesNotMatch(here.calls(), /loginctl/)
  assert.doesNotMatch(output, /log out|linger/)
})

test('a person who turned off what Legan turned on is not overruled by the next install, which says how to turn it on again', POSIX, t => {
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
  test(`an install ${where} changes nothing and says nothing new`, POSIX, t => {
    const here = computer(t, options)
    const { status, output } = here.main()
    assert.equal(status, 0, output)
    assert.doesNotMatch(here.calls(), /enable-linger/)
    assert.doesNotMatch(output, /log out|linger/)
    assert.equal(existsSync(join(here.legan, 'linger')), false)
  })
}

test('an uninstall leaves it on and says so whenever it is on, and names Legan only where Legan turned it on', POSIX, t => {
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

test('run as root, it says how to make a normal user, and to log in as that user', POSIX, t => {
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

test('run with sudo or as root on a Mac, it says to leave sudo out', POSIX, t => {
  for (const options of [{ uid: 0, sudoUser: 'ada' }, { uid: 0, system: 'Darwin' }]) {
    const { status, stderr } = computer(t, options).main()
    assert.equal(status, 1)
    assert.match(stderr, /Run the command again without sudo, in your own terminal/)
    assert.doesNotMatch(stderr, /adduser/)
  }
})

const TEMP = '.123.tmp'
const NODE = 'node-v24.9.0-linux-x64'
const RUN = 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6'
const ID = '0b9f1c1e-2a3b-4c5d-8e9f-0123456789ab'
const TOP = ['runner.json', 'runner-state.json', 'repos.json', 'accounts.json', 'accounts.key', 'accounts.shared-key', 'hub-use.json'].flatMap(name => [name, name + TEMP])
const OWN = [
  ...TOP, 'accounts.signed-in', 'runner.lock', 'runner.lock.started', 'runner.log', 'runner.log.1', 'runner-errors.log', 'downloads', 'disconnected', 'background.pid', 'linger', 'command', 'proxy.json', 'proxy-live.json', 'proxy-check', 'hub.log', 'hub.log.1',
  'bin/legan', 'bin/legan-setup', 'runtime/node-v24.1.0-linux-x64/bin/node', 'runner/0.1.0/cli.mjs', 'runner/0.2.0/test/a.mjs', 'runner/0.3.0.part/cli.mjs', 'runner/failures',
  `runner-runs/${RUN}.jsonl`, `runner-runs/${RUN}.jsonl${TEMP}`, 'sources/list.json', `sources/list.json${TEMP}`, 'sources/run-a1B2c3/key', 'sources/run-a1B2c3/settings.json', 'sources/run-a1B2c3/agent', `proxy-sessions/${ID}.json`, 'hub-sessions/12-0123456789abcdef/settings.json', '.setup.a1B2c3/node.tar.gz',
  ...['hub', 'accounts', 'callers', 'joined', 'forgotten', 'live', 'background', 'seen', 'usage-sent', 'usage/ledger', 'usage/days/2026-12-24'].flatMap(name => [`hub/${name}.json`, `hub/${name}.json${TEMP}`]), 'hub/errors.log', 'hub/usage/records/2026-12-24.jsonl',
]
const OTHERS = [
  'letter.txt', 'runner.txt', 'runner-notes.tmp', 'accounts.json.old', '.setup.notes/a.txt', '.profile', 'node.txt', 'bin/tool', 'bin/legan-tool', 'runtime/notes.txt', 'runtime/node-v24/bin/node', 'runtime/python/a', 'runner/notes.txt', 'runner/shoes/a', 'runner/1.0/a', 'runner/1.2.3-mine/a', 'runner/.hidden',
  'runner-runs/morning.jsonl', 'sources/book.txt', 'sources/run-notes/a', 'sources/run-mixed0/key', 'sources/run-mixed0/notes.txt', 'sources/run-photos/key.txt', 'sources/list.json.old', 'proxy-sessions/list.json', 'hub-sessions/12-friends/a', 'hub/notes.txt', 'hub/accounts.json.old', 'hub/photos/hub.json', 'hub/usage/notes.txt', 'hub/usage/days/plan.json', 'hub/usage/records/song.jsonl', 'tasks/list.txt', 'work/letter.txt', 'unsent/draft.txt',
]
const put = (folder, names) => { for (const name of names) { mkdirSync(dirname(join(folder, name)), { recursive: true }); writeFileSync(join(folder, name), name) } }
const walk = folder => readdirSync(folder, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(join(folder, entry.name)) : [join(folder, entry.name)])
const filesIn = folder => walk(folder).map(path => relative(folder, path)).sort()
const same = (folder, names) => { for (const name of names) assert.equal(readFileSync(join(folder, name), 'utf8'), name) }
function asInstalled(folder) {
  put(folder, OWN)
  symlinkSync(join(folder, 'runtime/node-v24.1.0-linux-x64'), join(folder, 'node'))
  symlinkSync(join(folder, 'runner/0.2.0'), join(folder, 'runner/current'))
  symlinkSync(join(folder, 'runner/0.3.0'), join(folder, `runner/current${TEMP}`))
}

test('an uninstall removes every file and folder of Legan, and keeps task folders that hold files', POSIX, t => {
  const here = computer(t)
  asInstalled(here.legan)
  for (const name of ['tasks', 'unsent']) mkdirSync(join(here.legan, name))
  const { output } = here.main(['--uninstall'])
  assert.match(output, /^Legan is removed from this computer\.[^]*The hub on this computer is gone too[^]*The AI addresses on this computer are gone too/)
  assert.doesNotMatch(output, /Everything else/)
  assert.equal(existsSync(here.legan), false)
  asInstalled(here.legan)
  put(here.legan, ['tasks/one/draft.md'])
  const again = here.main(['--uninstall'])
  assert.equal(again.status, 0, again.output)
  assert.doesNotMatch(again.output, /Everything else/)
  assert.deepEqual(readdirSync(here.legan), ['tasks'])
  assert.deepEqual(filesIn(here.legan), ['tasks/one/draft.md'])
})

for (const where of ['.legan', '.', 'apart']) test(`an uninstall keeps every other file, with Legan in ${where === '.' ? 'the home folder' : where}`, POSIX, t => {
  const here = computer(t)
  const folder = join(here.home, where)
  rmSync(here.legan, { recursive: true })
  asInstalled(folder)
  put(folder, OTHERS)
  mkdirSync(join(here.dir, 'far'))
  put(join(here.dir, 'far'), ['a.txt'])
  symlinkSync(join(here.dir, 'far'), join(folder, 'runner/9.9.9'))
  const { status, output } = here.main(['--uninstall'], { LEGAN_HOME: folder })
  assert.equal(status, 0, output)
  assert.deepEqual(filesIn(folder), [...OTHERS, 'runner/9.9.9'].sort())
  same(folder, OTHERS)
  assert.equal(output.split('\n').filter(line => line === `Everything else in ${folder} is left as it is.`).length, 1, output)
  assert.deepEqual(filesIn(join(here.dir, 'far')), ['a.txt'])
})

test('the installed command follows the same rule', POSIX, t => {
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

test('an uninstall leaves folders of the same names that are not Legan’s, and links to other places', POSIX, t => {
  const here = computer(t)
  const names = ['bin', 'node', 'runner', 'runtime', 'hub', 'sources', 'hub-sessions', 'proxy-sessions', 'runner-runs', 'tasks', 'unsent', 'hub.log', 'hub.log.1', 'hub-use.json', 'background.pid', 'runner.lock', 'runner.log'].map(name => `${name}/mine.txt`)
  put(here.home, [...names, 'runner.json'])
  const first = here.main(['--uninstall'], { LEGAN_HOME: here.home })
  assert.equal(first.status, 0, first.output)
  assert.doesNotMatch(first.output, /The hub|The AI addresses/)
  assert.deepEqual(filesIn(here.home).filter(name => !name.startsWith('.legan')), names.toSorted())
  const linked = computer(t)
  put(linked.dir, ['far/list.json', 'far/legan', 'keys/hub.json', 'keys/accounts.json', 'keys/notes.txt'])
  for (const name of ['sources', 'node', 'bin']) symlinkSync(join(linked.dir, 'far'), join(linked.legan, name))
  symlinkSync(join(linked.dir, 'keys'), join(linked.legan, 'hub'))
  const second = linked.main(['--uninstall'])
  assert.equal(second.status, 0, second.output)
  assert.deepEqual([filesIn(linked.legan), filesIn(join(linked.dir, 'far')), filesIn(join(linked.dir, 'keys'))], [['bin', 'hub', 'node', 'sources'], ['legan', 'list.json'], ['notes.txt']])
  assert.match(second.output, /The hub on this computer is gone too/)
})

test('an update clears the versions before it and nothing else', POSIX, t => {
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
    assert.equal(/To remove Legan from this computer, run: .*uninstall$/m.test(output), where === '.legan', output)
    assert.equal(/To disconnect this computer, remove it in Legan \(Router\)\.$/m.test(output), where === '.', output)
    assert.equal(/uninstall/.test(output), where === '.legan')
  }
})

test('a first install asks for a folder of its own, and changes nothing before that', POSIX, t => {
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

test('a first install takes a new or empty folder, and what an uninstall or a setup that stopped leaves', POSIX, t => {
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
  const place = (folder, system = 'linux') => {
    const { status, stdout, stderr } = spawnSync('bash', ['-c', `${SOURCE}LEGAN_OS=${system}\nlegan_wrong_place`], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: here.home, LEGAN_HOME: folder } })
    assert.equal(status, 0, stderr)
    return stdout
  }
  const [HOME, ABOVE, SYSTEM] = ['your home folder', 'a folder that holds your home folder', 'a system folder, or to a folder that holds one']
  for (const [folder, said] of [['/', SYSTEM], ['/usr', SYSTEM], ['/etc', SYSTEM], ['/usr/local/legan', ''], [dir, ABOVE], [join(dir, 'home'), HOME], [join(dir, 'link'), HOME], [join(dir, 'link/new/one'), ''], [join(dir, 'home/.legan'), ''], [join(dir, 'home-two'), '']]) assert.equal(place(folder), said, folder)
  if (process.platform === 'linux') assert.equal(place(join(dir, 'HOME')), '')
  assert.equal(place(join(dir, 'HOME'), 'darwin'), HOME)
})
