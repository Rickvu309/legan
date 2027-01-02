import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Hub, HubAccount, HubUse } from '../../../../shared/index.ts'
import { capital, hubEnding, hubPlaces, hubStandsIn, isHubSource } from './hubs.ts'

const ended = (reason: string | null, more: Partial<Parameters<typeof hubEnding>[0]> = {}) => hubEnding({ reason, source: 'claude/hub/desktop', label: 'the hub on Desktop', agent: 'claude', computer: 'Laptop', ...more })

const KEY: HubAccount = { id: 'k', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }
const LOCAL: HubAccount = { ...KEY, id: 'l', kind: 'local' }
const COMPUTERS = [{ id: 'desktop', name: 'Desktop', status: 'online' }, { id: 'laptop', name: 'Laptop', status: 'online' }] as const
const joined = (more = {}) => ({ join: 'j1', machine: 'laptop', name: 'Laptop', state: 'joined', refusal: null, lastUsedAt: null, ...more }) as const
const hub = (more: Partial<Hub> = {}): Hub => ({ id: 'desktop', machine: 'desktop', on: true, address: '100.64.0.9:47820', version: null, accounts: [KEY], callers: [joined()], ...more })
const inUse = (more: Partial<HubUse> = {}): HubUse => ({ id: 'laptop', machine: 'laptop', mark: 'guest_1', name: 'Mira', state: 'answers', limited: null, forms: [{ form: 'anthropic', kind: 'key' }], ...more })
const ofMira = (more: Partial<HubUse> = {}) => hubPlaces([], [inUse(more)], COMPUTERS)[0]!

const OPENAI: HubAccount = { ...KEY, id: 'o', label: 'OpenAI key', form: 'responses' }
const claudes = (...at: Parameters<typeof hubPlaces>) => hubPlaces(...at).filter(({ agent }) => agent === 'claude')

test('a hub has a place for each agent that can go through it, and each says only what its own accounts give', () => {
  const said = (...accounts: HubAccount[]) => hubPlaces([hub({ accounts })], [], COMPUTERS).map(({ source, agent, serves, cost }) => [source, agent, serves, cost])
  assert.deepEqual(said(LOCAL, OPENAI), [['claude/hub/desktop', 'claude', true, null], ['codex/hub/desktop', 'codex', true, 'Charged per use']])
  assert.deepEqual(said(KEY, { ...OPENAI, on: false }), [['claude/hub/desktop', 'claude', true, 'Charged per use'], ['codex/hub/desktop', 'codex', false, null]])
  assert.deepEqual(hubPlaces([], [inUse({ forms: [{ form: 'responses', kind: 'key' }, { form: 'chat', kind: 'local' }] })], COMPUTERS).map(({ source, serves, cost }) => [source, serves, cost]), [['claude/hub/guest_1', false, null], ['codex/hub/guest_1', true, 'Its owner pays']])
})

test('a hub is saved under the key the server gives it, and a sign-in is never taken for one', () => {
  assert.deepEqual(claudes([hub()], [inUse({ machine: 'studio' })], COMPUTERS).map(({ source }) => source), ['claude/hub/desktop', 'claude/hub/guest_1'])
  assert.deepEqual(['claude/hub/mach_1', 'claude/mark/one', 'claude/hub/', 'agac_1/3', null].map(source => isHubSource(source)), [true, false, false, false, false])
  assert.deepEqual(['claude/hub/guest_1', 'claude/hub/mach_1', null].map(source => isHubSource(source, 'guest')), [true, false, false])
})

test('a label starts a sentence with a capital, whatever its first word', () => {
  assert.deepEqual(['the hub on Desktop', 'hub on máy trạm', 'ổ chính', 'Workstation', ''].map(capital), ['The hub on Desktop', 'Hub on máy trạm', 'Ổ chính', 'Workstation', ''])
})

