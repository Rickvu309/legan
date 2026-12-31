import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { legan } from '../home.mjs'
import { hubServiceOf } from '../hub-service.mjs'
import { hubStore } from '../hub-store.mjs'
import { changeStaysOn, hubMark, isEncrypted, staysOnOf, watchStaysOn } from '../stays-on.mjs'
import { eventually, setup } from './harness.mjs'

const POSIX = { skip: process.platform === 'win32' && 'a hub runs on macOS and Linux' }
const [YES, NO, UNKNOWN] = ['yes', 'no', 'unknown']
const OWN = 'yes own_desktop stop_sleep'
const brief = ({ state, why, fix }) => [state, why, fix].filter(Boolean).join(' ')

const PMSET = `System-wide power settings:
Currently in use:
 standby              1
 Sleep On Power Button 1
 hibernatefile        /var/vm/sleepimage
 powernap             1
 networkoversleep     0
 disksleep            10
 sleep                1 (sleep prevented by caffeinate, powerd)
 hibernatemode        3
 ttyskeepawake        1
 displaysleep         2 (display sleep prevented by caffeinate)
 tcpkeepalive         1
 powermode            0
 womp                 0
`
const NEVER = PMSET.replace('1 (sleep prevented by caffeinate, powerd)', '0')
const DISABLED = PMSET.replace('settings:\n', 'settings:\n SleepDisabled\t\t1\n')
const PLUGGED = "Now drawing from 'AC Power'\n -InternalBattery-0 (id=4325475)\t100%; charged; 0:00 remaining present: true\n"
const UNPLUGGED = "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=4325475)\t99%; discharging; 3:11 remaining present: true\n"
const NO_BATTERY = "Now drawing from 'AC Power'\n"

const LOADED = Array(4).fill('LoadState=loaded').join('\n\n')
const MASKED = LOADED.replaceAll('loaded', 'masked')
const SERVER = { targets: LOADED, idle: 'IdleAction=ignore', screen: 'ActiveState=inactive', display: 'Display=', environment: 'LANG=en_US.UTF-8' }
const DESKTOP = { ...SERVER, screen: 'ActiveState=active', display: 'Display=2', type: 'Type=wayland\nDesktop=ubuntu', environment: 'LANG=en_US.UTF-8\nXDG_CURRENT_DESKTOP=ubuntu:GNOME\nXDG_SESSION_TYPE=wayland', acType: "'suspend'", acTimeout: '1200', batteryType: "'suspend'", batteryTimeout: '900' }

const MAC = [
  [/^pmset -g$/, 'settings'], [/^pmset -g ps$/, 'power'], [/^fdesetup status$/, 'vault'], [/^defaults read \/Library\/Preferences\/com\.apple\.loginwindow autoLoginUser$/, 'enters'], [/^ps -axww -o args=$/, 'programs'],
]
const LINUX = [
  [/^systemctl show sleep\.target suspend\.target hibernate\.target hybrid-sleep\.target --property=LoadState$/, 'targets'], [/^loginctl show-session --property=IdleAction$/, 'idle'],
  [/^systemctl show display-manager\.service --property=ActiveState$/, 'screen'], [/^loginctl show-user 1000 --property=Display$/, 'display'], [/^loginctl show-session 2 --property=Type --property=Desktop$/, 'type'],
  [/^systemctl --user show-environment$/, 'environment'], [/^gsettings get \S+ sleep-inactive-ac-type$/, 'acType'], [/^gsettings get \S+ sleep-inactive-ac-timeout$/, 'acTimeout'],
  [/^gsettings get \S+ sleep-inactive-battery-type$/, 'batteryType'], [/^gsettings get \S+ sleep-inactive-battery-timeout$/, 'batteryTimeout'],
]
const saying = (table, says) => async (command, args) => {
  const line = [command, ...args].join(' ')
  const name = table.find(([asked]) => asked.test(line))?.[1]
  assert.ok(name, `nothing else is asked: ${line}`)
  return says[name] === undefined ? { failed: true, stdout: '', stderr: 'no' } : { failed: false, stdout: `${says[name]}\n`, stderr: '' }
}

const mac = (says, comes = 'at_sign_in', live = { pid: 5_000_812 }) => staysOnOf({ platform: 'darwin', run: saying(MAC, { settings: PMSET, power: NO_BATTERY, vault: 'FileVault is Off.', ...says }), service: { comesBack: async () => comes }, uid: 501, user: 'an', on: () => true, hub: async () => live })

