import assert from 'node:assert/strict'
import test from 'node:test'
import type { HubAction, HubReason, HubRequest, StaysOn, StaysOnLine, StaysOnWhy } from '../../../../shared/index.ts'
import { askSoon, asksSoon, beforeTheHub, isComing, mayChange, nowOf, staysOnRows, type StaysOnId } from './staysOn.ts'

const NOW = new Date(2026, 11, 30, 12)
const YES: StaysOnLine = { state: 'yes', why: null, fix: null }
const FINE: StaysOn = { sleep: YES, restart: YES, power: YES, signIn: YES, signInEndsAt: null, battery: false, sleptAt: null, changes: true }
const MAC = { name: 'Studio', os: 'macOS 16.2' }
const LINUX = { name: 'Desktop', os: 'Ubuntu 24.04' }
const row = (id: StaysOnId, facts: Partial<StaysOn>, computer: typeof MAC = LINUX) => staysOnRows({ ...FINE, ...facts }, computer, NOW).find(one => one.id === id)!
const no = (why: StaysOnWhy, fix: StaysOnLine['fix'] = null): StaysOnLine => ({ state: 'no', why, fix })
const unknown = (why: StaysOnWhy, fix: StaysOnLine['fix'] = null): StaysOnLine => ({ state: 'unknown', why, fix })

test('a computer that stays on has four lines that are true, and no command', () => {
  const rows = staysOnRows(FINE, LINUX, NOW)
  assert.deepEqual(rows.map(({ label, state, command }) => [label, state, command]), [
    ['Never sleeps', 'yes', null], ['Starts after a restart', 'yes', null], ['On mains power', 'yes', null], ['Tailscale sign-in', 'yes', null],
  ])
})

test('each reason has words of its own for a line that isn’t true, and never says OK or shows the word itself', () => {
  const reasons: Record<StaysOnWhy, StaysOnId> = {
    kept_by_hub: 'sleep', without_hub: 'sleep', own_desktop: 'sleep', idle: 'sleep', on_battery: 'sleep', login_screen: 'sleep', other_desktop: 'sleep', at_sign_in: 'restart', hub_off: 'restart', encrypted: 'restart', filevault: 'restart', automatic_login: 'restart', by_hand: 'restart',
    offline: 'power', sign_in_ends: 'signIn', sign_in_ended: 'signIn', signed_out: 'signIn', tailscale_off: 'signIn', unreadable: 'power', not_reported: 'power', too_old: 'power',
  }
  const said = Object.entries(reasons).map(([why, id]) => {
    const { label, state, says, lines } = row(id, { [id]: unknown(why as StaysOnWhy), signInEndsAt: '2027-06-10T08:00:00.000Z' })
    assert.deepEqual([state, says.startsWith('Can’t tell. ')], ['unknown', true])
    assert.ok(label && says, why)
    assert.doesNotMatch([label, says, ...lines].join(' '), /_|undefined|null|node|gateway|tailnet/, why)
    return says
  })
  assert.equal(new Set(said).size, said.length)
})

test('a line that can’t be told names its subject and never claims anything', () => {
  for (const [id, label] of [['sleep', 'Sleep'], ['restart', 'After a restart'], ['power', 'Power'], ['signIn', 'Tailscale sign-in']] as const) {
    assert.deepEqual([row(id, { [id]: unknown('offline') }).label, row(id, { [id]: unknown('offline') }).says], [label, 'Can’t tell. Desktop is offline.'])
    const found = row(id, { [id]: unknown('unreadable') })
    assert.deepEqual([found.label, found.says, found.lines, found.command], [label, 'Can’t tell. Legan can’t read this on Desktop.', [], null])
  }
})

test('a line that can be repaired shows one command and where to run it', () => {
  const commandOf = (id: StaysOnId, line: StaysOnLine, computer = LINUX) => row(id, { [id]: line, changes: false }, computer)
  assert.match(commandOf('sleep', no('idle', 'keep_awake')).command!, /^gsettings set \S+ sleep-inactive-ac-type nothing$/)
  assert.equal(commandOf('sleep', no('idle', 'mac_never_sleeps'), MAC).command, 'sudo pmset -c sleep 0')
  assert.match(commandOf('sleep', unknown('login_screen', 'stop_sleep')).command!, /^sudo systemctl mask sleep\.target suspend\.target hibernate\.target hybrid-sleep\.target$/)
  assert.equal(commandOf('restart', no('at_sign_in', 'start_after_restart')).command, 'sudo loginctl enable-linger "$USER"')
  assert.match(commandOf('sleep', no('idle', 'mac_never_sleeps'), MAC).lines.at(-1)!, /^To change this, run this in Terminal on Studio\./)
  for (const line of [no('on_battery'), unknown('unreadable')]) assert.equal(commandOf('sleep', line).command, null)
})

