import assert from 'node:assert/strict'
import test from 'node:test'
import type { Hub, HubCaller, HubRefusal, HubRefusalReason, HubUse } from '../../../../shared/index.ts'
import { alsoEnded, callerRows, crumbLabel, guestRows, hubView, kindsUsing, offersOf, refusalText, removalText, removeEnding, servesText, signInsOn, stopEnding, usedRows, usedView } from './hubFacts.ts'

const NOW = new Date('2026-12-24T13:20:00.000Z')
const before = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString()
const computer = (id: string, name: string, status: 'online' | 'offline' = 'online') => ({ id, name, status, lastSeenAt: before(status === 'online' ? 0 : 62) })
const DESKTOP = computer('desktop', 'Desktop')
const LAPTOP = computer('laptop', 'Laptop')
const STUDIO = computer('studio', 'Studio')
const caller = (more: Partial<HubCaller> = {}): HubCaller => ({ join: 'join-1', machine: 'laptop', name: 'Laptop', state: 'joined', refusal: null, lastUsedAt: null, ...more })
const hub = (callers: HubCaller[] = [], more: Partial<Hub> = {}): Hub => ({
  id: 'desktop', machine: 'desktop', on: true, address: '100.64.0.9:47820', version: null, callers,
  accounts: [{ id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }], ...more,
})
const laptop = (one: HubCaller | null, { on = true, computers = [DESKTOP, LAPTOP], others = [] as Hub[] } = {}) => {
  const own = hub(one ? [one] : [], { on })
  const row = callerRows(own, [own, ...others], computers, NOW).find(({ machine }) => machine === 'laptop')!
  return [row.line, row.actions.join(' ')]
}

test('a row says what the computer has with this hub, and what one press does', () => {
  assert.deepEqual(laptop(null), ['Doesn’t use this hub.', 'use'])
  assert.deepEqual(laptop(caller()), ['Not used yet.', 'stop'])
  assert.deepEqual(laptop(caller({ lastUsedAt: before(20) })), ['Used in the last half hour.', 'stop'])
  assert.deepEqual(laptop(caller({ lastUsedAt: before(125) })), ['Last used 2 hours ago.', 'stop'])
  for (const state of ['asked', 'offered'] as const) assert.deepEqual(laptop(caller({ state })), ['Checking both computers with Tailscale.', 'cancel'])
  assert.deepEqual(laptop(caller({ state: 'refused', refusal: { by: 'caller', reason: 'tailscale_off' } })), ['Tailscale is off on Laptop. Turn it on and try again.', 'again'])
})

test('a join that waits names the computer it waits for', () => {
  const away = (...names: string[]) => [DESKTOP, LAPTOP].map(one => names.includes(one.name) ? computer(one.id, one.name, 'offline') : one)
  assert.equal(laptop(caller({ state: 'asked' }), { computers: away('Laptop') })[0], 'Waiting for Laptop to come back.')
  assert.equal(laptop(caller({ state: 'offered' }), { computers: away('Laptop', 'Desktop') })[0], 'Waiting for Desktop to come back.')
  assert.equal(laptop(caller({ state: 'offered' }), { on: false })[0], 'Waiting until the hub on Desktop is on.')
})

test('a joined computer the hub turned away reads as refused', () => {
  assert.deepEqual(laptop(caller({ refusal: { by: 'hub', reason: 'other_device' } })), ['Tailscale now shows another device in place of Laptop. Check Laptop in Tailscale, then try again.', 'again stop'])
})

test('a computer on another hub is told which one this hub replaces, and a refused join there counts for nothing', () => {
  const at = (one: HubCaller) => hub([one], { id: 'studio', machine: 'studio' })
  const computers = [DESKTOP, LAPTOP, STUDIO]
  assert.deepEqual(laptop(null, { computers, others: [at(caller())] }), ['Uses the hub on Studio. This hub would replace it.', 'use'])
  assert.equal(laptop(null, { computers, others: [at(caller({ state: 'refused', refusal: { by: 'hub', reason: 'tagged' } }))] })[0], 'Doesn’t use this hub.')
})