test('a hub that nobody named says why, before the work and after it', () => {
  const there = { because: 'no_sign_in_there', agent: 'claude', computer: 'Laptop' } as const
  assert.equal(hubStandsIn(there, { label: 'the hub on Desktop' }), 'Laptop has no connected Claude Code account, so this runs through the hub on Desktop.')
  assert.equal(hubStandsIn(there, null), 'Laptop had no connected Claude Code account, so the hub was used.')
  assert.equal(hubStandsIn({ ...there, computer: null }, null), 'The computer had no connected Claude Code account, so the hub was used.')
  assert.equal(hubStandsIn({ ...there, because: 'no_sign_in' }, { label: 'the hub on Desktop' }), 'None of your computers has a connected Claude Code account, so this runs through the hub on Desktop.')
  assert.equal(hubStandsIn({ ...there, because: 'no_sign_in' }, null), 'None of your computers had a connected Claude Code account, so the hub was used.')
})

test('a computer keeps the name its person gave it, also as the first word', () => {
  assert.equal(hubStandsIn({ because: 'no_sign_in_there', agent: 'claude', computer: 'iMac' }, null), 'iMac had no connected Claude Code account, so the hub was used.')
  assert.equal(ended('hub_left', { computer: 'máy trạm' })?.title, 'máy trạm stopped using the hub on Desktop')
})

test('the price counts only the accounts Claude Code can use there', () => {
  const said = (accounts: HubAccount[]) => {
    const [place] = hubPlaces([hub({ accounts })], [], COMPUTERS)
    return [place!.price, hubStandsIn({ because: 'no_sign_in_there', agent: 'claude', computer: 'Laptop' }, place!).split('on Desktop.')[1]]
  }
  assert.deepEqual(said([KEY]), ['The hub on Desktop uses an API key, so your provider charges per use.', ' It uses an API key, so your provider charges per use.'])
  assert.deepEqual(said([KEY, LOCAL]), ['When the hub on Desktop uses an API key, your provider charges per use.', ' When it uses an API key, your provider charges per use.'])
  assert.deepEqual(said([LOCAL, { ...KEY, on: false }, { ...KEY, form: 'responses' }]), ['The hub on Desktop uses a local model.', ''])
  assert.deepEqual(said([]), [null, ''])
})

test('a hub of another person is named after them, and its owner pays', () => {
  assert.deepEqual([ofMira().label, ofMira({ name: null }).label], ['Mira’s hub', 'another person’s hub'])
  assert.equal(ofMira().price, 'Mira’s hub uses an API key, so its owner pays for your use.')
})

test('who can use a hub follows what each side said last', () => {
  const users = (...at: Parameters<typeof hubPlaces>) => claudes(...at).map(({ source, users }) => [source, ...users])
  assert.deepEqual(users([hub()], [], COMPUTERS), [['claude/hub/desktop', 'laptop']])
  assert.deepEqual(users([hub({ callers: [joined({ refusal: { by: 'hub', reason: 'tagged' } })] })], [], COMPUTERS), [['claude/hub/desktop']])
  assert.deepEqual(users([], [inUse({ state: 'silent' })], COMPUTERS), [['claude/hub/guest_1', 'laptop']])
  assert.deepEqual(users([], [inUse({ state: 'refused' })], COMPUTERS), [])
  assert.deepEqual(users([hub()], [inUse()], COMPUTERS), [['claude/hub/desktop', 'laptop']])
  assert.deepEqual(users(undefined, undefined, undefined), [])
})

test('when the hub of another person ends a job, the way on goes through its owner', () => {
  const said = (reason: string) => ended(reason, { source: 'claude/hub/guest_1', label: 'Mira’s hub' })!
  assert.deepEqual(said('hub_off'), { title: 'Lost contact with Mira’s hub', text: 'Ask its owner to check that its computer is awake and the hub is on, then try again. Anything it had written is kept on Laptop.' })
  assert.deepEqual(said('hub_refused'), { title: 'Mira’s hub refused Laptop', text: 'Legan doesn’t move this to your own account by itself. Ask the hub’s owner for a new code, then choose the hub again. Anything it had written is kept on Laptop.' })
  for (const reason of ['hub_off', 'hub_no_account', 'hub_account_refused']) assert.match(said(reason).text, /^Ask its owner .* then try again\./)
  assert.equal(said('hub_left').text, 'Legan doesn’t move this to your own account by itself. Ask the hub’s owner for a new code, then choose the hub again.')
  const gone = (more: Parameters<typeof ended>[1]) => ended('hub_left', { source: 'claude/hub/guest_1', label: 'Mira’s hub', ...more })!.text
  assert.equal(gone({ sendsOn: true }), 'Legan doesn’t move this to your own account by itself. Send this to another account, or ask the hub’s owner for a new code and choose the hub again.')
  assert.equal(gone({ kind: 'build' }), 'Legan doesn’t move this to your own account by itself. Choose another account on the work order, or ask the hub’s owner for a new code and choose the hub again.')
  assert.match(ended('account_changed', { source: 'claude/hub/guest_1', label: 'Mira’s hub' })!.text, /settings on Laptop and remove it/)
})