function supplies(t, devices) {
  const folder = mkdtempSync(join(tmpdir(), 'legan-supply-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  for (const [name, files] of Object.entries(devices)) {
    mkdirSync(join(folder, name))
    for (const [file, text] of Object.entries(files)) writeFileSync(join(folder, name, file), `${text}\n`)
  }
  return folder
}
const PLUG = { type: 'Mains', online: '1' }
const CELL = { type: 'Battery', present: '1', status: 'Full' }
const linux = (t, says, { devices = {}, comes = 'yes', kernel = '6.8.0-155-generic', on = true, encrypted = false } = {}) => {
  const folder = supplies(t, devices)
  const release = join(supplies(t, {}), 'osrelease')
  writeFileSync(release, kernel)
  return staysOnOf({ platform: 'linux', run: saying(LINUX, says), service: { comesBack: async () => comes }, uid: 1000, supplies: join(folder), kernel: release, on: () => on, encrypted: async () => encrypted })
}

test('a Mac says whether it sleeps when idle: never, after some minutes, or not known', async () => {
  for (const [settings, power, expected] of [
    [NEVER, PLUGGED, YES], [DISABLED, PLUGGED, YES], [PMSET, PLUGGED, 'no idle mac_never_sleeps'], [PMSET, UNPLUGGED, 'no on_battery'], [PMSET, undefined, 'no idle mac_never_sleeps'],
    [undefined, PLUGGED, 'unknown unreadable'], ['Something new', PLUGGED, 'unknown unreadable'], [PMSET.replace(/^ sleep .*\n/m, ''), PLUGGED, 'unknown unreadable'],
  ]) assert.equal(brief((await mac({ settings, power })).sleep), expected)
})

test('a Mac that its hub keeps awake stays on while it has mains power, and one without a hub goes by its setting', async () => {
  const programs = '/sbin/launchd\n/usr/bin/caffeinate -s -w 5000812'
  const sleep = async (says, live) => brief((await mac({ settings: PMSET, power: PLUGGED, programs, ...says }, 'at_sign_in', live)).sleep)
  assert.equal(await sleep({}), 'yes kept_by_hub')
  assert.equal(await sleep({ settings: NEVER }), YES)
  assert.equal(await sleep({ power: UNPLUGGED }), 'no on_battery')
  assert.equal(await sleep({ power: undefined }), 'unknown unreadable')
  assert.equal(await sleep({ programs: '/usr/bin/caffeinate -s -w 9' }), 'no idle mac_never_sleeps')
  assert.equal(await sleep({}, null), 'no without_hub')
})

test('a Mac says where its power comes from, and whether it has a battery', async () => {
  for (const [power, expected, battery] of [[NO_BATTERY, YES, false], [PLUGGED, YES, true], [UNPLUGGED, 'no on_battery', true], ["Now drawing from 'UPS Power'\n", 'no on_battery', false], [undefined, 'unknown unreadable', null], ['No power sources', 'unknown unreadable', null]]) {
    const found = await mac({ power })
    assert.deepEqual([brief(found.power), found.battery], [expected, battery])
  }
})

test('a Mac’s hub waits for a sign-in after a restart, and an automatic one is not taken for proof', async () => {
  for (const [says, expected] of [
    [{}, 'no at_sign_in'], [{ vault: undefined }, 'no at_sign_in'], [{ enters: 'somebody-else' }, 'no at_sign_in'], [{ enters: 'an' }, 'unknown automatic_login'],
    [{ vault: 'FileVault is On.' }, 'no filevault'], [{ vault: 'FileVault is On.\nEncryption in progress: Percent completed = 14', enters: 'an' }, 'no filevault'],
  ]) assert.equal(brief((await mac(says)).restart), expected)
  assert.equal(brief((await mac({}, 'by_hand')).restart), 'no by_hand')
  assert.doesNotMatch(JSON.stringify(await mac({ enters: 'somebody-else' })), /somebody/)
})

test('a Linux computer without a desktop never sleeps, unless its system was told to', async t => {
  assert.equal(brief((await linux(t, SERVER)).sleep), YES)
  assert.equal(brief((await linux(t, { ...SERVER, idle: 'IdleAction=lock' })).sleep), YES)
  assert.equal(brief((await linux(t, { ...SERVER, idle: 'IdleAction=suspend' })).sleep), 'no idle stop_sleep')
  for (const name of ['idle', 'screen']) assert.equal(brief((await linux(t, { ...SERVER, [name]: undefined })).sleep), 'unknown unreadable')
  for (const name of ['display', 'environment']) assert.equal(brief((await linux(t, { ...SERVER, [name]: undefined })).sleep), 'unknown unreadable stop_sleep')
  assert.equal(brief((await linux(t, { ...SERVER, display: 'Something=else' })).sleep), 'unknown unreadable stop_sleep')
  assert.equal(brief((await linux(t, SERVER, { kernel: '5.15.153.1-microsoft-standard-WSL2' })).sleep), 'unknown unreadable')
})

test('a Linux desktop says what its own setting says, and nothing about one it can’t read', async t => {
  const sleep = async (says, more) => brief((await linux(t, { ...DESKTOP, ...says }, more)).sleep)
  assert.equal(await sleep({}), 'no idle keep_awake')
  assert.equal(await sleep({ acType: "'nothing'" }), OWN)
  assert.equal(await sleep({ acTimeout: '0' }), OWN)
  assert.equal(await sleep({ acTimeout: 'int32 0' }), OWN)
  assert.equal(await sleep({ targets: MASKED }), YES)
  assert.equal(await sleep({ targets: MASKED.replace('masked', 'loaded') }), 'no idle keep_awake')
  assert.equal(await sleep({ acType: undefined }), 'unknown unreadable stop_sleep')
  assert.equal(await sleep({ acTimeout: 'soon' }), 'unknown unreadable stop_sleep')
  assert.equal(await sleep({ environment: 'XDG_CURRENT_DESKTOP=KDE' }), 'unknown other_desktop stop_sleep')
  assert.equal(await sleep({ environment: undefined }), 'unknown unreadable stop_sleep')
  assert.equal(await sleep({ type: undefined }), 'unknown unreadable stop_sleep')
  assert.equal(await sleep({ display: 'Display=' }), 'unknown login_screen stop_sleep')
  assert.equal(await sleep({ type: 'Type=tty' }), 'unknown login_screen stop_sleep')
  assert.equal(await sleep({ acType: "'nothing'" }, { devices: { AC: { ...PLUG, online: '0' }, BAT0: { ...CELL, status: 'Discharging' } } }), 'no on_battery')
})

test('a desktop answers for its sleep only while the session itself names it', async t => {
  const awake = { ...DESKTOP, acType: "'nothing'" }
  const sleep = async says => brief((await linux(t, { ...awake, ...says })).sleep)
  const named = (type, desktop, current) => sleep({ type: `Type=${type}\nDesktop=${desktop}`, environment: `XDG_CURRENT_DESKTOP=${current}` })
  for (const [desktop, current] of [['gnome', 'GNOME'], ['ubuntu', 'ubuntu:GNOME'], ['ubuntu-xorg', 'ubuntu:GNOME'], ['gnome-wayland', 'GNOME'], ['gnome-classic', 'GNOME-Classic:GNOME']]) assert.equal(await named('wayland', desktop, current), OWN, desktop)
  for (const [desktop, current] of [['sway', 'GNOME'], ['', 'GNOME'], ['plasma', 'ubuntu:GNOME'], ['gnome', 'KDE'], ['gnome', '']]) assert.equal(await named('wayland', desktop, current), 'unknown other_desktop stop_sleep', desktop)
  assert.equal(await sleep({ type: 'Type=wayland' }), 'unknown other_desktop stop_sleep')
})

test('no desktop is known only when nothing hints at one', async t => {
  const text = { ...SERVER, display: 'Display=2', type: 'Type=tty\nDesktop=' }
  const sleep = async says => brief((await linux(t, { ...text, ...says })).sleep)
  assert.equal(await sleep({}), YES)
  for (const environment of ['DISPLAY=:0', 'WAYLAND_DISPLAY=wayland-0', 'XDG_CURRENT_DESKTOP=KDE', 'XDG_CURRENT_DESKTOP=GNOME']) {
    assert.equal(await sleep({ environment }), 'unknown other_desktop stop_sleep', environment)
    assert.equal(await sleep({ environment, display: 'Display=' }), 'unknown other_desktop stop_sleep', environment)
  }
  assert.equal(await sleep({ type: 'Type=tty\nDesktop=sway' }), 'unknown other_desktop stop_sleep')
  assert.equal(await sleep({ type: 'Something=new' }), 'unknown unreadable stop_sleep')
})

test('a GNOME desktop whose power isn’t known stays awake only if both of its settings say so', async t => {
  const sleep = async says => brief((await linux(t, { ...DESKTOP, ...says }, { devices: { BAT0: { type: 'Battery', status: 'Unknown' } } })).sleep)
  const [ac, battery] = [{ acType: "'nothing'" }, { batteryType: "'nothing'" }]
  assert.equal(await sleep({ ...ac, ...battery }), OWN)
  assert.equal(await sleep(ac), 'unknown unreadable stop_sleep')
  assert.equal(await sleep(battery), 'unknown unreadable stop_sleep')
  assert.equal(await sleep({ ...ac, batteryType: undefined }), 'unknown unreadable stop_sleep')
  assert.equal(await sleep({}), 'no idle stop_sleep')
})

test('power whose files can’t be read is not known, and neither is the battery', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'every file can be read' }, async t => {
  const folder = supplies(t, { ACAD: PLUG, BAT0: { ...CELL, status: 'Discharging' } })
  const asked = async () => {
    const { power, battery } = await staysOnOf({ platform: 'linux', run: saying(LINUX, SERVER), service: { comesBack: async () => 'yes' }, uid: 1000, supplies: folder, kernel: '/nowhere', on: () => true, encrypted: async () => false })
    return [brief(power), battery]
  }
  assert.deepEqual(await asked(), [YES, true])
  chmodSync(join(folder, 'BAT0/type'), 0)
  assert.deepEqual(await asked(), ['unknown unreadable', null])
})