test('a Windows computer is never offered the hub, never counted as using it, and can still end a join', () => {
  const PC = { ...computer('laptop', 'Laptop'), os: 'Windows 11' }
  const says = (one: HubCaller | null) => laptop(one, { computers: [DESKTOP, PC] })
  const line = 'Runs Windows. Legan can’t send its work through a hub yet.'
  assert.deepEqual([says(null), says(caller()), says(caller({ state: 'offered' })), says(caller({ state: 'refused', refusal: { by: 'hub', reason: 'tagged' } }))], [[line, ''], [line, 'stop'], [line, 'cancel'], [line, '']])
  assert.equal(says(caller({ refusal: { by: 'hub', reason: 'other_device' } }))[1], 'stop')
  assert.equal(hubView(hub([caller()]), [DESKTOP, PC], NOW).line, '1 account. No computer uses it yet.')
})

test('the hub’s own computer has a row only when it uses its own hub', () => {
  const names = (own: Hub) => callerRows(own, [own], [DESKTOP, LAPTOP], NOW).map(({ name }) => name)
  assert.deepEqual(names(hub()), ['Laptop'])
  assert.deepEqual(names(hub([caller({ machine: 'desktop', name: 'Desktop' })])), ['Desktop', 'Laptop'])
})

test('every reason names a computer and a way out, and a reason of a newer server still reads', () => {
  const reasons: HubRefusalReason[] = ['other_user', 'tagged', 'subnet_router', 'not_found', 'tailscale_off', 'other_device', 'removed_on_hub', 'too_old', 'windows_hub']
  const texts = reasons.flatMap(reason => (['caller', 'hub'] as const).map(by => refusalText({ by, reason }, 'Laptop', 'Desktop')))
  for (const text of texts) assert.match(text, /(?:Laptop|Desktop).*\. \w.*\.$/)
  assert.equal(new Set(reasons.map(reason => refusalText({ by: 'hub', reason }, 'Laptop', 'Desktop'))).size, reasons.length)
  assert.equal(refusalText({ by: 'hub', reason: 'tailscale_off' }, 'Laptop', 'Desktop'), 'Tailscale is off on Desktop. Turn it on and try again.')
  assert.equal(refusalText({ by: 'hub', reason: 'not_found' }, 'Laptop', 'Desktop'), 'Tailscale on Desktop doesn’t know Laptop. Sign in to both with the same Tailscale account, then try again.')
  assert.equal(refusalText({ by: 'caller', reason: 'a_new_one' } as unknown as HubRefusal, 'Laptop', 'Desktop'), 'Laptop refused. Check Tailscale on both computers, then try again.')
})

test('a refusal between two computers of the same name says which one is the hub', () => {
  const twin = computer('laptop', 'Desktop')
  const says = (refusal: HubRefusal) => laptop(caller({ state: 'refused', refusal }), { computers: [DESKTOP, twin] })[0]
  assert.equal(says({ by: 'hub', reason: 'other_user' }), 'Desktop and Desktop (the hub) use different Tailscale accounts. Sign in to both with the same one, then try again.')
  assert.equal(says({ by: 'hub', reason: 'not_found' }), 'Tailscale on Desktop (the hub) doesn’t know Desktop. Sign in to both with the same Tailscale account, then try again.')
  assert.equal(says({ by: 'caller', reason: 'tailscale_off' }), 'Tailscale is off on Desktop. Turn it on and try again.')
  const own = hub([caller({ machine: 'desktop', name: 'Desktop', state: 'refused', refusal: { by: 'hub', reason: 'tagged' } })])
  assert.equal(callerRows(own, [own], [DESKTOP], NOW)[0]!.line, 'Desktop has a tag in Tailscale, so it belongs to nobody there. Remove the tag, then try again.')
})

