import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import os, { tmpdir, userInfo } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { startOfLiving } from '../family.mjs'
import { legan } from '../home.mjs'
import { bornAt, endLeft, hubLoop, hubServiceOf, isStill, recordOf, removeHub } from '../hub-service.mjs'
import { hubCommand, hubService } from '../hub-command.mjs'
import { hubStore } from '../hub-store.mjs'
import { removeFiles } from '../own-files.mjs'
import { installer, startMadeUp, withoutItsStart } from './installer.mjs'
import { ciOnly } from './real-processes.mjs'
import { HOURS, ownClock, within } from './clock.mjs'
import { fakeAgent } from './fake-agents.mjs'
import { BESIDE_A_HUB, BESIDE_THE_LOGS, HUB_FILES, HUB_LOGS, TEMP } from './hub-files.mjs'
import { firstOutput, WITH_ME } from './hub-provider.mjs'
import { eventually, sleep } from './harness.mjs'
import { nodeOptions } from './node-options.mjs'

const POSIX = { skip: process.platform === 'win32' && 'a hub runs on macOS and Linux' }
const CI_ONLY = ciOnly(POSIX)
const alive = pid => !!startOfLiving(pid)
const SECRETS = { ANTHROPIC_API_KEY: 'sk-planted-in-the-terminal', LEGAN_CODE: 'planted-code' }

const shows = folder => `\targuments = {\n\t\t${folder}/node/bin/node\n\t\t${folder}/runner/current/cli.mjs\n\t\thub\n`

function computer(t, { platform = 'linux', manager = true, linger = 'yes', name = 'home', installed = true, loaded: showing = () => '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hubsvc-'))
  let loaded = showing(dir)
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(join(dir, name))
  if (installed) {
    mkdirSync(join(home.home, 'runner', '1.0.0'), { recursive: true })
    symlinkSync(join(home.home, 'runner', '1.0.0'), join(home.home, 'runner', 'current'))
  }
  mkdirSync(join(dir, 'tools'))
  fakeAgent(join(dir, 'tools'), 'tailscale', '')
  const calls = []
  const launched = []
  const run = async (command, args) => {
    const line = [command, ...args].join(' ')
    if (/show-environment/.test(line)) return { failed: !manager, stdout: '' }
    if (line.startsWith('loginctl')) return { failed: false, stdout: `Linger=${linger}\n` }
    if (/ show | print /.test(line)) return { failed: !loaded, stdout: loaded }
    if (/is-active|is-enabled/.test(line)) return { failed: !loaded, stdout: '' }
    calls.push(line)
    if (!manager && command === 'systemctl') return { failed: true, stdout: '' }
    if (/restart|bootstrap/.test(line)) loaded = shows(home.home)
    if (/ stop |bootout/.test(line)) loaded = ''
    return { failed: false, stdout: '' }
  }
  const store = hubStore(home)
  const make = (env = {}) => hubServiceOf(home, store, { platform, userHome: join(dir, 'person'), run, tryMs: 1, launch: (...args) => launched.push(args), env: { PATH: `relative:${join(dir, 'tools')}:/usr/bin`, ...SECRETS, ...env } })
  const options = { platform, userHome: join(dir, 'person'), run, tryMs: 1, env: {} }
  return { dir, home, store, calls, launched, make, options, shown: () => loaded, crash: () => { loaded = '' } }
}

for (const [platform, file, started, stopped] of [
  ['linux', '.config/systemd/user/legan-hub.service', /systemctl --user restart legan-hub\.service/, /systemctl --user stop legan-hub\.service\n.*systemctl --user disable legan-hub\.service/],
  ['darwin', 'Library/LaunchAgents/app.legan.hub.plist', /launchctl bootstrap gui\/\d+ .*app\.legan\.hub\.plist/, /launchctl bootout gui\/\d+\/app\.legan\.hub/],
]) {
  test(`the service on ${platform} is one, is written again when it was edited, and goes when the hub is turned off`, POSIX, async t => {
    const here = computer(t, { platform })
    const path = join(here.dir, 'person', file)
    const service = here.make()
    assert.equal(await service.current(), false)
    await service.start()
    const text = readFileSync(path, 'utf8')
    assert.match(here.calls.join('\n'), started)
    assert.equal(await service.current(), true)
    assert.equal(await here.make({ PATH: `${join(here.dir, 'tools')}:/somewhere/else` }).current(), true)
    assert.ok(text.includes(join(here.home.home, 'node/bin/node')) && text.includes(join(here.home.home, 'runner/current/cli.mjs')))
    assert.ok(!text.includes('1.0.0'))
    assert.ok(text.includes(join(here.dir, 'tools')) && !text.includes('relative'))
    assert.ok(!text.includes('planted'))
    writeFileSync(path, text.replace('45', '5'))
    assert.equal(await here.make().current(), false)
    await here.make().start()
    assert.equal(readFileSync(path, 'utf8'), text)
    here.crash()
    assert.equal(await service.current(), false)
    await service.remove()
    assert.match(here.calls.join('\n'), stopped)
    assert.equal(existsSync(path), false)
    const before = here.calls.length
    await service.remove()
    assert.equal(here.calls.length, before)
  })
}

test('one time that systemd doesn’t answer doesn’t make a running service look like none', POSIX, async t => {
  const here = computer(t)
  await here.make().start()
  let silent = 1
  const run = async (command, args) => args.includes('show-environment') && silent-- > 0 ? { failed: true, stdout: '' } : here.options.run(command, args)
  const service = hubServiceOf(here.home, here.store, { ...here.options, env: { PATH: `${join(here.dir, 'tools')}:/usr/bin` }, run })
  assert.equal(await service.current(), false)
  assert.equal(await service.current(), true)
})

test('a home folder with odd characters is written the way each service file asks', POSIX, async t => {
  const name = 'a $c 100% <d> & e'
  const linux = computer(t, { name })
  await linux.make().start()
  const unit = readFileSync(join(linux.dir, 'person/.config/systemd/user/legan-hub.service'), 'utf8')
  assert.match(unit, /ExecStart=".*a \$c 100%% <d> & e\/node\/bin\/node" ".*a \$\$c 100%% <d> & e\/runner.*" "hub" "service"/)
  assert.match(unit, /Environment="LEGAN_HOME=.*a \$c 100%% <d> & e"/)
  const mac = computer(t, { name, platform: 'darwin' })
  await mac.make().start()
  assert.match(readFileSync(join(mac.dir, 'person/Library/LaunchAgents/app.legan.hub.plist'), 'utf8'), /a \$c 100% &lt;d&gt; &amp; e\/node/)
})