test('a Linux computer says where its power comes from, and a mouse’s battery is not its own', async t => {
  for (const [devices, expected, battery] of [
    [{}, YES, false], [{ ACAD: PLUG }, YES, false], [{ mouse: { type: 'Battery', scope: 'Device', status: 'Discharging' } }, YES, false], [{ BAT1: { ...CELL, present: '0' } }, YES, false],
    [{ ACAD: PLUG, BAT0: CELL }, YES, true], [{ ACAD: { ...PLUG, online: '0' }, BAT0: { ...CELL, status: 'Discharging' } }, 'no on_battery', true], [{ usb: { type: 'USB', online: '1' }, ACAD: { ...PLUG, online: '0' }, BAT0: CELL }, YES, true],
    [{ BAT0: { ...CELL, status: 'Discharging' } }, 'no on_battery', true], [{ BAT0: { ...CELL, status: 'Charging' } }, YES, true], [{ BAT0: { type: 'Battery', status: 'Unknown' } }, 'unknown unreadable', true],
  ]) {
    const found = await linux(t, SERVER, { devices })
    assert.deepEqual([brief(found.power), found.battery], [expected, battery], JSON.stringify(devices))
  }
  const missing = await staysOnOf({ platform: 'linux', run: saying(LINUX, SERVER), service: { comesBack: async () => 'yes' }, uid: 1000, supplies: join(tmpdir(), 'legan-no-supplies'), kernel: '/nowhere', on: () => true, encrypted: async () => false })
  assert.deepEqual([brief(missing.power), missing.battery], ['unknown unreadable', null])
})