test('the hub is off, offline or online, and counts only computers that can use it', () => {
  const says = (own: Hub, computers = [DESKTOP, LAPTOP]) => { const { label, line } = hubView(own, computers, NOW); return [label, line] }
  assert.deepEqual(says(hub([caller(), caller({ join: 'b', refusal: { by: 'hub', reason: 'tagged' } }), caller({ join: 'c', state: 'asked' })])), ['Online', '1 account. 1 computer uses it.'])
  assert.deepEqual(says(hub([], { accounts: [] })), ['Online', 'No account yet. No computer uses it yet.'])
  assert.deepEqual(says(hub([caller()], { on: false })), ['Off', 'No computer can use its accounts until it’s on again.'])
  assert.deepEqual(says(hub(), [computer('desktop', 'Desktop', 'offline')]), ['Offline', 'Last seen 1 hour ago.'])
  assert.equal(says(hub(), [])[0], 'Offline')
})

test('an account names the program its form serves', () => {
  assert.deepEqual((['anthropic', 'responses', 'chat', 'newer_form' as never] as const).map(form => servesText({ form })), ['Claude Code', 'Codex', 'other tools', 'other tools'])
})

test('a long hub name leaves the top bar', () => {
  assert.deepEqual(['Desktop', 'ProductionAndPublishingWorkstation', undefined].map(name => crumbLabel(name)), ['Hub on Desktop', 'Hub', 'Hub'])
  assert.deepEqual(['Mira', null].map(name => crumbLabel(name, 'of')), ['Mira’s hub', 'Hub'])
})

test('removing a computer says what ends for its hub', () => {
  assert.equal(removalText('studio', [hub([caller()])]), null)
  const leaves = 'Its access ends as soon as the hub hears from Legan. The hub finishes any answer already in progress. To end it at once, run ~/.legan/bin/legan hub forget with its name on the hub.'
  assert.equal(removalText('laptop', [hub([caller()], { guests: [guest()], allowed: [] })]), leaves)
  assert.equal(removalText('laptop', [hub([caller()], { guests: [guest({ computer: 'laptop' })], allowed: [] })]), `${leaves} This also ends the access of your teammate An (laptop).`)
  assert.equal(removalText('laptop', [hub([caller()])]), `${leaves} This ends the access of every computer and teammate with this name.`)
  assert.equal(removalText('desktop', [hub([caller()])]), 'Computers that use its hub can’t use it any more.')
})

test('the hub page names every kind of work that is set to it, also the conversation with Legan', () => {
  const to = { agent: 'claude', source: 'claude/hub/desktop', model: null } as const
  const both = ['claude/hub/desktop', 'codex/hub/desktop']
  assert.equal(kindsUsing(both, { chat: to, message: to, thread: to, build: to }), 'Issues, chats and tools; Mail and Telegram; The conversation with Legan; Builds')
  assert.equal(kindsUsing(both, { chat: { ...to, agent: 'codex', source: 'codex/hub/desktop' }, build: to }), 'Issues, chats and tools; Builds')
  assert.equal(kindsUsing(both, { thread: { ...to, source: 'claude/hub/studio' } }), '')
})

const guest = (more: Partial<NonNullable<Hub['guests']>[number]> = {}) => ({ id: 'guest_1', name: 'An', computer: 'an-laptop', lastUsedAt: null, removed: false, by: 'code' as const, limit: null, used: null, reached: false, ...more })

test('a teammate is named with their computer, and one without a readable name can still be told', () => {
  const says = (own: Hub, computers = [DESKTOP]) => guestRows(own, hubView(own, computers, NOW), NOW)?.map(({ name, mark, lines }) => [name, mark?.label ?? null, lines.join(' ')])
  assert.deepEqual(says(hub([], { guests: [guest({ lastUsedAt: before(125) }), guest({ id: 'guest_2', name: null, computer: null })] })), [['An', null, 'On an-laptop. Last used 2 hours ago.'], ['Teammate without a readable name', null, 'Not used yet.']])
  const removed = { guests: [guest({ removed: true })] }
  assert.deepEqual(says(hub([], removed)), [['An', 'Removing…', 'Ends as soon as the hub hears from Legan.']])
  assert.deepEqual(says(hub([], { ...removed, on: false }))![0]![2], 'The hub is off, so they can’t use it. When it’s on again, their access ends as soon as it hears from Legan.')
  assert.deepEqual(says(hub([], removed), [computer('desktop', 'Desktop', 'offline')])![0]![2], 'Waiting for Desktop to come back. Until it hears from Legan, they may still use the hub.')
  assert.deepEqual([says(hub([], { guests: [] })), says(hub())], [[], undefined])
})

