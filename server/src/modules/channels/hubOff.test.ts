import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, MachineId } from '../../platform/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { heardAt } from '../machines/testing/heard.ts'
import { buttonsOn, history, onTelegram, texts } from './testing/chatting.ts'
import { setup, signIn, type Setup, type SetupOptions } from './testing/support.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const OLD_HUB = { rev: null, state: { address: '100.64.0.9:47820', version: null, accounts: [], callers: [] } }
const NO_HUB = { rev: null, state: null }
const HUB = { ...OLD_HUB, on: true }
const SET_ON = { ...NO_HUB, on: true }
const SET_OFF = { ...NO_HUB, on: false }
const STOPPED = 'Your hub on Desktop has been off since 10:20. The computer is on, but the hub isn’t running.'
const NO_QUIET = { from: '00:00', to: '00:00' }

type Person = { accountId: AccountId; headers: Record<string, string> }
type Paired = { token: string; machineId: MachineId }
type Told = { hub?: object; silence?: { why: string; agoMs: number } }

function actions(s: Setup) {
  const { clock, db, mail } = s.platform
  const post = (path: string, headers: Record<string, string>, body: unknown, method = 'POST') =>
    s.app.request(`/api${path}`, { method, headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const reports = async ({ token }: Paired, told: Told = {}) => {
    const res = await post('/runner/poll', { authorization: `Bearer ${token}` }, { agents: [], running: [], hub: HUB, ...told })
    assert.equal(res.status, 200)
    await res.text()
  }
  const stays = async (hub: Paired, told: Told = {}) => {
    await heardAt(db, hub.machineId, new Date(clock.now().getTime() - 20 * SECOND))
    await reports(hub, told)
  }
  const look = async () => {
    await s.conversation.lookAtHubs()
    await s.platform.outbox.drain()
  }
  return {
    post, reports, stays, look,
    pass: (ms: number) => clock.advance(ms),
    to: (time: string) => clock.advance(Date.parse(time) - clock.now().getTime()),
    patch: async ({ headers }: Person, body: object) => {
      const res = await post('/bot/notices', headers, body, 'PATCH')
      assert.equal(res.status, 200)
      return (await res.json()) as { hubOff: boolean }
    },
    async person(address: string, { telegram = false }: { telegram?: boolean } = {}): Promise<Person> {
      const person = await signIn(s, address)
      const slug = address.split('@')[0]
      assert.ok((await post('/auth/workspace', person.headers, { name: slug, slug: `${slug}-office` })).ok)
      if (telegram) await onTelegram(s, person.accountId)
      await post('/bot/notices', person.headers, { zone: 'UTC', quiet: NO_QUIET }, 'PATCH')
      return person
    },
    async hub({ accountId }: Person, name = 'Desktop', workspace = accountId): Promise<Paired> {
      const { code } = await s.machines.createPairingCode(workspace, accountId)
      const paired = (await (await post('/runner/pair', {}, { code, name, os: 'Linux' })).json()) as Paired
      await reports(paired)
      return paired
    },
    sent: () => [...texts(s), ...mail.sent.map(one => one.text)],
    said: async ({ headers }: Person) => (await history(s, headers)).filter(entry => entry.text?.startsWith('Your hub on')),
  }
}

async function start(t: TestContext, options: SetupOptions = {}) {
  const s = await setup(t, { hubs: true, ...options })
  return { ...s, ...actions(s) }
}

async function oneHub(t: TestContext, { telegram = true } = {}) {
  const s = await start(t)
  const an = await s.person('an@khachhang.vn', { telegram })
  const desktop = await s.hub(an)
  s.pass(20 * MINUTE)
  await s.stays(desktop)
  s.telegramCalls.length = 0
  s.platform.mail.sent.length = 0
  const again = (ms = 0) => start(t, { database: s.platform.database, start: new Date(s.platform.clock.now().getTime() + ms) })
  return { ...s, an, desktop, again }
}

test('one Telegram message comes after 10 minutes without the hub, with a link to its page, and never a second one', async t => {
  const s = await oneHub(t)
  s.pass(10 * MINUTE - 1)
  await s.look()
  assert.deepEqual(s.sent(), [])
  s.pass(1)
  await s.look()
  assert.deepEqual(s.sent(), ['Your hub on Desktop has been off since 10:20.'])
  assert.deepEqual(buttonsOn(s.telegramCalls.find(call => call.method === 'sendMessage')), [{ text: 'Open', url: `https://legan.test/an-office/router/hub/${s.desktop.machineId}` }])
  assert.deepEqual((await s.said(s.an)).map(one => [one.channel, one.heldBack]), [['telegram', null]])
  for (const ms of [MINUTE, HOUR, 23 * HOUR, 5 * HOUR]) {
    s.pass(ms)
    await s.look()
  }
  assert.equal(s.sent().length, 1)
})

test('two servers that look at the same moment, and one that starts later, send one message', async t => {
  const s = await oneHub(t)
  const other = await s.again()
  for (const one of [s, other]) one.pass(11 * MINUTE)
  await Promise.all([s.look(), other.look()])
  const later = await s.again()
  later.pass(11 * MINUTE)
  await later.look()
  assert.equal([...s.sent(), ...other.sent(), ...later.sent()].length, 1)
})

test('a server that has just started waits 10 minutes, then tells what is still off', async t => {
  const s = await oneHub(t)
  s.pass(9 * MINUTE)
  const next = await s.again(8 * HOUR)
  for (const ms of [0, 5 * MINUTE, 5 * MINUTE - 1]) {
    next.pass(ms)
    await next.look()
  }
  assert.deepEqual(next.sent(), [])
  next.pass(1)
  await next.look()
  assert.deepEqual(next.sent(), ['Your hub on Desktop has been off since 10:20.'])
})

for (const [what, isBack] of [['sends it after 10 minutes', false], ['drops it if the hub is back by then', true]] as const) test(`a server that dies between the note and the sending leaves the message to the next one, which ${what}`, async t => {
  const s = await oneHub(t)
  s.pass(10 * MINUTE)
  await s.conversation.lookAtHubs()
  const next = await s.again(MINUTE)
  await next.platform.outbox.drain()
  assert.deepEqual(next.sent(), [])
  if (isBack) await next.reports(s.desktop)
  next.pass(10 * MINUTE)
  await next.platform.outbox.drain()
  assert.equal(next.sent().length, isBack ? 0 : 1)
})

test('without Telegram it comes by email, and the link in it turns these messages off, also in the settings', async t => {
  const s = await oneHub(t, { telegram: false })
  s.pass(10 * MINUTE)
  await s.look()
  const [mail] = s.platform.mail.sent
  assert.deepEqual([s.platform.mail.sent.length, mail?.to, mail?.subject], [1, 'an@khachhang.vn', 'Your hub on Desktop is off'])
  assert.ok(mail?.text.startsWith(`Your hub on Desktop has been off since 10:20.\n\nOpen it: https://legan.test/an-office/router/hub/${s.desktop.machineId}`))
  const { pathname, search } = new URL(/Turn off messages about your hub: (\S+)$/.exec(mail?.text ?? '')?.[1] ?? '')
  const pressed = await s.app.request(pathname + search, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' })
  assert.equal(pressed.status, 200)
  const shown = async () => ((await (await s.app.request('/api/bot/notices', { headers: s.an.headers })).json()) as { hubOff: boolean }).hubOff
  assert.equal(await shown(), false)
  await s.stays(s.desktop)
  s.pass(2 * DAY)
  await s.stays(s.desktop)
  s.pass(11 * MINUTE)
  await s.look()
  assert.equal(s.sent().length, 1)
  assert.equal((await s.patch(s.an, { hubOff: true })).hubOff, true)
  await s.look()
  assert.equal(s.sent().length, 2)
})

test('a person who chose the app as the place for notices finds it only there', async t => {
  const s = await oneHub(t, { telegram: false })
  await s.patch(s.an, { destination: 'app' })
  s.pass(10 * MINUTE)
  await s.look()
  assert.deepEqual(s.sent(), [])
  assert.deepEqual((await s.said(s.an)).map(one => [one.channel, one.text?.split('\n')[0]]), [['app', 'Your hub on Desktop has been off since 10:20.']])
})

const OWN_DOING: Array<[string, (s: Awaited<ReturnType<typeof oneHub>>) => Promise<unknown>]> = [
  ['turned the hub off, and an older version of Legan does not say so', s => s.reports(s.desktop, { hub: NO_HUB })],
  ['turned the hub off, and then the computer before its next report, with an older version of Legan', async s => {
    await s.stays(s.desktop, { hub: OLD_HUB })
    s.pass(8 * HOUR)
    await s.look()
    await s.reports(s.desktop, { hub: NO_HUB })
  }],
  ['turned the hub off, and the computer says so', async s => {
    await s.reports(s.desktop, { hub: SET_OFF })
  }],
  ['turned the hub off, and then the computer, before the hub had ended', s => s.reports(s.desktop, { hub: { ...HUB, on: false } })],
  ['turned the hub off when its computer came back without it', async s => {
    s.pass(5 * MINUTE)
    await s.reports(s.desktop, { hub: SET_OFF, silence: { why: 'restarted', agoMs: 5 * MINUTE } })
  }],
  ['paused the computer', s => s.machines.setPaused(s.an.accountId, s.desktop.machineId, true)],
  ['removed the computer', s => s.machines.revoke(s.an.accountId, s.desktop.machineId)],
  ['is in a workspace where hubs were closed', async s => { s.platform.config.hub.mode = 'off' }],
  ['turned these messages off', s => s.patch(s.an, { hubOff: false })],
]
for (const [what, does] of OWN_DOING) test(`nothing comes when the person ${what}`, async t => {
  const s = await oneHub(t)
  await does(s)
  s.pass(20 * MINUTE)
  await s.look()
  assert.deepEqual(s.sent(), [])
  assert.deepEqual(await s.said(s.an), [])
})

async function stopped(t: TestContext) {
  const s = await oneHub(t)
  await s.reports(s.desktop, { hub: HUB })
  await s.reports(s.desktop, { hub: SET_ON })
  return s
}

test('a hub that stopped while its computer is on is told, with that, and the computer may be off by then', async t => {
  const s = await stopped(t)
  s.pass(10 * MINUTE - 1)
  await s.stays(s.desktop, { hub: SET_ON })
  await s.look()
  assert.deepEqual(s.sent(), [])
  s.pass(1)
  await s.look()
  assert.deepEqual(s.sent(), [STOPPED])
  const gone = await stopped(t)
  gone.pass(10 * MINUTE)
  await gone.look()
  assert.deepEqual(gone.sent(), ['Your hub on Desktop has been off since 10:20.'])
})

test('a hub that restarts or updates within 10 minutes is not told, and its next outage counts from its own start', async t => {
  const s = await stopped(t)
  s.pass(9 * MINUTE)
  await s.stays(s.desktop, { hub: SET_ON })
  await s.look()
  await s.reports(s.desktop, { hub: HUB })
  s.pass(5 * MINUTE)
  await s.stays(s.desktop, { hub: HUB })
  await s.reports(s.desktop, { hub: SET_ON })
  s.pass(9 * MINUTE)
  await s.stays(s.desktop, { hub: SET_ON })
  await s.look()
  assert.deepEqual(s.sent(), [])
})

test('a person who turns the hub off after it stopped gets no message, also when that is still on its way', async t => {
  const early = await stopped(t)
  early.pass(5 * MINUTE)
  await early.stays(early.desktop, { hub: SET_OFF })
  early.pass(10 * MINUTE)
  await early.stays(early.desktop, { hub: SET_OFF })
  await early.look()
  assert.deepEqual([early.sent(), await early.said(early.an)], [[], []])
  const late = await stopped(t)
  late.pass(10 * MINUTE)
  await late.stays(late.desktop, { hub: SET_ON })
  await late.conversation.lookAtHubs()
  await late.reports(late.desktop, { hub: SET_OFF })
  await late.platform.outbox.drain()
  assert.deepEqual(late.sent(), [])
  assert.deepEqual((await late.said(late.an)).map(one => one.heldBack), ['no_longer_true'])
})

test('turning a hub on that was off for hours is no outage, also while it does not run yet, but its next stop is', async t => {
  const s = await oneHub(t)
  await s.reports(s.desktop, { hub: HUB })
  await s.reports(s.desktop, { hub: SET_OFF })
  s.pass(3 * HOUR)
  for (let at = 0; at < 3; at++) {
    await s.stays(s.desktop, { hub: SET_ON })
    await s.look()
    s.pass(20 * SECOND)
  }
  assert.deepEqual(s.sent(), [])
  await s.reports(s.desktop, { hub: HUB })
  s.pass(HOUR)
  await s.stays(s.desktop, { hub: HUB })
  await s.reports(s.desktop, { hub: SET_ON })
  s.pass(10 * MINUTE)
  await s.stays(s.desktop, { hub: SET_ON })
  await s.look()
  assert.deepEqual(s.sent(), ['Your hub on Desktop has been off since 14:21. The computer is on, but the hub isn’t running.'])
})

for (const [when, off] of [['before it had ended', { ...HUB, on: false }], ['within 45 seconds', SET_OFF]] as const) test(`a hub that is turned off and on again ${when} counts as on, so its next stop is told`, async t => {
  const s = await oneHub(t)
  for (const hub of [off, HUB, SET_ON]) await s.reports(s.desktop, { hub })
  s.pass(10 * MINUTE)
  await s.stays(s.desktop, { hub: SET_ON })
  await s.look()
  assert.deepEqual(s.sent(), [STOPPED])
})

test('a hub that stopped under an older version of Legan is told once a newer one says that it should be on', async t => {
  const s = await oneHub(t)
  await s.reports(s.desktop, { hub: NO_HUB })
  s.pass(20 * MINUTE)
  await s.stays(s.desktop, { hub: NO_HUB })
  await s.look()
  assert.deepEqual(s.sent(), [])
  await s.stays(s.desktop, { hub: SET_ON })
  await s.look()
  assert.deepEqual(s.sent(), [STOPPED])
})

test('a computer that goes back to an older version of Legan no longer says what turned its hub off, so nothing comes', async t => {
  const s = await oneHub(t)
  await s.reports(s.desktop, { hub: HUB })
  s.pass(MINUTE)
  await s.stays(s.desktop, { hub: OLD_HUB })
  await s.reports(s.desktop, { hub: NO_HUB })
  s.pass(20 * MINUTE)
  await s.stays(s.desktop, { hub: NO_HUB })
  await s.look()
  assert.deepEqual(s.sent(), [])
})

test('a hub that does not come back with its computer is told, a hub that does is not', async t => {
  const s = await oneHub(t)
  s.pass(5 * MINUTE)
  await s.reports(s.desktop, { hub: SET_ON, silence: { why: 'restarted', agoMs: 5 * MINUTE } })
  s.pass(10 * MINUTE - 1)
  await s.stays(s.desktop, { hub: SET_ON })
  await s.look()
  assert.deepEqual(s.sent(), [])
  s.pass(1)
  await s.look()
  assert.deepEqual(s.sent(), [STOPPED])
  s.pass(2 * DAY)
  await s.stays(s.desktop)
  s.pass(9 * MINUTE)
  await s.reports(s.desktop)
  s.pass(MINUTE)
  await s.look()
  assert.equal(s.sent().length, 1)
})

test('nothing comes when most hubs of different people fell silent at the same moment, until 10 minutes after the others are back', async t => {
  const s = await start(t)
  const people = [await s.person('an@khachhang.vn', { telegram: true }), await s.person('binh@khachhang.vn'), await s.person('chi@khachhang.vn')] as const
  const hubs = [await s.hub(people[0]), await s.hub(people[1]), await s.hub(people[2])] as const
  s.pass(20 * MINUTE)
  await s.stays(hubs[0])
  s.pass(25 * SECOND)
  await s.stays(hubs[1])
  await s.stays(hubs[2])
  s.telegramCalls.length = 0
  s.platform.mail.sent.length = 0
  s.pass(HOUR)
  await s.look()
  assert.deepEqual(s.sent(), [])
  for (const hub of hubs.slice(1)) await s.reports(hub)
  s.pass(10 * MINUTE - 1)
  for (const hub of hubs.slice(1)) await s.stays(hub)
  await s.look()
  assert.deepEqual(s.sent(), [])
  s.pass(1)
  await s.look()
  assert.deepEqual(s.sent(), ['Your hub on Desktop has been off since 10:20.'])
})

test('one hub of three that falls silent is told, and so are both hubs of one person after a power cut at home', async t => {
  const s = await start(t)
  const [an, binh] = [await s.person('an@khachhang.vn', { telegram: true }), await s.person('binh@khachhang.vn')]
  const [first, second, other] = [await s.hub(an, 'Desktop'), await s.hub(an, 'Studio'), await s.hub(binh)]
  s.pass(20 * MINUTE)
  for (const hub of [first, second, other]) await s.stays(hub)
  s.telegramCalls.length = 0
  s.platform.mail.sent.length = 0
  s.pass(10 * MINUTE)
  await s.stays(other)
  await s.look()
  assert.deepEqual(s.sent().toSorted(), ['Your hub on Desktop has been off since 10:20.', 'Your hub on Studio has been off since 10:20.'])
})

test('a hub that is back before the message leaves gets none, and the day stays free for the next time', async t => {
  const s = await oneHub(t)
  s.pass(10 * MINUTE)
  await s.conversation.lookAtHubs()
  await s.reports(s.desktop)
  await s.platform.outbox.drain()
  assert.deepEqual(s.sent(), [])
  assert.deepEqual((await s.said(s.an)).map(one => one.heldBack), ['no_longer_true'])
  s.pass(10 * MINUTE)
  await s.look()
  assert.deepEqual(s.sent(), ['Your hub on Desktop has been off since 10:30.'])
})

test('a message that Telegram did not take goes out at the next try', async t => {
  const s = await oneHub(t)
  s.pass(10 * MINUTE)
  s.telegramAnswer.next = () => ({ status: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 5 } } })
  await s.look()
  s.pass(MINUTE)
  await s.platform.outbox.drain()
  assert.equal((await s.said(s.an))[0]?.heldBack, null)
  assert.equal(s.sent().length, 2, 'the refused call and the one that went through')
})

test('at most one message a day comes for a hub, and a second outage is told when the day is over and it is still off', async t => {
  const s = await oneHub(t)
  s.pass(10 * MINUTE)
  await s.look()
  s.pass(HOUR)
  await s.reports(s.desktop)
  s.pass(2 * HOUR)
  await s.look()
  s.pass(21 * HOUR - 1)
  await s.look()
  assert.equal(s.sent().length, 1)
  s.pass(1)
  await s.look()
  assert.deepEqual(s.sent().slice(1), ['Your hub on Desktop has been off since yesterday at 11:30.'])
})

test('quiet hours and a pause hold the message, and it never comes if the hub is back by then', async t => {
  const s = await oneHub(t)
  await s.patch(s.an, { quiet: { from: '21:00', to: '07:00' } })
  s.to('2026-12-16T22:00:00Z')
  await s.stays(s.desktop)
  s.to('2026-12-17T06:59:00Z')
  await s.look()
  await s.reports(s.desktop)
  s.to('2026-12-17T07:00:00Z')
  await s.look()
  assert.deepEqual(s.sent(), [])
  s.to('2026-12-17T23:00:00Z')
  await s.stays(s.desktop)
  s.to('2026-12-18T06:59:00Z')
  await s.look()
  assert.deepEqual(s.sent(), [])
  await s.patch(s.an, { pause: 'until_on' })
  s.to('2026-12-18T07:00:00Z')
  await s.look()
  assert.deepEqual(s.sent(), [])
  await s.patch(s.an, { pause: 'off' })
  await s.look()
  assert.deepEqual(s.sent(), ['Your hub on Desktop has been off since yesterday at 23:00.'])
})

for (const [why, words] of [['asleep', 'sleeps'], ['restarted', 'is off']] as const) test(`a hub that is ${why} every night is told twice, then once that it ${words} at night, then not until a night without it`, async t => {
  const s = await oneHub(t)
  const told: number[] = []
  const night = async (day: number, isOff = true) => {
    s.to(`2026-12-${day}T23:00:00Z`)
    await s.stays(s.desktop)
    if (isOff) {
      s.pass(15 * MINUTE)
      await s.look()
    }
    s.to(`2026-12-${day + 1}T07:00:00Z`)
    if (isOff) await s.reports(s.desktop, { silence: { why, agoMs: 8 * HOUR } })
    else await s.stays(s.desktop)
    told.push(s.sent().length)
  }
  for (const day of [16, 17, 18, 19, 20]) await night(day)
  assert.deepEqual(told, [1, 2, 3, 3, 3])
  assert.deepEqual(s.sent(), [
    'Your hub on Desktop has been off since 23:00.',
    'Your hub on Desktop has been off since 23:00.',
    `Your hub on Desktop has been off since 23:00. It ${words} at night. Open its page to fix that. Legan writes about this again only after a day without it.`,
  ])
  await night(21, false)
  await night(22)
  assert.equal(s.sent().at(-1), 'Your hub on Desktop has been off since 23:00.')
  assert.equal(s.sent().length, 4)
})

test('a hub that sleeps at night is still told when it goes off in the day', async t => {
  const s = await oneHub(t)
  for (const day of [16, 17, 18, 19]) {
    s.to(`2026-12-${day}T23:00:00Z`)
    await s.stays(s.desktop)
    s.pass(15 * MINUTE)
    await s.look()
    s.to(`2026-12-${day + 1}T07:00:00Z`)
    await s.reports(s.desktop, { silence: { why: 'asleep', agoMs: 8 * HOUR } })
  }
  s.to('2026-12-20T14:00:00Z')
  await s.stays(s.desktop)
  s.pass(10 * MINUTE)
  await s.look()
  assert.equal(s.sent().at(-1), 'Your hub on Desktop has been off since 14:00.')
})

test('what went off more than two days ago is no news when the messages are turned on again', async t => {
  const s = await oneHub(t)
  await s.patch(s.an, { hubOff: false })
  s.pass(2 * DAY + 1)
  await s.patch(s.an, { hubOff: true })
  await s.look()
  assert.deepEqual(s.sent(), [])
})

test('the daily limit of notices counts for these messages too', async t => {
  const s = await oneHub(t)
  await s.patch(s.an, { dailyLimit: 1 })
  await s.hub(s.an, 'Studio')
  s.pass(MINUTE)
  await s.stays(s.desktop)
  s.pass(11 * MINUTE)
  await s.look()
  assert.equal(s.sent().length, 1)
  s.to('2026-12-17T00:00:00Z')
  await s.look()
  assert.equal(s.sent().length, 2)
})

const MEANWHILE: Array<[string, string, string, (s: Awaited<ReturnType<typeof oneHub>>) => Promise<unknown>]> = [
  ['the person turns these messages off', 'telegram', 'kind_off', s => s.patch(s.an, { hubOff: false })],
  ['the quiet hours begin', 'app', '', s => s.patch(s.an, { quiet: { from: '10:00', to: '12:00' } })],
  ['the person chooses the app for notices', 'app', '', s => s.patch(s.an, { destination: 'app' })],
]
for (const [what, channel, heldBack, does] of MEANWHILE) test(`a message that is still on its way does not leave Legan when ${what}`, async t => {
  const s = await oneHub(t)
  s.pass(10 * MINUTE)
  await s.conversation.lookAtHubs()
  await does(s)
  await s.platform.outbox.drain()
  assert.deepEqual(s.sent(), [])
  assert.deepEqual((await s.said(s.an)).map(one => [one.channel, one.heldBack ?? '']), [[channel, heldBack]])
})

test('with BOT_NOTICES off the message is only in the app', async t => {
  const s = await oneHub(t)
  s.platform.config.bot.notices = false
  s.pass(10 * MINUTE)
  await s.look()
  assert.deepEqual(s.sent(), [])
  assert.deepEqual((await s.said(s.an)).map(one => one.channel), ['app'])
})

test('nights in which only the connection was gone are not counted as nights off', async t => {
  const s = await oneHub(t)
  for (const day of [16, 17]) {
    s.to(`2026-12-${day}T23:00:00Z`)
    await s.stays(s.desktop)
    s.to(`2026-12-${day + 1}T07:00:00Z`)
    await s.reports(s.desktop, { silence: { why: 'no_internet', agoMs: 8 * HOUR } })
  }
  s.to('2026-12-18T23:00:00Z')
  await s.stays(s.desktop)
  s.pass(10 * MINUTE)
  await s.look()
  assert.deepEqual(s.sent(), ['Your hub on Desktop has been off since 23:00.'])
})

test('a computer that is connected again as a new entry says nothing about its earlier one, also while Legan asks if both are the same', async t => {
  const s = await oneHub(t)
  s.pass(MINUTE)
  const again = await s.hub(s.an)
  s.pass(11 * MINUTE)
  await s.stays(again)
  await s.look()
  assert.deepEqual(s.sent(), [])
  const answered = await s.post(`/machines/${again.machineId}/same`, s.an.headers, { earlier: s.desktop.machineId, same: false })
  assert.ok(answered.ok, String(answered.status))
  await s.look()
  assert.deepEqual(s.sent(), ['Your hub on Desktop has been off since 10:20.'])
})

test('a computer that was removed and connected again has 10 minutes to start its hub', async t => {
  const s = await oneHub(t)
  await s.machines.revoke(s.an.accountId, s.desktop.machineId)
  s.pass(HOUR)
  const { code } = await s.machines.createPairingCode(s.an.accountId)
  const again = (await (await s.post('/runner/pair', {}, { code, name: 'Desktop', os: 'Linux', previousToken: s.desktop.token })).json()) as Paired
  await s.reports(again, { hub: SET_ON })
  await s.look()
  s.pass(20 * SECOND)
  await s.reports(again)
  await s.look()
  assert.deepEqual(s.sent(), [])
})

test('a hub that is just starting when the quiet hours end is not told', async t => {
  const s = await oneHub(t)
  await s.patch(s.an, { quiet: { from: '10:00', to: '14:00' } })
  s.to('2026-12-16T13:59:50Z')
  await s.reports(s.desktop, { hub: SET_ON, silence: { why: 'restarted', agoMs: 5 * SECOND } })
  s.pass(15 * SECOND)
  await s.look()
  s.pass(5 * SECOND)
  await s.reports(s.desktop)
  await s.look()
  assert.deepEqual(s.sent(), [])
})

for (const [hours, text] of [[14, 'Your hub on Desktop has been off since yesterday at 10:20.'], [72, null]] as const) test(`a message that Telegram takes only after ${hours} hours ${text ? 'names the day' : 'is no news any more'}`, async t => {
  const s = await oneHub(t)
  s.pass(10 * MINUTE)
  s.telegramAnswer.next = () => ({ status: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: hours * 3600 - 5 } } })
  await s.look()
  s.telegramAnswer.next = null
  s.pass(hours * HOUR)
  await s.look()
  assert.deepEqual(s.sent().slice(1), text ? [text] : [])
  assert.deepEqual((await s.said(s.an)).map(one => [one.text, one.heldBack]), [[text ?? 'Your hub on Desktop has been off since 10:20.', text ? null : 'no_longer_true']])
})