test('a Linux computer says whether its hub comes back after a restart', POSIX, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-comes-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(join(dir, 'home'))
  const comes = async ({ linger, manager = true, enabled = true, platform = 'linux' }) => {
    const run = async (command, args) => {
      if (args.includes('show-environment')) return { failed: !manager, stdout: '' }
      if (args.includes('is-enabled')) return { failed: !enabled, stdout: '' }
      return { failed: !linger, stdout: linger ? `Linger=${linger}\n` : '' }
    }
    return hubServiceOf(home, hubStore(home), { platform, userHome: join(dir, 'person'), env: {}, run }).comesBack()
  }
  assert.equal(await comes({ linger: 'yes' }), 'by_hand')
  mkdirSync(join(home.home, 'runner', '1.0.0'), { recursive: true })
  symlinkSync(join(home.home, 'runner', '1.0.0'), join(home.home, 'runner', 'current'))
  assert.equal(await comes({ linger: 'yes' }), 'yes')
  assert.equal(await comes({ linger: 'no' }), 'at_sign_in')
  assert.equal(await comes({}), 'unknown')
  assert.equal(await comes({ linger: 'yes', manager: false }), 'no_service')
  assert.equal(await comes({ platform: 'darwin' }), 'at_sign_in')
  mkdirSync(join(dir, 'person/.config/systemd/user'), { recursive: true })
  writeFileSync(join(dir, 'person/.config/systemd/user/legan-hub.service'), '')
  assert.equal(await comes({ linger: 'yes', enabled: false }), 'not_enabled')
  assert.equal(await comes({ linger: 'yes', manager: false }), 'unknown')
  rmSync(join(dir, 'person/.config/systemd/user/legan-hub.service'))
  hubStore(home).saveSettings({ on: true, port: 20_000 })
  assert.equal(await comes({ linger: 'yes' }), 'not_enabled')
  const mark = hubMark(home)
  hubStore(home).saveSettings({ on: false, port: 20_000 })
  assert.notEqual(hubMark(home), mark)
  writeFileSync(join(home.home, 'hub/hub.json'), '{')
  assert.equal(hubMark(home), null)
  for (const [word, expected] of [['yes', YES], ['at_sign_in', 'no at_sign_in start_after_restart'], ['unknown', 'unknown unreadable'], ['no_service', 'no by_hand'], ['not_enabled', 'no by_hand'], ['by_hand', 'no by_hand']]) {
    assert.equal(brief((await linux(t, SERVER, { comes: word })).restart), expected)
  }
})