const TOKENS = { tokens: { max: 500, per: 'day' as const }, requests: null }
const LATER = new Date(NOW.getTime() + 60 * 60_000).toISOString()
const guestRow = (one: NonNullable<Hub['guests']>[number]) => {
  const own = hub([], { guests: [one] })
  return guestRows(own, hubView(own, [DESKTOP], NOW), NOW)![0]!
}
const rowFor = (more: Parameters<typeof guest>[0]) => guestRow(guest(more))

test('a person let in with a command has no Remove, is told how their access ends, and can have a limit', () => {
  assert.deepEqual([rowFor({ by: 'code' }).removable, rowFor({ by: 'command' }).removable], [true, false])
  const row = rowFor({ by: 'command', limit: TOKENS, used: { tokens: 1, until: LATER } })
  assert.deepEqual([row.lines.at(-1), row.limit], ['They were let in with a command. To end their access, run ~/.legan/bin/legan hub forget with their name on Desktop.', TOKENS])
})

test('a limit can be set only when the hub’s limits are known, also while a change waits', () => {
  const { limit: _, ...unknown } = guest()
  const wanted = { limit: TOKENS }
  assert.deepEqual([guestRow(unknown).limit, guestRow({ ...unknown, wanted }).limit], [undefined, undefined])
  assert.deepEqual([rowFor({}).limit, rowFor({ wanted }).limit], [null, TOKENS])
})

test('a token limit without a count is marked, and a limit of requests alone is not', () => {
  const mark = (more: Parameters<typeof guest>[0]) => rowFor(more).mark
  assert.deepEqual(mark({ limit: TOKENS }), { tone: 'error', label: 'Can’t count' })
  assert.deepEqual(mark({ limit: TOKENS, reached: true }), { tone: 'error', label: 'Can’t count' })
  assert.deepEqual([mark({ limit: TOKENS, used: { tokens: 0, until: LATER } }), mark({ limit: { tokens: null, requests: 2 } })], [null, null])
})

test('a reached limit reads as reached only until its time, for the owner and for the teammate', () => {
  const owner = (until: string) => rowFor({ limit: TOKENS, used: { tokens: 512, until }, reached: true }).mark?.label ?? null
  assert.deepEqual([owner(LATER), owner(NOW.toISOString()), owner(before(1))], ['Limit reached', null, null])
  const teammate = (until: string) => {
    const { state, tone, label, line } = usedView({ id: 'laptop', machine: 'laptop', mark: 'guest_1', name: 'Mira', state: 'answers', limited: { until }, forms: [] }, [LAPTOP], NOW)
    return [state, tone, label, line]
  }
  assert.deepEqual(teammate(LATER).slice(0, 3), ['limited', 'pending', 'Limit reached'])
  for (const until of [NOW.toISOString(), before(1)]) assert.deepEqual(teammate(until), ['answers', 'review', 'Online', 'Laptop uses it.'], until)
})

test('the count of who uses a hub has computers and teammates, without a teammate who was removed', () => {
  const line = (callers: HubCaller[], guests: Hub['guests'] & object) => hubView(hub(callers, { guests }), [DESKTOP], NOW).line
  assert.equal(line([caller()], [guest(), guest({ removed: true })]), '1 account. 1 computer and 1 teammate use it.')
  assert.equal(line([], [guest()]), '1 account. 1 teammate uses it.')
  assert.equal(line([], [guest({ removed: true })]), '1 account. No computer uses it yet.')
})