const asked = (action: HubAction, state: HubRequest['state'], reason: HubReason | null = null): HubRequest => ({ id: 'r', machineId: 'desktop', action, state, reason, askedAt: NOW.toISOString() })
const IDLE = { ...FINE, sleep: no('idle', 'keep_awake'), restart: no('at_sign_in', 'start_after_restart') }

test('what Legan can change there gets a button and no command, and says that it isn’t changed back', () => {
  const [sleep, restart] = staysOnRows(IDLE, LINUX, NOW)
  assert.deepEqual([sleep!.action, sleep!.command, restart!.action, restart!.command], ['keep_awake', null, 'start_after_restart', null])
  for (const { lines } of [sleep!, restart!]) assert.match(lines.at(-1)!, /doesn’t change it back when you turn off the hub\.$/)
  assert.deepEqual([row('sleep', { sleep: no('idle', 'mac_never_sleeps') }, MAC).action, row('sleep', { sleep: unknown('login_screen', 'stop_sleep') }).action], [null, null])
})

test('an older Legan gets the command and the reason, and no button', () => {
  const [sleep] = staysOnRows({ ...IDLE, changes: false }, LINUX, NOW)
  assert.deepEqual([sleep!.action, sleep!.command?.startsWith('gsettings')], [null, true])
  assert.match(sleep!.lines.at(-1)!, /^Legan there is too old to change it from here\./)
})

test('a press shows on its own line only, and a refusal brings the command', () => {
  const rows = (requests: HubRequest[], more: { pressed?: HubAction; refused?: { action: HubAction; text: string } } = {}) => staysOnRows(IDLE, LINUX, NOW, { requests, pressed: more.pressed ?? null, refused: more.refused ?? null }).slice(0, 2)
  assert.deepEqual(rows([asked('keep_awake', 'working')]).map(({ going }) => going), [true, false])
  assert.deepEqual(rows([], { pressed: 'start_after_restart' }).map(({ going }) => going), [false, true])
  const [sleep, restart] = rows([asked('start_after_restart', 'failed', 'needs_password')])
  assert.deepEqual([sleep!.problem, sleep!.command, restart!.command], [null, null, 'sudo loginctl enable-linger "$USER"'])
  assert.match(restart!.problem!, /asks for its password/)
  assert.equal(rows([], { refused: { action: 'keep_awake', text: 'No.' } })[0]!.problem, 'No.')
  assert.deepEqual(rows([asked('hub_on', 'failed', 'stuck')], { refused: { action: 'hub_on', text: 'No.' } }).map(({ problem }) => problem), [null, null])
})

test('a sleep that happened is said first, also when the settings say never', () => {
  const sleptAt = new Date(2026, 11, 28, 2).toISOString()
  const slept = (sleep: Partial<StaysOnLine>, computer = LINUX) => row('sleep', { sleep: { state: 'no', why: null, fix: null, ...sleep }, sleptAt }, computer)
  const { label, state, says } = slept({})
  assert.deepEqual([label, state, says], ['Slept on Dec 28', 'no', 'Desktop is set to stay awake when nobody uses it. This line is OK after seven days without sleep.'])
  assert.match(slept({ why: 'kept_by_hub' }, MAC).says, /^While the hub is on, Legan asks the Mac to stay awake on mains power\. .* seven days/)
  const idle = slept({ why: 'idle', fix: 'keep_awake' })
  assert.deepEqual([idle.label, idle.action], ['Slept on Dec 28', 'keep_awake'])
  assert.equal(slept({ why: 'on_battery' }).label, 'Slept on Dec 28')
})

test('a yes from this person’s own desktop says how far it goes, and shows what lasts', () => {
  const own: StaysOnLine = { state: 'yes', why: 'own_desktop', fix: 'stop_sleep' }
  const { label, state, says, lines, command, action } = row('sleep', { sleep: own })
  assert.deepEqual([label, state, action], ['Stays awake while you’re signed in', 'yes', null])
  assert.match(says, /your own desktop keeps Desktop awake while you’re signed in there\. After a restart, the setting of its sign-in screen counts\.$/)
  assert.match(lines.at(-1)!, /^To keep it awake then too, run this in Terminal on Desktop\./)
  assert.match(command!, /^sudo systemctl mask/)
  assert.match(row('sleep', { sleep: no('idle', 'keep_awake') }).lines.at(-1)!, /your own desktop, so it counts while you’re signed in there/)
  assert.match(row('sleep', { sleep: { ...own, state: 'no' }, sleptAt: new Date(2026, 11, 28, 2).toISOString() }).says, /seven days without sleep/)
})