for (const [platform, file, onlyAfterAFault, notAtOnce] of [
  ['linux', '.config/systemd/user/legan-hub.service', /^Restart=on-failure$/m, /^RestartSec=5$/m],
  ['darwin', 'Library/LaunchAgents/app.legan.hub.plist', /<key>KeepAlive<\/key>\s*<dict>\s*<key>SuccessfulExit<\/key><false\/>\s*<\/dict>/, /<key>ThrottleInterval<\/key><integer>10<\/integer>/],
]) {
  test(`while a hub can’t be ended its service stays on ${platform}, and starts nothing once the hub is turned off`, POSIX, async t => {
    const here = computer(t, { platform })
    const path = join(here.dir, 'person', file)
    here.store.saveSettings({ on: true, port: 20_001 })
    await here.make().start()
    const text = readFileSync(path, 'utf8')
    let stuck = { pid: 99_999_999 }
    const options = { ...here.options, endEarlier: async () => stuck }
    await assert.rejects(removeHub(here.home, options), /can’t be ended \(process 99999999\)/)
    assert.equal(readFileSync(path, 'utf8'), text)
    assert.deepEqual([here.store.settings().on, here.calls.some(line => /disable/.test(line))], [true, false])

    const said = []
    const network = { address: () => assert.fail('a hub that is off asks for no address') }
    assert.equal(await hubCommand(here.home, ['off'], line => said.push(line), { platform, network, service: hubServiceOf(here.home, here.store, options) }), 1)
    assert.match(said.at(-1), /can’t be ended \(process 99999999\)/)
    assert.equal(readFileSync(path, 'utf8'), text)
    const lines = []
    assert.equal(await within(5000, hubService({ home: here.home, store: here.store, network, log: line => lines.push(line), lookMs: 60_000 }), 'one start by the service'), 0)
    assert.deepEqual([lines, here.store.live()], [['The hub is off.'], null])
    assert.match(text, onlyAfterAFault)
    assert.match(text, notAtOnce)

    stuck = null
    assert.equal(await hubCommand(here.home, ['off'], line => said.push(line), { platform, network, service: hubServiceOf(here.home, here.store, options) }), 0)
    assert.equal(existsSync(path), false)
  })
}

test('forgetting this computer takes the hub with it, its service, its keys and its log, and nothing else', POSIX, async t => {
  const here = computer(t)
  assert.equal(await removeHub(here.home, here.options), false)
  await here.make().start()
  here.store.saveAccounts([{ key: 'sk-made-up' }])
  here.store.saveLimit('guest_an', { tokens: null, requests: 1 })
  mkdirSync(join(here.store.folder, 'usage'))
  writeFileSync(join(here.store.folder, 'usage', 'stopped'), '')
  for (const name of ['hub.log', 'hub.log.1', 'hub.log.next', 'hub.log.lock', 'hub-use.json', 'runner.log']) writeFileSync(join(here.home.home, name), '')
  assert.equal(await removeHub(here.home, here.options), true)
  assert.match(here.calls.join('\n'), /disable legan-hub\.service/)
  assert.equal(existsSync(join(here.dir, 'person/.config/systemd/user/legan-hub.service')), false)
  assert.deepEqual(readdirSync(here.home.home).sort(), ['runner', 'runner.log'])
})