test('a message does not leave Legan when hubs are closed for the workspace in between', async t => {
  const s = await oneHub(t)
  s.pass(10 * MINUTE)
  await s.conversation.lookAtHubs()
  s.platform.config.hub.mode = 'off'
  await s.platform.outbox.drain()
  assert.deepEqual(s.sent(), [])
  assert.deepEqual((await s.said(s.an)).map(one => one.heldBack), ['no_longer_true'])
})

test('a person’s computer in a workspace they joined says nothing about a hub, to them or to its owner', async t => {
  const s = await start(t)
  const [an, binh] = [await s.person('an@khachhang.vn', { telegram: true }), await s.person('binh@khachhang.vn')]
  const members = membersFor(s.platform.db, an.accountId)
  await members.allowSeveral()
  await members.join(binh.accountId, 'Admin')
  const [desktop, laptop] = [await s.hub(an), await s.hub(binh, 'Laptop', an.accountId)]
  s.pass(20 * MINUTE)
  for (const one of [desktop, laptop]) await s.stays(one)
  s.telegramCalls.length = 0
  s.platform.mail.sent.length = 0
  s.pass(5 * MINUTE)
  await s.stays(laptop, { hub: SET_ON })
  s.pass(HOUR)
  await s.look()
  assert.deepEqual(s.sent(), ['Your hub on Desktop has been off since 10:20.'])
  assert.deepEqual([(await s.said(an)).length, (await s.said(binh)).length], [1, 0])
})

