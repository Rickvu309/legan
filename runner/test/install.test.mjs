import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const POSIX = { skip: process.platform === 'win32' && 'the installer for Windows is another one' }
const SOURCE = readFileSync(new URL('../install/install.sh', import.meta.url), 'utf8').replace('@@NODE_CASES@@', '').replace(/legan_main "\$@"\s*$/, '')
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
  const main = (args = [], env = {}) => {
    const { status, stdout, stderr } = spawnSync('bash', ['-c', `${SOURCE}${STAND_INS}legan_main "$@"`, '-', ...args], { encoding: 'utf8', env: { PATH: `${tools}:/usr/bin:/bin`, HOME: home, CALLS: calls, TMPDIR: dir, ...(sudoUser && { SUDO_USER: sudoUser }), ...env } })
    return { status, output: stdout + stderr, stdout, stderr }
  }
  return { main, legan, calls: () => readFileSync(calls, 'utf8'), linger: value => writeFileSync(state, value), state: () => readFileSync(state, 'utf8') }
}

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