const put = (folder, names) => { for (const name of names) { mkdirSync(dirname(join(folder, name)), { recursive: true }); writeFileSync(join(folder, name), name) } }
const filesIn = folder => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => !entry.isDirectory()).map(entry => relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/')).sort()

test('removing the hub takes every file it writes and leaves no folder of it behind', POSIX, async t => {
  const here = computer(t, { installed: false })
  const top = [...HUB_LOGS, 'hub-use.json', `hub-use.json${TEMP}`]
  put(here.home.home, ['runner.log', ...top, ...HUB_FILES.map(name => `hub/${name}`)])
  assert.equal(await removeHub(here.home, here.options), true)
  assert.deepEqual(readdirSync(here.home.home), ['runner.log'])
})

test('removing the hub takes only its own files from its folder', POSIX, async t => {
  const here = computer(t, { installed: false })
  const others = [...BESIDE_THE_LOGS, ...[...BESIDE_A_HUB, 'accounts.json/letter.txt'].map(name => `hub/${name}`)]
  put(here.home.home, [...others, ...HUB_LOGS, ...HUB_FILES.filter(name => name !== 'accounts.json').map(name => `hub/${name}`)])
  assert.equal(await removeHub(here.home, here.options), true)
  assert.deepEqual(filesIn(here.home.home), others.sort())
  for (const name of others) assert.equal(readFileSync(join(here.home.home, name), 'utf8'), name)
})

test('an error while the hub is removed is not passed over', { skip: POSIX.skip || (process.getuid() === 0 && 'root may read every folder') }, async t => {
  const here = computer(t, { installed: false })
  put(here.home.home, ['hub-use.json', ...HUB_FILES.map(name => `hub/${name}`)])
  const usage = join(here.home.home, 'hub/usage')
  chmodSync(usage, 0)
  try {
    assert.throws(() => removeFiles(usage, /./), { code: 'EACCES' })
    await assert.rejects(removeHub(here.home, here.options), { code: 'EACCES' })
  } finally {
    chmodSync(usage, 0o700)
  }
  assert.deepEqual(['hub/accounts.json', 'hub-use.json'].filter(name => existsSync(join(here.home.home, name))), [], 'the keys go first')
  assert.equal(await removeHub(here.home, here.options), true)
  assert.deepEqual(readdirSync(here.home.home), [])
})

test('removing the hub from a linked folder takes its files there and keeps the link', POSIX, async t => {
  const here = computer(t, { installed: false })
  const other = join(here.dir, 'other')
  put(other, ['notes.txt', ...HUB_FILES])
  mkdirSync(here.home.home)
  symlinkSync(other, join(here.home.home, 'hub'), 'junction')
  assert.equal(await removeHub(here.home, here.options), true)
  assert.deepEqual([filesIn(other), readdirSync(here.home.home)], [['notes.txt'], ['hub']])
  const file = computer(t, { installed: false })
  put(file.home.home, ['hub'])
  assert.equal(await removeHub(file.home, file.options), false, 'there was no hub')
  assert.deepEqual(readdirSync(file.home.home), ['hub'], 'a file of that name stays')
  const folder = computer(t, { installed: false })
  put(folder.home.home, ['hub/notes.txt'])
  assert.equal(await removeHub(folder.home, folder.options), false, 'there was no hub')
  assert.deepEqual(filesIn(folder.home.home), ['hub/notes.txt'])
})

for (const system of ['linux', 'darwin']) {
  const name = 'a $c 100% <d> & e'
  const uninstall = (here, { folder = here.home.home, answers = 0, stop = 'legan_stop_hub', before = false, loaded = here.shown(), main = 0 } = {}) => {
    const now = installer()
    const older = now.replace('(shared-)?', '').replace('\n  legan_forget\n', '\n  "$LEGAN_HOME/node/bin/node" "$LEGAN_HOME/runner/current/cli.mjs" forget </dev/null || true\n')
    assert.doesNotMatch(older, /shared-/)
    const source = withoutItsStart(before ? older : now)
    const tools = mkdtempSync(join(here.dir, 'managers-'))
    const calls = join(tools, 'calls')
    writeFileSync(calls, '')
    const shown = join(tools, 'shown')
    writeFileSync(shown, loaded && main && system === 'darwin' ? `${loaded}\tpid = ${main}\n` : loaded)
    writeFileSync(join(tools, 'loginctl'), '#!/bin/bash\nexit 1\n', { mode: 0o755 })
    for (const tool of ['systemctl', 'launchctl']) writeFileSync(join(tools, tool), `#!/bin/bash\ncase "$*" in *show-environment*) exit ${answers} ;; *MainPID*) echo MainPID=${main}; exit 0 ;; print*|*' show '*) [ -s '${shown}' ] || exit 1; cat '${shown}'; exit 0 ;; *bootout*|*' stop '*) : > '${shown}' ;; esac\necho "$*" >> '${calls}'\n`, { mode: 0o755 })
    const { status, stderr, stdout } = startMadeUp(here.dir, ['-c', `${source}\nLEGAN_OS=${system}\nlegan_paths\n${stop}`], { PATH: `${tools}:/usr/bin:/bin`, HOME: join(here.dir, 'person'), LEGAN_HOME: folder })
    return { status, stderr, stdout, calls: readFileSync(calls, 'utf8') }
  }
  const place = here => join(here.dir, 'person', system === 'linux' ? '.config/systemd/user/legan-hub.service' : 'Library/LaunchAgents/app.legan.hub.plist')

  test(`the uninstaller on ${system} takes the hub service of its own Legan, with or without its file, and no other`, CI_ONLY, async t => {
    const here = computer(t, { platform: system, name })
    await here.make().start()
    const other = uninstall(here, { folder: join(here.dir, 'second') })
    assert.deepEqual([other.status, other.calls, existsSync(place(here))], [0, '', true], other.stderr)
    const own = uninstall(here)
    assert.deepEqual([own.status, existsSync(place(here))], [0, false], own.stderr)
    assert.match(own.calls, /stop legan-hub|bootout/)
    const lost = uninstall(here)
    assert.match(lost.calls, /stop legan-hub|bootout/, lost.stderr)
    const foreign = computer(t, { platform: system, loaded: dir => shows(join(dir, 'second')) })
    assert.equal(uninstall(foreign).calls, '')
    assert.equal(uninstall(computer(t, { platform: system })).calls, '')
  })

  test(`the uninstaller on ${system} removes every key file of Legan and no other file`, CI_ONLY, t => {
    const files = ['accounts.key', 'accounts.shared-key', 'accounts.key.12.tmp', 'accounts.shared-key.3456.tmp', 'accounts.json', 'accounts.signed-in', 'hub-use.json', 'hub-use.json.78.tmp']
    const others = ['accounts.key.old', 'accounts.key.a.1.tmp', 'accounts.shared-key.12.tmp.txt', 'accounts.notes.12.tmp', 'hub-use.json.a1.tmp', 'hub-use.json.12.tmp.txt', 'my-hub-use.json.12.tmp']
    for (const kept of [others, []]) {
      const here = computer(t, { platform: system, name })
      for (const file of [...files, ...kept]) writeFileSync(join(here.home.home, file), 'made-up')
      const { status, stderr } = uninstall(here, { stop: 'legan_uninstall >&2' })
      assert.equal(status, 0, stderr)
      assert.deepEqual(existsSync(here.home.home) ? readdirSync(here.home.home).sort() : [], kept.toSorted())
      assert.equal(existsSync(here.home.home), kept.length > 0)
    }
  })

  test(`an uninstaller on ${system} from before, which knows no shared key, leaves no key file either`, CI_ONLY, t => {
    const here = computer(t, { platform: system, name })
    const current = join(here.home.home, 'runner/current')
    const runtime = join(here.home.home, 'runtime/node-v24.1.0-linux-x64')
    mkdirSync(join(runtime, 'bin'), { recursive: true })
    symlinkSync(runtime, join(here.home.home, 'node'))
    symlinkSync(process.execPath, join(here.home.home, 'node/bin/node'))
    symlinkSync(fileURLToPath(new URL('../cli.mjs', import.meta.url)), join(current, 'cli.mjs'))
    here.home.writeConfig({ server: 'http://127.0.0.1:1', machineId: 'mach_1', token: 'made-up-token' })
    for (const file of ['accounts.key', 'accounts.shared-key', 'accounts.key.12.tmp', 'accounts.shared-key.12.tmp', 'hub-use.json.12.tmp']) writeFileSync(join(here.home.home, file), 'made-up')
    const { status, stderr } = uninstall(here, { stop: 'legan_uninstall >&2', before: true })
    assert.equal(status, 0, stderr)
    assert.equal(existsSync(here.home.home), false, stderr)
  })

  test(`the uninstaller on ${system} ends the hubs of its own Legan, and removes nothing while one still runs`, CI_ONLY, async t => {
    const here = computer(t, { platform: system, name })
    const cli = join(here.home.home, 'runner/current/cli.mjs')
    writeFileSync(cli, 'setInterval(() => {}, 1000)')
    const hubs = []
    for (let i = 0; i < 2; i++) {
      const child = spawn(process.execPath, [cli, 'hub', 'service'], { env: { ...process.env, NODE_OPTIONS: nodeOptions(WITH_ME) } })
      t.after(() => child.kill('SIGKILL'))
      await once(child, 'spawn')
      hubs.push(await recordOf(child.pid))
    }
    await here.make().start()
    here.store.saveAccounts([{ key: 'sk-made-up' }])
    here.store.setLive({ ...hubs[0], address: null, before: [hubs[1]] })
    writeFileSync(join(here.home.home, 'runner.json'), '{}')
    const held = uninstall(here, { stop: 'kill() { if [ "$1" = -0 ]; then builtin kill "$@"; fi; }; sleep() { :; }; legan_uninstall' })
    assert.equal(held.status, 1)
    assert.equal(held.stderr.trim(), `The hub on this computer can't be ended (process ${hubs[0].pid}), so Legan was not removed. Restart this computer, then run the command again.`)
    assert.equal(held.stdout, '')
    assert.deepEqual(['hub/accounts.json', 'hub/live.json', 'runner.json', 'runner/current/cli.mjs'].filter(file => !existsSync(join(here.home.home, file))), [])
    assert.equal(existsSync(place(here)), true, 'the service is still there to start the hub again')
    assert.doesNotMatch(held.calls, /disable/)
    const signals = join(here.dir, 'signals')
    const [one, two] = hubs.map(({ pid }) => pid)
    const bothGone = `local looks=0; while { legan_is_hub ${one} || legan_is_hub ${two}; } && [ "$looks" -lt 100 ]; do command sleep 0.05; looks=$((looks + 1)); done`
    const last = uninstall(here, { stop: `kill() { if [ "$1" = -0 ]; then builtin kill "$@"; else echo "$*" >> '${signals}'; builtin kill -9 ${one} ${two}; ${bothGone}; fi; }; legan_stop_hub` })
    assert.equal(last.status, 0, last.stderr)
    assert.equal(readFileSync(signals, 'utf8'), `${hubs[0].pid}\n`)
    assert.equal(existsSync(place(here)), false)
    const again = uninstall(here, { stop: 'legan_uninstall' })
    assert.equal(again.status, 0, again.stderr)
    assert.match(again.stdout, /The hub on this computer is gone too/)
    assert.deepEqual([hubs.some(({ pid }) => alive(pid)), existsSync(join(here.home.home, 'hub'))], [false, false])
  })

  test(`the uninstaller on ${system} ends a hub of its own Legan however its folder is written, and no hub of another`, CI_ONLY, async t => {
    const here = computer(t, { platform: system, name })
    const own = here.home.home
    const link = join(here.dir, 'a link')
    symlinkSync(own, link)
    const others = ['other', `copy${own}`, ...(system === 'linux' ? [`copy ${own}`] : [])].map(folder => `${here.dir}/${folder}`)
    for (const folder of [own, ...others]) {
      mkdirSync(join(folder, 'runner/current'), { recursive: true })
      writeFileSync(join(folder, 'runner/current/cli.mjs'), 'setInterval(() => {}, 1000)')
    }
    const hubIn = async (folder, args = ['hub', 'service']) => {
      const child = spawn(process.execPath, [`${folder}/runner/current/cli.mjs`, ...args], { env: { ...process.env, NODE_OPTIONS: nodeOptions(WITH_ME) } })
      t.after(() => child.kill('SIGKILL'))
      await once(child, 'spawn')
      return { child, record: await recordOf(child.pid) }
    }
    for (const [written, folder] of [[link, own], [`${here.dir}/x/../${name}`, own], [`${own}/`, own], [own, link], [`${here.dir}/x/../a link`, `${own}/../${name}`]]) {
      const hub = await hubIn(written, ['hub', 'background'])
      here.store.setLive({ ...hub.record, address: null })
      const { status, stderr } = uninstall(here, { folder })
      assert.equal(status, 0, stderr)
      await eventually(() => hub.child.signalCode === 'SIGTERM', `the end of the hub in ${written}`)
    }
    const kept = []
    for (const folder of others) kept.push(await hubIn(folder))
    kept.push(await hubIn(own, ['hub', 'status']), await hubIn(own, ['service']))
    here.store.setLive({ ...kept[0].record, address: null, before: kept.slice(1).map(({ record }) => record) })
    const signals = join(here.dir, 'signals')
    writeFileSync(signals, '')
    const { status, stderr } = uninstall(here, { stop: `kill() { if [ "$1" != -0 ]; then echo "$*" >> '${signals}'; fi; builtin kill "$@"; }; legan_stop_hub` })
    assert.equal(status, 0, stderr)
    assert.equal(readFileSync(signals, 'utf8'), '')
    for (const { child } of kept) assert.deepEqual([child.exitCode, child.signalCode, alive(child.pid)], [null, null, true], child.spawnargs.join(' '))
  })

  const serviceIn = async (t, folder, { others = [], edit = text => text, ...options } = {}) => {
    const here = computer(t, { platform: system, name })
    const own = here.home.home
    symlinkSync(own, join(here.dir, 'a link'))
    const at = place => place === 'its own folder' ? own : join(here.dir, place)
    for (const other of others) {
      mkdirSync(join(here.dir, other, 'runner/1.0.0'), { recursive: true })
      symlinkSync(join(here.dir, other, 'runner/1.0.0'), join(here.dir, other, 'runner/current'))
    }
    const file = place(here)
    if (folder) {
      const home = legan(at(folder))
      await hubServiceOf(home, hubStore(home), here.options).start()
      writeFileSync(file, edit(readFileSync(file, 'utf8')))
    }
    const text = folder && readFileSync(file, 'utf8')
    const run = async from => {
      const cli = join(from, 'runner/current/cli.mjs')
      writeFileSync(cli, 'setInterval(() => {}, 1000)')
      const child = spawn(process.execPath, [cli, ...options.command ?? ['hub', 'service']], { env: { ...process.env, NODE_OPTIONS: nodeOptions(WITH_ME) } })
      t.after(() => child.kill('SIGKILL'))
      await once(child, 'spawn')
      return child.pid
    }
    const main = options.runs ? await run(at(options.runs)) : 0
    const signals = join(here.dir, 'signals')
    writeFileSync(signals, '')
    const { status, stderr, stdout, calls } = uninstall(here, {
      folder: options.from ? `${here.dir}/${options.from}` : own, main, loaded: options.loaded ? shows(at(options.loaded)) : '',
      stop: `kill() { if [ "$1" != -0 ]; then echo "$*" >> '${signals}'; fi; builtin kill "$@"; }; legan_stop_hub`,
    })
    assert.equal(status, 0, stderr)
    return { stdout, stopped: /stop legan-hub|bootout/.test(calls), calls, signals: readFileSync(signals, 'utf8'), kept: existsSync(file) && readFileSync(file, 'utf8') === text, file }
  }
  const LINE = file => `The background service of a hub on this login may belong to another Legan, so it stays as it is.${file ? ` If no other Legan uses it, delete its file: ${file}` : ''}\n`
  const byHand = text => text.replace(/^ExecStart=.*$/m, 'ExecStart=/bin/sh -c "exec node $HOME/runner/current/cli.mjs hub service"').replace(/<string>.*(?=\/runner\/current)/, '<string>~')

  test(`the uninstaller on ${system} takes the hub service of its own Legan however its folder is written`, CI_ONLY, async t => {
    for (const [what, folder, options] of [
      ['a service through a link', 'a link', { loaded: 'a link', runs: 'a link' }],
      ['only its file, through a link', 'a link', {}],
      ['an uninstall through a link', 'its own folder', { from: 'a link' }],
      ['an uninstall through a folder above', 'its own folder', { from: `a link/../${name}`, loaded: 'its own folder', runs: 'its own folder' }],
      ['an uninstall through a folder that is gone', 'its own folder', { from: `x/../${name}` }],
      ['a service without its file', null, { loaded: 'a link', runs: 'a link' }],
      ['a file changed by hand, with its process', 'a link', { edit: byHand, loaded: 'a link', runs: 'a link' }],
    ]) {
      const { stdout, stopped, kept } = await serviceIn(t, folder, options)
      assert.deepEqual([stdout, stopped, kept], ['', true, false], what)
    }
  })

  test(`the uninstaller on ${system} leaves the hub service of another Legan, and says so where it can’t tell`, CI_ONLY, async t => {
    const second = `second ${name}`
    const others = [second]
    for (const [what, folder, options, unsure] of [
      ['a service of another folder', second, { loaded: second, runs: second }],
      ['only its file', second, {}],
      ['only its process', null, { loaded: second, runs: second }],
      ['a file changed by hand, with its process', second, { edit: byHand, loaded: second, runs: second }],
      ['a file changed by hand', second, { edit: byHand }, true],
      ['a file changed by hand, also when it was written for this one', 'a link', { edit: byHand, loaded: 'a link' }, true],
      ['a file that names two', 'a link', { edit: text => text.replace(/^.*runner\/current\/cli\.mjs.*$/m, '$&\n$&') }, true],
      ['a file of this one, and a process of another', 'a link', { loaded: second, runs: second }, true],
      ['a file of another, and a process of this one', second, { loaded: 'a link', runs: 'a link' }, true],
      ['no file, and a process that is no hub', null, { loaded: second, runs: second, command: ['hub', 'status'] }, true],
      ['no file and no process', null, { loaded: second }],
    ]) {
      const { stdout, calls, signals, kept, file } = await serviceIn(t, folder, { others, ...options })
      assert.deepEqual([stdout, calls, signals, kept], [unsure ? LINE(folder && file) : '', '', '', !!folder], what)
    }
  })

  test(`the uninstaller on ${system} reads the folder in a service file back only as Legan writes it`, CI_ONLY, async t => {
    const dir = computer(t, { platform: system }).dir
    const file = join(dir, 'service')
    for (const folder of ['/home/ada/.legan', '/a b', '/50%', '/50%%', '/a & b &amp; <c>', '/$HOME $$', '/a"b" "c', '/back\\slash\\\\ \\"', '/hub" "service', '/Dữ liệu']) {
      const here = computer(t, { platform: system, name: folder.slice(1).replaceAll('/', '-') })
      await here.make().start()
      const { stdout, stderr } = uninstall(here, { stop: `legan_service_folder '${place(here)}'` })
      assert.equal(stdout, here.home.home, stderr)
    }
    const here = computer(t, { platform: system })
    for (const text of ['', 'ExecStart="/n" "/a%b/runner/current/cli.mjs" "hub" "service"\n', 'ExecStart="/n" "a/runner/current/cli.mjs" "hub" "service"\n', '    <string>/a & b/runner/current/cli.mjs</string>\n', '    <string>a/runner/current/cli.mjs</string>\n']) {
      writeFileSync(file, text)
      assert.equal(uninstall(here, { stop: `legan_service_folder '${file}'` }).stdout, '', text)
    }
  })

  test(`the uninstaller on ${system} says so when it can’t reach systemd, and knows a hub only by its own two commands`, ciOnly({ skip: POSIX.skip || (system !== 'linux' && 'only systemd can be out of reach') }), async t => {
    const here = computer(t, { platform: system, name })
    await here.make().start()
    const cut = uninstall(here, { answers: 1 })
    assert.deepEqual([cut.status, cut.calls, existsSync(place(here))], [1, '', true])
    assert.match(cut.stderr, /can't reach it, so nothing was changed[^]*XDG_RUNTIME_DIR/)
    const cli = join(here.home.home, 'runner/current/cli.mjs')
    writeFileSync(cli, 'setInterval(() => {}, 1000)')
    for (const [command, known] of [['status', false], ['service', true], ['background', true]]) {
      const child = spawn(process.execPath, [cli, 'hub', command], { env: { ...process.env, NODE_OPTIONS: nodeOptions(WITH_ME) } })
      t.after(() => child.kill('SIGKILL'))
      await once(child, 'spawn')
      here.store.setLive({ pid: child.pid, started: 1, address: null })
      const { stderr } = uninstall(here, { stop: 'legan_hub_pids live >&2' })
      assert.equal(stderr, known ? `${child.pid}\n` : '', command)
    }
  })
}

test('each computer says when its hub comes back', POSIX, async t => {
  const says = options => computer(t, options).make().lasts()
  assert.match(await says({}), /by itself after a restart/)
  const own = await says({ linger: 'no' })
  assert.match(own, /stops when you log out\. /)
  assert.ok(own.endsWith(`run: sudo loginctl enable-linger ${userInfo().username}`), own)
  const mocked = t.mock.method(os, 'userInfo', () => { throw new Error('no entry') })
  syncBuiltinESMExports()
  const nameless = await says({ linger: 'no' })
  mocked.mock.restore()
  syncBuiltinESMExports()
  assert.ok(nameless.endsWith(`enable-linger ${process.getuid()}`), nameless)
  assert.match(await says({ platform: 'darwin' }), /by itself when you log in/)
  assert.match(await says({ manager: false }), /no user service manager.*hub on$/)
  assert.match(await says({ installed: false }), /isn’t installed.*hub on$/)
})

for (const platform of ['linux', 'darwin']) {
  const place = here => join(here.dir, 'person', platform === 'linux' ? '.config/systemd/user/legan-hub.service' : 'Library/LaunchAgents/app.legan.hub.plist')

  test(`a service on ${platform} that lost its file is still stopped, and nobody else’s is`, POSIX, async t => {
    const here = computer(t, { platform })
    await here.make().start()
    rmSync(place(here))
    here.calls.length = 0
    await here.make().remove()
    assert.match(here.calls.join('\n'), platform === 'linux' ? /stop legan-hub/ : /bootout/)
    const other = computer(t, { platform, loaded: dir => shows(join(dir, 'second/.legan')) })
    await other.make().remove()
    assert.deepEqual(other.calls, [])
    await assert.rejects(other.make().start(), /Another Legan on this login/)
    assert.deepEqual([other.calls, existsSync(place(other))], [[], false])
  })

  test(`the service on ${platform} of another Legan on the same login is never stopped, written over or deleted`, POSIX, async t => {
    const first = computer(t, { platform })
    await first.make().start()
    const text = readFileSync(place(first), 'utf8')
    const second = legan(join(first.dir, 'second', first.home.home))
    mkdirSync(join(second.home, 'runner', '1.0.0'), { recursive: true })
    symlinkSync(join(second.home, 'runner', '1.0.0'), join(second.home, 'runner', 'current'))
    const service = hubServiceOf(second, hubStore(second), first.options)
    first.calls.length = 0
    await assert.rejects(service.canTurnOn(), /Another Legan on this login/)
    await assert.rejects(service.start(), /Another Legan on this login/)
    await service.canTurnOff()
    await removeHub(second, first.options)
    assert.deepEqual(first.calls, [])
    assert.equal(readFileSync(place(first), 'utf8'), text)
    assert.equal(await first.make().current(), true)
    writeFileSync(place(first), '')
    first.crash()
    await service.start()
    assert.ok(readFileSync(place(first), 'utf8').includes(second.home))
  })
}

test('a terminal that can’t reach systemd changes nothing about a hub that runs there', POSIX, async t => {
  const here = computer(t, { manager: false })
  const file = join(here.dir, 'person/.config/systemd/user/legan-hub.service')
  const reached = computer(t)
  await reached.make().start()
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, readFileSync(join(reached.dir, 'person/.config/systemd/user/legan-hub.service'), 'utf8').replaceAll(reached.home.home, here.home.home))
  here.store.saveAccounts([{ key: 'sk-made-up' }])
  const service = here.make()
  for (const change of [service.canTurnOn, service.canTurnOff, service.start, service.remove, () => removeHub(here.home, here.options)]) await assert.rejects(change(), /can’t reach it, so nothing was changed.*XDG_RUNTIME_DIR=\/run\/user\/\d+/)
  assert.ok(existsSync(file) && existsSync(here.store.folder))
  assert.deepEqual([here.calls, here.launched], [[], []])
  assert.doesNotMatch(await service.lasts(), /no user service manager/)
})

test('a service that starts again is stopped by its own manager, and only what no manager holds is ended here', POSIX, async t => {
  const here = computer(t)
  await here.make().start()
  const child = spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => { console.log("ended"); process.exit() }); console.log("up"); setInterval(() => {}, 1000)'], { env: { ...process.env, NODE_OPTIONS: nodeOptions(WITH_ME) } })
  t.after(() => child.kill('SIGKILL'))
  await firstOutput(child, 'the stand-in hub to start')
  here.store.setLive({ pid: child.pid, started: await bornAt(child.pid), address: null })
  let before = null
  const { run } = here.options
  here.options.run = (command, args) => {
    if (args.includes('stop')) before = child.exitCode
    return run(command, args)
  }
  const gone = once(child, 'exit')
  await hubServiceOf(here.home, here.store, { ...here.options, env: { PATH: '/usr/bin' } }).start()
  await within(30_000, gone, 'the previous hub to exit during restart')
  assert.deepEqual([before, child.exitCode], [null, 0])
  assert.match(here.calls.join('\n'), /stop legan-hub[^]*restart legan-hub/)
})