test('the hub of another person says how it is, and never guesses while its computer is offline', () => {
  const says = (state: HubUse['state'], status: 'online' | 'offline' = 'online', name: string | null = 'Mira') => {
    const view = usedView({ id: 'laptop', machine: 'laptop', mark: 'guest_1', name, state, limited: null, forms: [] }, [computer('laptop', 'Laptop', status)])
    return [view.title, view.label, view.line]
  }
  assert.deepEqual(says('answers'), ['Mira’s hub', 'Online', 'Laptop uses it.'])
  assert.deepEqual(says('silent'), ['Mira’s hub', 'Doesn’t answer', 'Laptop can’t reach it now.'])
  assert.deepEqual(says('refused', 'offline'), ['Mira’s hub', 'Refused', 'It no longer accepts Laptop, so no work goes through it.'])
  assert.deepEqual(says('answers', 'offline', null), ['Another person’s hub', 'Not known', 'Legan hears about this hub from Laptop, which is offline.'])
})

test('the row of another person’s hub has the name on its page, and names the computer that uses it when two would read the same', () => {
  const names = (...uses: [string, string | null][]) => usedRows(uses.map(([machine, name]) => ({ id: machine, machine, mark: `guest_${machine}`, name, state: 'answers', limited: null, forms: [] })), [DESKTOP, LAPTOP, STUDIO], NOW).map(row => row.by === null ? row.title : `${row.title} for ${row.by}`)
  assert.deepEqual(names(['laptop', 'Mira'], ['studio', null]), ['Mira’s hub', 'Another person’s hub'])
  assert.deepEqual(names(['laptop', 'Mira'], ['studio', 'Mira'], ['desktop', 'An']), ['Mira’s hub for Laptop', 'Mira’s hub for Studio', 'An’s hub'])
  assert.deepEqual(names(['laptop', null], ['studio', null]), ['Another person’s hub for Laptop', 'Another person’s hub for Studio'])
})

test('a hub offers a teammate only what an agent that goes through a hub can use there', () => {
  const said = (...forms: [Parameters<typeof offersOf>[0][number]['form'], 'key' | 'local'][]) => offersOf(forms.map(([form, kind]) => ({ form, kind }))).map(({ name, by }) => `${name}: ${by}`)
  assert.deepEqual([said(['chat', 'local'], ['anthropic', 'local'], ['anthropic', 'key'], ['anthropic', 'key']), said(['anthropic', 'key'], ['chat', 'local']), said(['anthropic', 'local'])], [['Claude Code: API key and local model'], ['Claude Code: API key'], ['Claude Code: Local model']])
  assert.deepEqual([said(['responses', 'key'], ['chat', 'local']), said(['responses', 'local'], ['anthropic', 'key'])], [['Codex: API key'], ['Claude Code: API key', 'Codex: Local model']])
  assert.deepEqual([said(['chat', 'local']), said()], [[], []])
})

test('removing a computer that uses the hub of another person says who still lists it', () => {
  const uses = (state: HubUse['state']): HubUse[] => [{ id: 'laptop', machine: 'laptop', mark: 'guest_1', name: 'Mira', state, limited: null, forms: [] }]
  assert.equal(removalText('laptop', [], uses('silent')), 'Mira’s hub lists it until the hub’s owner removes it.')
  assert.equal(removalText('laptop', [], uses('refused')), null)
})

test('removing the computer of a hub says that teammates keep their access and how to end it, also for one whose removal the hub hasn’t heard', () => {
  const hub = (guests?: Hub['guests']): Hub => ({ id: 'desktop', machine: 'desktop', on: true, address: '', version: null, accounts: [], callers: [], ...(guests && { guests }) })
  const guest = { id: 'guest_1', name: 'An', computer: null, lastUsedAt: null, removed: false, by: 'code' as const, used: null, reached: false }
  const plain = 'Computers that use its hub can’t use it any more.'
  const more = `${plain} Teammates keep their access to its hub while it’s on. To end that, run ~/.legan/bin/legan hub forget there with each name, or turn off the hub.`
  assert.deepEqual([hub(), hub([]), hub([guest]), hub([{ ...guest, removed: true }])].map(one => removalText('desktop', [one])), [plain, plain, more, more])
  assert.equal(removalText('desktop', [{ ...hub([guest]), guestsEnd: true }]), `${plain} Teammates can go on using its hub for up to 60 minutes. To end that at once, run ~/.legan/bin/legan hub forget there with each name, or turn off the hub.`)
  assert.equal(removalText('laptop', [hub([guest])]), null)
})