test('an offline computer that its hub kept awake is not known', () => {
  assert.deepEqual([row('sleep', { sleep: unknown('offline') }).label, row('power', { power: unknown('offline') }).label], ['Sleep', 'Power'])
})

test('a Mac is asked by its hub to stay awake, and without the hub its page says so', () => {
  const kept = row('sleep', { sleep: { state: 'yes', why: 'kept_by_hub', fix: null } }, MAC)
  assert.deepEqual([kept.label, kept.state, kept.says], ['Asked to stay awake', 'yes', 'While the hub is on, Legan asks the Mac to stay awake on mains power.'])
  assert.deepEqual([row('sleep', { sleep: no('without_hub') }, MAC).label, row('sleep', { sleep: no('without_hub') }, MAC).command], ['Sleeps when idle', null])
})

test('a Mac with an earlier Legan is never said to be asked, on, off, away or before the press, and its row says that Legan there updates', () => {
  const EARLIER = 'Legan there is too old to ask the Mac to stay awake. It updates itself when it is idle, then it asks while the hub is on.'
  const kept: StaysOnLine = { state: 'yes', why: 'kept_by_hub', fix: null }
  for (const sleep of [no('idle', 'mac_never_sleeps'), no('without_hub'), kept, no('on_battery')]) for (const state of ['online', 'off', 'offline'] as const) {
    const facts: StaysOn = { ...FINE, sleep, changes: false }
    const told = JSON.stringify([staysOnRows(nowOf(facts, state), MAC, NOW), beforeTheHub(facts, MAC, { isOnline: state !== 'offline', isTold: false, now: NOW }).says])
    assert.doesNotMatch(told, /Legan asks the Mac|Turn on the hub|hasn’t said yet/, told)
  }
  for (const sleep of [no('idle', 'mac_never_sleeps'), no('without_hub')]) for (const state of ['online', 'off'] as const) {
    const now = nowOf({ ...FINE, sleep, changes: false }, state)
    const [said] = staysOnRows(now, MAC, NOW)
    assert.deepEqual([said!.state, said!.label, said!.lines[0], said!.command, mayChange(now)], ['no', 'Sleeps when idle', EARLIER, 'sudo pmset -c sleep 0', false])
    assert.ok(beforeTheHub({ ...FINE, sleep, changes: false }, MAC, { isOnline: true, isTold: false, now: NOW }).says.includes(EARLIER))
  }
  const command = { ...MAC, notTaken: { version: '9.0.0', why: 'needs_command' as const }, updateCommand: 'x' }
  assert.match(staysOnRows({ ...FINE, sleep: no('idle'), changes: false }, command, NOW)[0]!.lines[0]!, /The computer’s page shows the command for the update\./)
  assert.deepEqual([row('sleep', { sleep: no('idle', 'mac_never_sleeps') }, MAC).lines.includes(EARLIER), row('sleep', { sleep: no('idle'), changes: false }).lines.includes(EARLIER)], [false, false])
})

test('after a restart a Mac asks for one sign-in, and Linux says what the hub does', () => {
  assert.equal(row('restart', { restart: no('at_sign_in') }, MAC).says, 'After a restart, sign in to this Mac once. Tailscale and the hub start then.')
  assert.equal(row('restart', { restart: no('filevault') }, MAC).says, 'After a restart, sign in to this Mac once. FileVault keeps it locked until then.')
  assert.equal(row('restart', { restart: no('at_sign_in') }).says, 'The hub starts when you sign in there, and stops when you sign out.')
})

test('a line about a restart or a desktop says only what Legan knows', () => {
  assert.match(row('restart', { restart: unknown('encrypted') }).says, /^Can’t tell\. A disk that the hub needs on Desktop is encrypted\. If it asks for a passphrase when it starts, the hub waits until someone types it\.$/)
  assert.match(row('restart', { restart: no('hub_off') }).says, /^The hub is off, so it stays off\./)
  assert.doesNotMatch(row('sleep', { sleep: unknown('login_screen', 'stop_sleep') }).says, /Nobody is signed in/)
})