test('without a service manager the hub gets a loop of its own, and a copy that is not installed gets a plain process', POSIX, async t => {
  const loop = computer(t, { manager: false })
  await loop.make().start()
  const [command, { env }] = loop.launched[0]
  assert.deepEqual(command.slice(-2), ['hub', 'background'])
  assert.ok(!JSON.stringify(env).includes('planted'))
  assert.equal(await loop.make().current(), false)
  const plain = computer(t, { installed: false })
  await plain.make().start()
  assert.deepEqual(plain.launched[0][0].slice(-2), ['hub', 'service'])
  assert.ok(!JSON.stringify(plain.launched[0][1]).includes('planted'))
  assert.deepEqual([...loop.calls, ...plain.calls], [])
})

test('only the process that was written down is ended, never another that has its number now', POSIX, async t => {
  const [child, other] = [1, 2].map(() => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env: { ...process.env, NODE_OPTIONS: nodeOptions(WITH_ME) } }))
  t.after(() => { for (const one of [child, other]) one.kill('SIGKILL') })
  const started = await bornAt(child.pid)
  assert.ok(Math.abs(started - Date.now() / 1000) < 60)
  await endLeft([{ pid: child.pid, started: started - 100 }, { pid: child.pid }, { pid: other.pid, started: await bornAt(other.pid) - 100 }, { pid: process.pid, started: await bornAt(process.pid) }], 100)
  assert.equal(child.exitCode ?? child.signalCode, null)
  const gone = once(child, 'exit')
  await endLeft([{ pid: child.pid, started }], 5000)
  assert.deepEqual(await within(30_000, gone, 'the recorded hub to exit'), [null, 'SIGTERM'])
  assert.deepEqual([other.exitCode, other.signalCode, alive(other.pid)], [null, null, true])
})