test('a limit that a teammate’s hub names is reached only until its time', () => {
  const now = new Date('2026-12-24T10:00:00.000Z')
  const at = (more: Partial<HubUse>) => { const [place] = hubPlaces([], [inUse(more)], COMPUTERS, now); return [place!.state, place!.until] }
  const until = '2026-12-24T17:00:00.000Z'
  assert.deepEqual(at({ limited: { until } }), ['limited', until])
  assert.deepEqual(at({ limited: { until: '2026-12-24T10:00:00.000Z' } }), ['answers', null])
  assert.deepEqual(at({ limited: { until }, state: 'silent' }), ['silent', null])
  assert.deepEqual(hubPlaces([], [inUse({ limited: { until }, state: 'refused' })], COMPUTERS, now), [])
})

test('a teammate at a limit isn’t told that every account rests, because it may be their own limit', () => {
  const said = (more = {}) => ended('plan_limit', { source: 'claude/hub/guest_1', label: 'Mira’s hub', ...more })!
  assert.deepEqual(said(), { title: 'Limit reached on Mira’s hub', text: 'Wait until it starts again, or ask its owner. Anything it had written is kept on Laptop.' })
  assert.match(said({ sendsOn: true }).text, /^Wait until it starts again, or ask its owner\. Or send this to another account\./)
  assert.match(said({ limit: { resetsAt: '2999-12-24T14:00:00.000Z' }, kind: 'build' }).text, /^Build again then, or ask its owner\. Or choose another account on the work order\./)
  assert.match(said({ limit: { resetsAt: '2020-12-24T14:00:00.000Z' } }).text, /^You can try again now\. Anything/)
})

test('each way a hub ends a job has its title and the way on', () => {
  assert.deepEqual(ended('hub_off'), { title: 'Lost contact with the hub on Desktop', text: 'Check that its computer is awake and the hub is on, then try again. Anything it had written is kept on Laptop.' })
  assert.deepEqual(ended('hub_refused'), { title: 'The hub on Desktop refused Laptop', text: 'Open the hub in Router and connect Laptop again, then try again. Anything it had written is kept on Laptop.' })
  assert.deepEqual(ended('hub_left'), { title: 'Laptop stopped using the hub on Desktop', text: 'Connect it again in Router, then try again.' })
  assert.deepEqual(ended('hub_no_account'), { title: 'The hub on Desktop has no account for this work or this model', text: 'On the hub’s computer, turn on or add an account for Claude Code that has this model, then try again.' })
  assert.deepEqual(ended('hub_account_refused'), { title: 'The provider refused the account on the hub on Desktop', text: 'Check the key on the hub’s computer, then try again.' })
})

test('a hub job that found another key names the hub and the settings to look in, and a job on a sign-in keeps its own words', () => {
  assert.deepEqual(ended('account_changed'), { title: 'Claude Code didn’t start with the key of the hub on Desktop', text: 'Legan stopped it, and nothing else was tried. Look for another key or sign-in in the Claude Code settings on Laptop and remove it, then try again.' })
  assert.equal(ended('account_changed', { source: 'claude/mark/one' }), null)
})

test('the limit of a hub is not the limit of a plan, and any other end is not about a hub', () => {
  assert.deepEqual(ended('plan_limit'), { title: 'Limit reached on the hub on Desktop', text: 'Wait until it resets, then try again. Anything it had written is kept on Laptop.' })
  assert.equal(ended('plan_limit', { source: 'claude/mark/one' }), null)
  assert.deepEqual([ended(null), ended('sandbox'), ended('constructor')], [null, null, null])
})