test('one hub that is off is noted once, also when two servers found it before either noted it', async t => {
  const s = await oneHub(t)
  s.pass(10 * MINUTE)
  const [found] = await s.machines.hubsOff.list()
  assert.ok(found)
  const note = () => s.platform.db.tx(tx => s.machines.hubsOff.told(tx, found))
  assert.deepEqual([await note(), await note()], [true, false])
})

test('a whole weekend off is not a row of days, neither that evening nor the next day', async t => {
  const s = await oneHub(t)
  const evening = async (day: number, back: string) => {
    s.to(`2026-12-${day}T18:00:00Z`)
    await s.stays(s.desktop)
    s.pass(15 * MINUTE)
    await s.look()
    s.to(back)
    await s.reports(s.desktop, { silence: { why: 'restarted', agoMs: DAY } })
  }
  await evening(18, '2026-12-21T09:00:00Z')
  s.to('2026-12-21T14:00:00Z')
  await s.stays(s.desktop)
  s.pass(15 * MINUTE)
  await s.look()
  await s.reports(s.desktop)
  s.to('2026-12-22T15:00:00Z')
  await s.stays(s.desktop)
  s.pass(15 * MINUTE)
  await s.look()
  assert.deepEqual(s.sent(), ['18:00', '14:00', '15:00'].map(time => `Your hub on Desktop has been off since ${time}.`))
})