test('the line about a restart never says that a hub comes back that is off, or whose disk may wait for a passphrase', async t => {
  const restart = async (comes, more) => brief((await linux(t, SERVER, { comes, ...more })).restart)
  for (const comes of ['yes', 'at_sign_in', 'unknown', 'by_hand']) assert.equal(await restart(comes, { on: false }), 'no hub_off')
  assert.equal(brief((await staysOnOf({ platform: 'darwin', run: saying(MAC, { settings: PMSET, power: NO_BATTERY, vault: 'FileVault is Off.', enters: 'an' }), service: { comesBack: async () => 'at_sign_in' }, uid: 501, user: 'an', on: () => false, hub: async () => null })).restart), 'no hub_off')
  assert.equal(await restart('yes', { encrypted: true }), 'unknown encrypted')
  assert.equal(await restart('yes', { encrypted: null }), 'unknown unreadable')
  assert.equal(await restart('at_sign_in', { encrypted: true }), 'no at_sign_in start_after_restart')
})

test('the disk under the system is encrypted if any layer below it is, and unknown if a layer can’t be read', { skip: process.platform === 'win32' && 'the files of a Linux disk have names that Windows does not allow' }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-disk-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const mounts = join(dir, 'mountinfo')
  const block = join(dir, 'class/block')
  mkdirSync(join(dir, 'dev/block'), { recursive: true })
  mkdirSync(join(dir, 'mapper'))
  const device = (name, number, { uuid, on = [], inside = '' } = {}) => {
    const at = join(dir, 'devices', inside, name)
    mkdirSync(join(at, 'slaves'), { recursive: true })
    mkdirSync(block, { recursive: true })
    if (inside) writeFileSync(join(at, 'partition'), '1')
    if (uuid) { mkdirSync(join(at, 'dm')); writeFileSync(join(at, 'dm/uuid'), `${uuid}\n`) }
    for (const below of on) symlinkSync(join(block, below), join(at, 'slaves', below))
    symlinkSync(at, join(block, name))
    symlinkSync(at, join(dir, 'dev/block', number))
  }
  device('sda', '8:0')
  device('sda1', '8:1', { inside: 'sda' })
  device('dm-0', '252:0', { uuid: 'CRYPT-LUKS2-0a1b-disk', on: ['sda1'] })
  device('dm-1', '252:1', { uuid: 'LVM-abc', on: ['dm-0'] })
  device('dm-2', '252:2', { uuid: 'LVM-def', on: ['sda1'] })
  device('md0', '9:0', { on: ['dm-0'] })
  device('md0p1', '259:0', { inside: 'md0' })
  writeFileSync(join(dir, 'mapper/dm-0'), '')
  symlinkSync(join(dir, 'mapper/dm-0'), join(dir, 'mapper/luks-root'))
  const ask = async (number, source = '/dev/x') => {
    writeFileSync(mounts, `22 1 0:21 / /proc rw - proc proc rw\n31 1 ${number} /@ / rw,relatime shared:1 - ext4 ${source} rw\n40 31 252:0 / /boot rw - ext4 /dev/y rw\n`)
    return isEncrypted({ folders: ['/'], mounts, sys: dir })
  }
  for (const [number, expected] of [['8:1', false], ['252:0', true], ['252:1', true], ['252:2', false], ['259:0', true], ['7:7', null], ['0:35', null]]) assert.equal(await ask(number), expected, number)
  assert.equal(await ask('0:35', join(dir, 'mapper/luks-root')), true)
  assert.equal(await ask('0:35', 'rpool/ROOT'), null)
  const person = realpathSync(dir)
  const own = join(person, 'of its own')
  mkdirSync(join(own, '.legan'), { recursive: true })
  symlinkSync(join(own, '.legan'), join(dir, 'linked'))
  const both = (number, at = own, folder = join(own, '.legan')) => {
    writeFileSync(mounts, `31 1 8:1 / / rw - ext4 /dev/x rw\n32 31 ${number} / ${at.replaceAll(' ', '\\040')} rw - ext4 none rw\n`)
    return isEncrypted({ folders: ['/', person, folder], mounts, sys: dir })
  }
  assert.deepEqual([await both('252:2'), await both('252:1'), await both('0:35')], [false, true, null])
  assert.equal(await both('252:1', own, join(dir, 'linked')), true)
  assert.equal(await both('252:1', `${own}/.leg`), false)
  assert.equal(await both('252:1', own, join(dir, 'missing')), null)
  chmodSync(join(block, 'dm-0', 'dm/uuid'), 0)
  assert.equal(await ask('252:1'), null)
  assert.equal(await isEncrypted({ folders: ['/'], mounts: join(dir, 'none'), sys: dir }), null)
})