test('one hub knows another, whatever the clock does, also one of the version before', POSIX, async t => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env: { ...process.env, NODE_OPTIONS: nodeOptions(WITH_ME) } })
  t.after(() => child.kill('SIGKILL'))
  const { store } = computer(t)
  store.setLive({ ...await recordOf(child.pid), address: null })
  store.setLoop(await recordOf(child.pid))
  for (const record of [store.live(), store.loop()]) {
    const { pid, started, start } = record
    assert.ok(Math.abs(started - await bornAt(pid)) <= 2)
    assert.equal(await isStill(record), true)
    assert.equal(await isStill({ pid, started }), true)
    for (const off of [HOURS, -HOURS]) assert.equal(await isStill({ pid, started: started + off, start }), true)
    assert.equal(await isStill({ pid, started, start: `${start}1` }), false)
  }
})

const stubborn = async (t, onTerm) => {
  const child = spawn(process.execPath, ['-e', `process.on("SIGTERM", () => { ${onTerm} }); console.log("up"); setInterval(() => {}, 1000)`], { env: { ...process.env, NODE_OPTIONS: nodeOptions(WITH_ME) } })
  t.after(() => child.kill('SIGKILL'))
  await firstOutput(child, 'the stand-in hub to start')
  return child
}

test('a hub that was ended is gone when the wait is over', POSIX, async t => {
  for (let round = 0; round < 5; round++) {
    const child = await stubborn(t, '')
    assert.equal(await endLeft([await recordOf(child.pid)], 100), null)
    assert.equal(alive(child.pid), false)
    if (child.exitCode === null && child.signalCode === null) await within(30_000, once(child, 'exit'), 'the stopped hub to exit')
    assert.equal(child.signalCode, 'SIGKILL')
  }
})