test('a computer with a battery is told about its lid, whatever its setting says', () => {
  assert.deepEqual(row('sleep', { battery: true }, MAC).lines, ['Keep the lid open: a MacBook sleeps when it’s closed, also on mains power.'])
  assert.match(row('sleep', { battery: true, sleep: no('idle') }).lines[0]!, /^Keep the lid open: many laptops/)
  assert.equal(row('sleep', { battery: null }, MAC).lines.length, 0)
})

test('a sleep that comes from the battery is a sleep, and the power line says the battery', () => {
  const facts = { sleep: no('on_battery'), power: no('on_battery'), battery: true }
  assert.deepEqual([row('sleep', facts).label, row('power', facts).label], ['Sleeps when idle', 'On battery'])
})

test('the end of the Tailscale sign-in is a day in words', () => {
  const ends = (signInEndsAt: Date) => row('signIn', { signIn: no('sign_in_ends', 'keep_signed_in'), signInEndsAt: signInEndsAt.toISOString() }).says
  assert.equal(ends(new Date(2027, 5, 10, 9)), 'Ends on Jun 10, 2027')
  assert.equal(ends(new Date(2026, 11, 30, 18)), 'Ends today')
  assert.equal(ends(new Date(2026, 11, 31, 18)), 'Ends tomorrow')
})

test('a line follows the hub: offline knows nothing of the moment, and a reason that can’t be true any more waits for news', () => {
  const kept: StaysOn = { ...FINE, sleep: { state: 'yes', why: 'kept_by_hub', fix: null } }
  const states = (facts: StaysOn, state: Parameters<typeof nowOf>[1]) => {
    const now = nowOf(facts, state)
    return (['sleep', 'restart', 'power', 'signIn'] as const).map(id => `${now[id].state} ${now[id].why}`)
  }
  assert.deepEqual(states(FINE, 'offline'), Array.from({ length: 4 }, () => 'unknown offline'))
  assert.deepEqual(states(IDLE, 'offline').slice(0, 2), ['no idle', 'no at_sign_in'])
  assert.deepEqual(states(FINE, 'off'), Array.from({ length: 4 }, () => 'yes null'))
  assert.deepEqual([states(kept, 'online')[0], states(kept, 'off')[0]], ['yes kept_by_hub', 'yes kept_by_hub'])
  const before: StaysOn = { ...FINE, sleep: no('without_hub'), restart: no('hub_off') }
  assert.deepEqual([states(before, 'off').slice(0, 2), states(before, 'online').slice(0, 2)], [['no without_hub', 'no hub_off'], ['unknown not_reported', 'unknown not_reported']])
  assert.deepEqual([isComing(nowOf(before, 'online')), isComing(nowOf(before, 'off')), isComing(nowOf(FINE, 'offline'))], [true, false, false])
})

test('what is true only at the moment is not told of a computer that is away', () => {
  const away = nowOf({ ...FINE, sleep: no('on_battery'), power: no('on_battery'), battery: true }, 'offline')
  const [sleep, , power] = staysOnRows(away, LINUX, NOW)
  assert.deepEqual([sleep!.says, power!.says], ['Can’t tell. Desktop is offline.', 'Can’t tell. Desktop is offline.'])
  assert.deepEqual([sleep!.label, sleep!.lines, away.battery], ['Sleep', [], true])
})

test('a hub that runs but doesn’t answer yet still keeps its Mac awake, and the line says so', () => {
  const now = nowOf({ ...FINE, sleep: { state: 'yes', why: 'kept_by_hub', fix: null } }, 'off')
  const [sleep] = staysOnRows(now, MAC, NOW)
  assert.deepEqual([sleep!.state, sleep!.label, sleep!.says], ['yes', 'Kept awake for now', 'The hub’s program runs there. Until it ends, Legan asks the Mac to stay awake on mains power.'])
  assert.deepEqual([isComing(now), mayChange(now), mayChange(nowOf(FINE, 'off'))], [false, true, false])
})