test('a change is one fixed command, only where it is needed, and done only when the computer says so afterwards', async () => {
  const change = async (action, line, { first, later = first, failed = false }) => {
    const ran = []
    let looks = 0
    const look = async () => first && ({ [line]: looks++ ? later : first })
    const result = await changeStaysOn(action, { look, uid: 1000, run: async (command, args) => { ran.push([command, ...args].join(' ')); return { failed, stdout: '' } } })
    return [result.ok || result.reason, ...ran]
  }
  const [fine, sleeps, waits] = [{ state: YES, why: null, fix: null }, { state: NO, why: 'idle', fix: 'keep_awake' }, { state: NO, why: 'at_sign_in', fix: 'start_after_restart' }]
  const [awake, lingers] = ['gsettings set org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type nothing', 'loginctl --no-ask-password enable-linger 1000']
  assert.deepEqual(await change('keep_awake', 'sleep', { first: sleeps, later: fine }), [true, awake])
  assert.deepEqual(await change('keep_awake', 'sleep', { first: sleeps }), ['not_changed', awake])
  assert.deepEqual(await change('keep_awake', 'sleep', { first: { state: UNKNOWN, why: 'other_desktop', fix: 'stop_sleep' } }), ['not_changed'])
  assert.deepEqual(await change('keep_awake', 'sleep', { first: fine }), [true])
  assert.deepEqual(await change('keep_awake', 'sleep', { first: null }), ['not_changed'])
  assert.deepEqual(await change('start_after_restart', 'restart', { first: waits, later: fine }), [true, lingers])
  assert.deepEqual(await change('start_after_restart', 'restart', { first: waits, later: { state: UNKNOWN, why: 'encrypted', fix: null } }), [true, lingers])
  assert.deepEqual(await change('start_after_restart', 'restart', { first: waits, failed: true }), ['needs_password', lingers])
  assert.deepEqual(await change('start_after_restart', 'restart', { first: waits }), ['not_changed', lingers])
})

test('a computer with Windows says nothing', async () => {
  assert.equal(await staysOnOf({ platform: 'win32', run: assert.fail, service: {} }), null)
})