for (const [name, ...moves] of [['ahead', HOURS], ['back', -HOURS], ['ahead and back again', HOURS, 0]]) {
  test(`the wait keeps its length, whatever the clock does (${name})`, POSIX, async t => {
    const setClock = ownClock(t)
    const jump = () => { for (const [at, to] of moves.entries()) setTimeout(() => setClock(to), 200 * (at + 1)) }
    const child = await stubborn(t, 'setTimeout(() => process.exit(), 800)')
    jump()
    assert.equal(await within(5000, endLeft([await recordOf(child.pid)]), 'the wait'), null)
    if (child.exitCode === null && child.signalCode === null) await within(30_000, once(child, 'exit'), 'the stopped hub to exit')
    assert.deepEqual([child.exitCode, child.signalCode], [0, null])
    setClock(0)
    const deaf = await stubborn(t, '')
    const from = performance.now()
    jump()
    assert.equal(await within(5000, endLeft([await recordOf(deaf.pid)], 1000), 'the wait'), null)
    assert.ok(performance.now() - from >= 1000)
    assert.equal(alive(deaf.pid), false)
  })
}

test('on macOS a process is gone only when that is sure, and is signalled only when it is sure which one it is', POSIX, async t => {
  const START = 'Fri Dec 25 00:00:00 2026'
  const ends = async (onTerm, fails, { record = { started: 1, start: START }, unborn = 'look => false' } = {}) => {
    const child = await stubborn(t, `console.log("asked"); ${onTerm}`)
    let asked = 0
    child.stdout.on('data', said => { asked += String(said).split('asked').length - 1 })
    const script = `import child from 'node:child_process'
      import { syncBuiltinESMExports } from 'node:module'
      Object.defineProperty(process, 'platform', { value: 'darwin' })
      const fails = ${fails}
      let look = 0
      child.spawnSync = () => ({ stdout: fails(++look) ? '' : '${START}' })
      const unborn = ${unborn}
      let ask = 0
      child.execFile = (file, args, options, done) => unborn(++ask) ? done(new Error('no answer'), '') : done(null, '${START}')
      syncBuiltinESMExports()
      const { endLeft } = await import(${JSON.stringify(new URL('../hub-service.mjs', import.meta.url).href)})
      const stuck = await endLeft([${JSON.stringify({ pid: child.pid, ...record })}], 1500, 500)
      let there = true
      try { process.kill(${child.pid}, 0) } catch { there = false }
      console.log(JSON.stringify({ stuck: stuck?.pid ?? null, there }))`
    const run = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] })
    const [said] = await firstOutput(run, 'the process start check to answer')
    await sleep(100)
    return { ...JSON.parse(said), asked, me: child.pid }
  }
  const slowly = 'setTimeout(() => process.exit(), 700)'
  for (const fails of ['look => look === 4', 'look => look < 4', 'look => look % 2']) {
    const { stuck, there, asked } = await ends(slowly, fails)
    assert.deepEqual([stuck, there, asked], [null, false, 1], fails)
  }
  const record = { started: Date.parse(`${START} UTC`) / 1000 }
  const [unread, never, unborn] = await Promise.all([
    ends('', 'look => look > 1'),
    ends('', 'look => true'),
    ends('', 'look => false', { record, unborn: 'ask => true' }),
  ])
  assert.deepEqual([unread.stuck, unread.there, unread.asked], [unread.me, true, 1])
  assert.deepEqual([never.stuck, never.there, never.asked], [never.me, true, 0])

  const older = await ends(slowly, 'look => false', { record, unborn: 'ask => ask < 4' })
  assert.deepEqual([older.stuck, older.there, older.asked], [null, false, 1])
  assert.deepEqual([unborn.stuck, unborn.there, unborn.asked], [unborn.me, true, 0])
  const another = await ends('', 'look => false', { record: { started: record.started - 60 } })
  assert.deepEqual([another.stuck, another.there, another.asked], [null, true, 0])
})