test('the question before a computer stops using a hub says when its access ends, how to end it at once and what happens to work that waits', () => {
  const lent = hub([caller()])
  const online = stopEnding(lent, { name: 'Desktop', state: 'online' }, 'laptop', 'Laptop')
  assert.equal(online.ends, 'Its access ends as soon as the hub hears from Legan. The hub finishes any answer already in progress.')
  assert.deepEqual([online.forget, stopEnding(hub([caller({ name: 'Mira’s "$HOME" d\'or' })]), { name: 'Desktop', state: 'online' }, 'laptop', 'Laptop').forget], ['forget "Laptop"', `forget 'Mira’s "$HOME" d'\\''or'`])
  assert.match(online.after, /Work that waits for the hub then goes on only on another computer that uses it, or after you send it to another account\.$/)
})

test('while the hub’s computer is offline the question says that its access has no last moment', () => {
  const away = { name: 'Desktop', state: 'offline' } as const
  assert.match(stopEnding(hub([caller()]), away, 'laptop', 'Laptop').ends, /^Desktop is offline in Legan\. If its hub still runs, Laptop can go on using it until the hub hears from Legan again, with no time limit\./)
  assert.match(stopEnding(hub([caller({ machine: 'desktop', name: 'Desktop' })]), away, 'desktop', 'Desktop').ends, /^Desktop is offline\. Its access ends as soon as/)
})

test('a teammate’s access ends after 60 minutes at the latest, but only where the hub keeps that limit', () => {
  const [online, away] = [{ name: 'Desktop', state: 'online' }, { name: 'Desktop', state: 'offline' }] as const
  const [keeps, old] = [hub([], { guests: [guest()], guestsEnd: true }), hub([], { guests: [guest()] })]
  assert.match(removeEnding(guest(), keeps, online).ends, /^Their access ends as soon as the hub hears from Legan, and after 60 minutes at the latest\./)
  assert.match(removeEnding(guest(), keeps, away).ends, /An can go on using it for up to 60 minutes after it last heard from Legan\./)
  for (const view of [online, away]) assert.doesNotMatch(removeEnding(guest(), old, view).ends, /60/)
  assert.deepEqual([removeEnding(guest(), old, online).forget, removeEnding(guest({ name: null }), old, online).forget], ['forget "An"', null])
})

test('the question names everybody else whom the command would end, because it goes by the name alone', () => {
  const minh = guest({ id: 'guest_2', name: 'Minh', computer: 'LAPTOP' })
  const twin = caller({ join: 'join-2', machine: 'old', name: 'laptop' })
  const stopping = (callers: HubCaller[], guests?: Hub['guests']) => stopEnding(hub([caller(), ...callers], guests && { guests, allowed: [] }), { name: 'Desktop', state: 'online' }, 'laptop', 'Laptop').also
  assert.equal(stopping([caller({ join: 'join-3', machine: 'studio', name: 'Studio' })], [guest()]), null)
  assert.equal(stopping([twin], []), 'This also ends the access of your other computer laptop.')
  assert.equal(stopping([twin, { ...twin, machine: 'older', state: 'offered' }], []), 'This also ends the access of 2 other computers of yours with this name.')
  assert.equal(stopping([], [guest({ name: 'Laptop', computer: null })]), 'This also ends the access of your teammate Laptop.')
  assert.equal(stopping([], [minh]), 'This also ends the access of your teammate Minh (LAPTOP).')
  assert.equal(stopping([twin], [{ ...minh, name: null }]), 'This also ends the access of your other computer laptop and a teammate on LAPTOP.')
  assert.equal(stopping([{ ...twin, state: 'asked' }, { ...twin, state: 'refused' }], [{ ...minh, removed: true }]), null)
  assert.equal(stopping([]), 'This ends the access of every computer and teammate with this name.')
})