test('the computer is asked every ten minutes, after a wake at once, and an answer that fails is no answer', async () => {
  let at = 0
  let asked = 0
  let answer = async () => 'one'
  const stays = watchStaysOn({ look: () => { asked++; return answer() }, now: () => at })
  assert.deepEqual(stays.report(), {})
  await stays.looking()
  assert.deepEqual([stays.report(), asked], [{ staysOn: 'one' }, 1])
  at += 9 * 60_000
  stays.report()
  assert.equal(asked, 1)
  stays.again()
  stays.report()
  await stays.looking()
  assert.equal(asked, 2)
  answer = async () => { throw new Error('no') }
  at += 10 * 60_000
  stays.report()
  await stays.looking()
  assert.deepEqual([stays.report(), asked], [{}, 3])
  at += 59_000
  stays.report()
  assert.equal(asked, 3)
  answer = async () => 'back'
  at += 1000
  stays.report()
  await stays.looking()
  assert.deepEqual([stays.report(), asked], [{ staysOn: 'back' }, 4])
})

test('an answer from before the hub was turned on or off is not told again', async () => {
  let mark = 'on'
  let asked = 0
  const stays = watchStaysOn({ look: async () => ++asked, hub: () => mark, now: () => 0 })
  stays.report()
  await stays.looking()
  assert.deepEqual(stays.report(), { staysOn: 1 })
  mark = 'off'
  assert.deepEqual(stays.report(), {})
  await stays.looking()
  assert.deepEqual([stays.report(), asked], [{ staysOn: 2 }, 2])
  mark = 'on'
  stays.report()
  mark = 'off'
  await stays.looking()
  assert.deepEqual(stays.report(), {})
  await stays.looking()
  assert.deepEqual([stays.report(), asked], [{ staysOn: 4 }, 4])
})

test('a question that Legan doesn’t answer keeps the last answer, for fifteen minutes at most', async () => {
  let [at, reaches, asked] = [0, true, 0]
  const stays = watchStaysOn({ look: async () => ++asked, open: async () => { if (!reaches) throw new Error('no answer'); return true }, now: () => at })
  const after = async minutes => { at += minutes * 60_000; stays.report(); await stays.looking(); return stays.report().staysOn ?? null }
  assert.equal(await after(0), 1)
  reaches = false
  assert.deepEqual([await after(10), await after(1), await after(3)], [1, 1, 1])
  assert.deepEqual([await after(1), asked], [null, 1])
  reaches = true
  assert.equal(await after(1), 2)
})

test('where hubs aren’t open the computer is never looked at, and an earlier answer goes', async () => {
  let [open, asked, at] = [false, 0, 0]
  const stays = watchStaysOn({ look: async () => ++asked, open: async () => open, now: () => at })
  const next = async () => { at += 10 * 60_000; stays.report(); await stays.looking(); return [stays.report(), asked] }
  assert.deepEqual(await next(), [{}, 0])
  open = true
  assert.deepEqual(await next(), [{ staysOn: 1 }, 1])
  open = false
  assert.deepEqual(await next(), [{}, 1])
})

test('a look that is asked for waits for the one before it, and only a new answer is told', async () => {
  const answers = ['one', 'one', 'two']
  let told = 0
  const stays = watchStaysOn({ look: async () => answers.shift(), onChange: () => { told++ } })
  stays.report()
  await stays.refresh()
  assert.deepEqual([stays.latest(), told, stays.looking()], ['one', 1, null])
  await stays.refresh()
  assert.deepEqual([stays.report(), told], [{ staysOn: 'two' }, 2])
})

test('the answer reaches Legan with a poll, and a wake asks again', async t => {
  const { backend, start } = await setup(t, { backend: { me: { hub: true } } })
  let slept = 0
  let asked = 0
  const facts = { sleep: { state: NO, why: 'idle', fix: 'keep_awake' }, restart: { state: YES, why: null, fix: null }, power: { state: UNKNOWN, why: 'unreadable', fix: null }, battery: null }
  start({ lookAtStaysOn: async () => { asked++; return facts }, wakeCheckMs: 50, clock: () => Date.now() + slept })
  const told = () => [...backend.machines.values()][0].staysOn
  await eventually(told, 'the report')
  assert.deepEqual([told(), asked], [facts, 1])
  slept = 5 * 60_000
  await eventually(() => asked === 2, 'the question after the wake')
})