test('a job whose computer and hub are not known still says what happened', () => {
  assert.equal(ended('hub_left', { source: null, label: null, computer: null })?.title, 'This computer stopped using the hub')
})

test('what is kept is said only where something may have been written, and never for a chat about drafts', () => {
  const says = (reason: string, more = {}) => ended(reason, more)!.text.endsWith(' is kept on Laptop.')
  assert.deepEqual([says('hub_off', { kind: 'factory_chat' }), says('hub_off', { computer: null })], [false, false])
})

const CHAT = 'choose another account in Router and start a new chat.'
const ORDER = 'choose another account on the work order.'
const LATER = { resetsAt: new Date(Date.now() + 3_600_000).toISOString() }
const PAST = { resetsAt: '2020-01-05T10:00:00.000Z' }

const PLACES: [string, Partial<Parameters<typeof hubEnding>[0]>, string | null][] = [
  ['chat', { kind: 'chat', issue: null, document: null }, CHAT],
  ['chat or Build on an issue', { kind: 'chat', issue: 'LEG-1', document: null }, null],
  ['mail or Telegram on an issue', { kind: 'message', issue: 'LEG-1', document: null }, null],
  ['mail or Telegram without an issue', { kind: 'message', issue: null, document: null }, null],
  ['the conversation with Legan', { kind: 'thread', issue: null, document: null }, null],
  ['chat about a document', { kind: 'chat', issue: null, document: 'doc-1' }, null],
  ['document work', { kind: 'document', issue: null, document: 'doc-1' }, null],
  ['a chat whose issue and document are not known', { kind: 'chat' }, null],
  ['Factory chat', { kind: 'factory_chat', issue: null, document: null }, CHAT],
  ['build', { kind: 'build' }, ORDER],
]

const SEND = 'send this to another account.'

test('where a job can be sent to another account, its end names that and never a new chat', () => {
  const says = (reason: string, facts: Partial<Parameters<typeof hubEnding>[0]>, limit?: { resetsAt: string }) => ended(reason, { ...facts, limit, computer: null, sendsOn: true })!.text
  for (const [place, facts] of PLACES.filter(([, { kind }]) => kind !== 'build')) {
    assert.equal(says('hub_left', facts), `Connect it again in Router, then try again. Or ${SEND}`, place)
    assert.equal(says('plan_limit', facts, LATER), `Try again then, or ${SEND}`, place)
    assert.equal(says('plan_limit', facts), `Wait until it resets, or ${SEND}`, place)
    for (const reason of ['hub_off', 'hub_refused', 'hub_left', 'hub_no_account', 'hub_account_refused', 'account_changed', 'plan_limit']) assert.doesNotMatch(says(reason, facts), /new chat/, `${place} ${reason}`)
  }
  for (const issue of ['LEG-1', null]) assert.ok(says('hub_no_account', { kind: 'chat', issue, document: null }).endsWith(`Or ${SEND}`))
  assert.ok(says('hub_left', { kind: 'build' }).endsWith(`Or ${ORDER}`))
})

for (const [place, facts, other] of PLACES) {
  test(`each next step leads on: ${place}`, () => {
    const says = (reason: string, limit?: { resetsAt: string }) => ended(reason, { ...facts, limit, computer: null })!.text
    const again = facts.kind === 'build' ? 'build again' : 'try again'
    const or = (way: string | null) => (way ? ` Or ${way}` : '')
    const rest = other ? `, or ${other}` : '.'
    assert.equal(says('hub_left'), `Connect it again in Router, then ${again}.${or(other)}`)
    assert.equal(says('plan_limit', LATER), `${capital(again)} then${rest}`)
    assert.equal(says('plan_limit', PAST), `You can ${again} now${rest}`)
    assert.equal(says('plan_limit'), other ? `Wait until it resets, or ${other}` : `Wait until it resets, then ${again}.`)
    assert.equal(says('hub_no_account'), `On the hub’s computer, turn on or add an account for Claude Code that has this model, then ${again}.${or(other)}`)
    for (const reason of ['hub_off', 'hub_refused', 'hub_account_refused', 'account_changed']) {
      assert.ok(says(reason).endsWith(`then ${again}.`) && !/another account/.test(says(reason)), reason)
    }
  })
}