test('one outage of 22 hours is one day, not two', async t => {
  const s = await oneHub(t)
  s.to('2026-12-16T13:30:00Z')
  await s.stays(s.desktop)
  s.to('2026-12-17T11:30:00Z')
  await s.reports(s.desktop, { silence: { why: 'asleep', agoMs: 22 * HOUR } })
  s.to('2026-12-18T12:30:00Z')
  await s.stays(s.desktop)
  s.pass(10 * MINUTE)
  await s.look()
  assert.equal(s.sent().at(-1), 'Your hub on Desktop has been off since 12:30.')
})

for (const [what, first, last, told] of [
  ['fall silent with an older version of Legan count as a fault of Legan', OLD_HUB, null, 0],
  ['are turned off do not count as a fault of Legan', HUB, SET_OFF, 1],
] as const) test(`hubs of other people that ${what}`, async t => {
  const s = await start(t)
  const [an, binh, chi] = [await s.person('an@khachhang.vn', { telegram: true }), await s.person('binh@khachhang.vn'), await s.person('chi@khachhang.vn')]
  const [own, ...others] = [await s.hub(an), await s.hub(binh), await s.hub(chi)]
  s.pass(20 * MINUTE)
  await s.stays(own)
  for (const hub of others) await s.stays(hub, { hub: first })
  if (last) for (const hub of others) await s.reports(hub, { hub: last })
  s.telegramCalls.length = 0
  s.platform.mail.sent.length = 0
  s.pass(10 * MINUTE)
  await s.look()
  assert.equal(s.sent().length, told)
})

test('evenings on which the person turned the hub off are not counted as days off', async t => {
  const s = await oneHub(t)
  for (const day of [16, 17]) {
    s.to(`2026-12-${day}T23:00:00Z`)
    await s.stays(s.desktop)
    await s.reports(s.desktop, { hub: SET_OFF })
    s.to(`2026-12-${day + 1}T07:00:00Z`)
    await s.reports(s.desktop)
  }
  s.to('2026-12-18T23:00:00Z')
  await s.stays(s.desktop)
  s.pass(10 * MINUTE)
  await s.look()
  assert.deepEqual(s.sent(), ['Your hub on Desktop has been off since 23:00.'])
})