test('on macOS a hub writes itself down only with its start, and asks again when the system doesn’t say it', POSIX, async () => {
  const START = 'Fri Dec 25 00:00:00 2026'
  const recorded = async fails => {
    const script = `import child from 'node:child_process'
      import { syncBuiltinESMExports } from 'node:module'
      Object.defineProperty(process, 'platform', { value: 'darwin' })
      const fails = ${fails}
      let [look, ask] = [0, 0]
      child.spawnSync = () => ({ stdout: fails(++look) ? '' : '${START}' })
      child.execFile = (file, args, options, done) => fails(++ask) ? done(new Error('no answer'), '') : done(null, '${START}')
      syncBuiltinESMExports()
      const { recordOf } = await import(${JSON.stringify(new URL('../hub-service.mjs', import.meta.url).href)})
      console.log(JSON.stringify(await recordOf(process.pid).catch(error => error.message)))`
    const run = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] })
    return JSON.parse(String((await firstOutput(run, 'the process start check to answer'))[0]))
  }
  const [slow, never] = await Promise.all([recorded('look => look < 4'), recorded('look => true')])
  assert.deepEqual([slow.start, slow.started], [START, Date.parse(`${START} UTC`) / 1000])
  assert.equal(never, 'This computer doesn’t say when a program on it started.')
})