test('removing a teammate names the computers and the other teammates with that name, never the teammate again', () => {
  const removing = (one: ReturnType<typeof guest>, callers: HubCaller[], others: ReturnType<typeof guest>[] = []) => removeEnding(one, hub(callers, { guests: [one, ...others], allowed: [] }), { name: 'Desktop', state: 'online' }).also
  assert.equal(removing(guest({ name: 'An', computer: 'an' }), [caller()]), null)
  assert.equal(removing(guest(), [caller({ name: 'an' })], [guest({ id: 'guest_2', computer: 'an-desktop' })]), 'This also ends the access of your computer an and your teammate An (an-desktop).')
  assert.equal(removing(guest({ name: null }), [caller()]), null)
  assert.equal(alsoEnded(hub([caller()]), 'An', { guest: 'guest_1' }), 'This ends the access of every computer and teammate with this name.')
})

test('the question names a device that a command let in under the same name', () => {
  const stopping = (allowed: Hub['allowed'], guests: Hub['guests'] = []) => stopEnding(hub([caller()], { guests, allowed }), { name: 'Desktop', state: 'online' }, 'laptop', 'Laptop').also
  const devices = [{ id: 'a', name: 'LAPTOP' }, { id: 'b', name: 'Tablet' }]
  assert.equal(stopping(devices), 'This also ends the access of the device LAPTOP that you allowed with a command.')
  assert.equal(stopping([devices[1]!]), null)
  assert.equal(stopping(devices, [guest({ name: 'Minh', computer: 'laptop' })]), 'This also ends the access of the device LAPTOP that you allowed with a command and your teammate Minh (laptop).')
  assert.equal(removeEnding(guest({ name: 'Tablet' }), hub([], { guests: [], allowed: devices }), { name: 'Desktop', state: 'online' }).also, 'This also ends the access of the device Tablet that you allowed with a command.')
})

test('while a hub does not say which devices a command let in, the question says it as a rule', () => {
  const rule = 'This ends the access of every computer and teammate with this name.'
  const known = hub([caller()], { guests: [guest({ computer: 'laptop' })] })
  assert.equal(stopEnding(known, { name: 'Desktop', state: 'online' }, 'laptop', 'Laptop').also, rule)
  assert.equal(alsoEnded(known, 'An', { guest: 'guest_1' }), rule)
})

test('a hub that may need its next version says how its computer gets it', () => {
  const next = (more: object = {}) => hubView(hub(), [{ ...DESKTOP, ...more }], NOW).next
  assert.equal(next(), 'It may need its next version, which it installs by itself.')
  assert.equal(next({ notTaken: { version: '9.0.0', why: 'needs_command' }, updateCommand: 'update' }), 'It may need its next version. The computer’s page shows the command for it.')
  assert.equal(hubView(hub(), [], NOW).next, next())
})

test('the line of a hub counts the sign-ins on its computer with its keys', () => {
  const accounts = [{ machine: 'desktop', state: 'ready' }, { machine: 'desktop', state: 'disconnected' }, { machine: 'laptop', state: 'ready' }] as const
  assert.equal(signInsOn(hub(), accounts), 1)
  assert.equal(signInsOn(hub(), undefined), 0)
  assert.match(hubView(hub(), [DESKTOP], NOW, 1).line, /^2 accounts\./)
  assert.match(hubView(hub([], { accounts: [] }), [DESKTOP], NOW, 1).line, /^1 account\./)
  assert.equal(hubView(hub([], { accounts: [] }), [DESKTOP], NOW, null).line, 'No computer uses it yet.')
  assert.match(hubView(hub(), [DESKTOP], NOW, null).line, /^1 account\./)
})