test('before the press, the same facts are said about sleep and battery, and what isn’t known isn’t promised', () => {
  const says = (facts: StaysOn | null, { computer = LINUX, isOnline = true, isTold = false } = {}) => {
    const { good, says: lines } = beforeTheHub(facts, computer, { isOnline, isTold, now: NOW })
    return [good, lines.join(' ')]
  }
  const NOTHING = 'Legan can’t tell if it sleeps when nobody uses it, or if it runs on mains power.'
  assert.deepEqual(says(FINE), [true, 'It’s set to stay awake when nobody uses it.'])
  assert.deepEqual(says(FINE, { isTold: true }), [true, ''])
  assert.deepEqual([says(null), says(FINE, { isOnline: false })], [[null, NOTHING], [null, NOTHING]])
  assert.deepEqual(says({ ...FINE, sleep: unknown('login_screen', 'stop_sleep') }), [null, 'Legan can’t tell if it sleeps when nobody uses it.'])
  assert.deepEqual(says(IDLE), [false, 'It goes to sleep when nobody uses it. On the hub’s page you can change that. After a restart it waits until you sign in there.'])
  assert.deepEqual(says({ ...FINE, sleep: { state: 'yes', why: 'own_desktop', fix: 'stop_sleep' } }), [true, 'It’s set to stay awake while you’re signed in there.'])
  const mac = says({ ...FINE, sleep: no('without_hub'), battery: true }, { computer: MAC })
  assert.deepEqual(mac, [null, 'While the hub is on, Legan asks the Mac to stay awake on mains power. Keep the lid open: a MacBook sleeps when it’s closed, also on mains power. After a restart a Mac waits until you sign in there, unless it signs in by itself.'])
  assert.deepEqual(says({ ...FINE, sleep: no('on_battery'), power: no('on_battery'), battery: null }), [false, 'It runs on a battery now, so connect it to mains power.'])
  assert.deepEqual(says({ ...FINE, sleep: { state: 'no', why: null, fix: null }, sleptAt: new Date(2026, 11, 28, 2).toISOString() }), [false, 'Desktop slept on Dec 28.'])
  assert.deepEqual([says({ ...FINE, restart: unknown('automatic_login') }, { computer: MAC }), says({ ...FINE, restart: no('hub_off') })], [says(FINE), says(FINE)])
  assert.deepEqual(says({ ...FINE, battery: true, power: no('on_battery'), sleep: no('on_battery') }, { isOnline: false }), [null, NOTHING])
})

test('before the press, a wait after a restart is a fact only where Legan knows it', () => {
  const says = (restart: StaysOnLine | null, computer = LINUX, isOnline = true) => {
    const { good, says: lines } = beforeTheHub(restart && { ...FINE, restart }, computer, { isOnline, isTold: true, now: NOW })
    return [good, lines.at(-1)]
  }
  const KNOWN = [null, 'After a restart it waits until you sign in there.']
  const ANY_MAC = [null, 'After a restart a Mac waits until you sign in there, unless it signs in by itself.']
  assert.deepEqual([says(no('at_sign_in')), says(no('at_sign_in'), MAC), says(no('filevault'), MAC), says(no('filevault'), MAC, false)], [KNOWN, KNOWN, KNOWN, KNOWN])
  for (const restart of [null, FINE.restart, no('hub_off'), unknown('not_reported'), unknown('too_old'), unknown('offline'), unknown('unreadable')]) assert.deepEqual(says(restart, MAC), ANY_MAC)
  assert.deepEqual(says(unknown('automatic_login'), MAC), [true, undefined])
  assert.deepEqual(says(unknown('encrypted')), [null, row('restart', { restart: unknown('encrypted') }).says.replace('Can’t tell. ', '')])
  assert.deepEqual(says(no('hub_off')), [true, undefined])
})

test('what may still change is read every five seconds for a minute, then every 30 seconds, until it ends', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  let reads = 0
  const stop = askSoon(() => { reads++ })
  const after = (seconds: number) => {
    for (let i = 0; i < seconds; i++) t.mock.timers.tick(1000)
    return reads
  }
  assert.deepEqual([after(4), after(1), after(55), after(29), after(1), after(300)], [0, 1, 12, 12, 13, 23])
  stop()
  assert.equal(after(300), 23)
})

test('nothing is read soon while a setup hides the part, or of a computer that is away', () => {
  const kept = nowOf({ ...FINE, sleep: { state: 'yes', why: 'kept_by_hub', fix: null } }, 'off')
  const unsaid: StaysOn = { ...FINE, sleep: unknown('not_reported') }
  assert.deepEqual([asksSoon(kept, false), asksSoon(kept, true), asksSoon(kept, null), asksSoon(null, false)], [true, false, false, false])
  assert.deepEqual([asksSoon(nowOf(unsaid, 'online'), false), asksSoon(nowOf(unsaid, 'offline'), false), asksSoon(nowOf(FINE, 'online'), false)], [true, false, false])
})