test('a start time that isn’t told in time is not known', POSIX, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-ps-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'ps'), '#!/bin/sh\nexec sleep 20\n', { mode: 0o755 })
  const script = `Object.defineProperty(process, 'platform', { value: 'darwin' })
    const { bornAt } = await import(${JSON.stringify(new URL('../hub-service.mjs', import.meta.url).href)})
    console.log(JSON.stringify(await bornAt(${process.pid})))`
  const run = spawn(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => run.kill('SIGKILL'))
  const [said] = await firstOutput(run, 'the start time check to answer', 10_000)
  assert.equal(String(said), 'null\n')
})

test('the wait is over as soon as the process has ended', { skip: process.platform !== 'linux' && 'only read from /proc' }, async t => {
  const parent = spawn('/bin/sh', ['-c', 'sleep 60 & echo $!; exec sleep 60'], { stdio: ['ignore', 'pipe', 'ignore'] })
  t.after(() => parent.kill('SIGKILL'))
  const [said] = await firstOutput(parent, 'the parent to report its child number')
  const pid = Number(said)
  await eventually(() => readFileSync(`/proc/${parent.pid}/comm`, 'utf8') === 'sleep\n', 'the parent that never looks after its child')
  const from = performance.now()
  assert.equal(await endLeft([await recordOf(pid)], 20_000), null)
  assert.ok(performance.now() - from < 10_000)
  assert.match(readFileSync(`/proc/${pid}/stat`, 'utf8'), /\) Z /)
})

test('a loop waits as long as an earlier one can’t be ended', POSIX, async t => {
  const { home, store } = computer(t)
  const theirs = { pid: 99_999_999, started: 1000, start: 'made-up' }
  store.setLoop(theirs)
  const lines = []
  const asked = []
  const endEarlier = async (...of) => { asked.push(of); return theirs }
  const loop = hubLoop({ home, store, againMs: 10, endMs: 50, killMs: 60, endEarlier, log: line => lines.push(line) })
  await eventually(() => lines.length >= 2, 'two tries')
  assert.deepEqual(store.loop(), theirs)
  assert.deepEqual(asked.slice(0, 2), [[[theirs], 50, 60], [[theirs], 50, 60]])
  assert.match(lines[0], /can’t be ended \(process 99999999\)/)
  process.emit('SIGTERM')
  assert.equal(await loop, 0)
})

test('a slim Linux without ps still knows its own loop, so the hub stays one', { skip: process.platform !== 'linux' && 'only Linux can lack ps' }, async t => {
  const here = computer(t, { manager: false })
  here.store.setLoop({ pid: process.pid, started: await bornAt(process.pid) })
  const path = process.env.PATH
  t.after(() => { process.env.PATH = path })
  process.env.PATH = join(here.dir, 'tools')
  assert.equal(await here.make().current(), true)
  here.store.setLoop({ pid: process.pid, started: 1000 })
  assert.equal(await here.make().current(), false)
})

test('a hub that can’t even be started is tried again, and the loop leaves no file', POSIX, async t => {
  const here = computer(t)
  const lines = []
  const loop = hubLoop({ home: here.home, store: here.store, againMs: 10, log: line => { lines.push(line); if (lines.length === 3) here.store.saveSettings({ on: false, port: null }) } })
  await eventually(() => lines.length >= 3, 'three tries')
  assert.equal(here.store.loop().pid, process.pid)
  process.emit('SIGTERM')
  assert.equal(await loop, 0)
  assert.match(lines[0], /ENOENT/)
  assert.equal(here.store.loop(), null)
})

test('the loop starts a hub that crashed again, and ends with its hub', POSIX, async t => {
  const { home, store } = computer(t, { installed: false })
  const port = 20_000 + (process.pid % 10_000)
  store.saveSettings({ on: true, port })
  const script = `import { hubLoop } from ${JSON.stringify(new URL('../hub-service.mjs', import.meta.url).href)}
    import { hubStore } from ${JSON.stringify(new URL('../hub-store.mjs', import.meta.url).href)}
    await hubLoop({ home: { home: ${JSON.stringify(home.home)} }, store: hubStore({ home: ${JSON.stringify(home.home)}, ensure() {} }), log: () => {}, againMs: 50 })`
  home.writeConfig({ server: 'http://localhost', token: 'x' })
  const tailscale = fakeAgent(join(home.home, '..', 'tools'), 'stand-in', `console.log(${JSON.stringify(JSON.stringify({ BackendState: 'Running', Self: { TailscaleIPs: ['127.0.0.1'] } }))})`)
  const loop = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: 'inherit', env: { ...process.env, LEGAN_HOME: home.home, LEGAN_TAILSCALE: tailscale, NODE_OPTIONS: nodeOptions(WITH_ME) } })
  t.after(() => loop.kill('SIGKILL'))
  await eventually(() => store.live(), 'the first hub')
  const { pid } = store.live()
  assert.equal(store.loop().pid, loop.pid)
  process.kill(pid, 'SIGKILL')
  await eventually(() => store.live() && store.live().pid !== pid, 'the hub to come back')
  const next = store.live().pid
  const gone = once(loop, 'exit')
  loop.kill('SIGTERM')
  assert.deepEqual(await within(30_000, gone, 'the hub loop to exit'), [0, null])
  assert.deepEqual([alive(next), store.live(), store.loop()], [false, null, null])
})
