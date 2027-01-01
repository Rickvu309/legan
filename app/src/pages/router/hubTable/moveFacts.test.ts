import assert from 'node:assert/strict'
import test from 'node:test'
import type { HeldAccount, HubAccount, HubAsk, HubPlanComputer, HubPlanFrom, HubPlanMissing, SourceRoutes } from '../../../../../shared/index.ts'
import { WORK_ROWS } from '../../../lib/defaultAgent/workRows.ts'
import type { HubPlace } from '../../../lib/hubs/hubs.ts'
import { asksOn, codesText, costsOf, devicesText, endKeeps, endOf, hadCount, hadOf, keepsOf, keepsTitle, modelsOf, moveStepOf, nothingToDo, notOnHub, nowQuestion, offersOf, oldHub, otherAccounts, pressOf, setKeeps, setToHub, spareFor, stayQuestion, teammatesOf, unknownText, usesOf, offerText, withoutQuestion, type KeepsAsk, type MovePlan, type Place } from './moveFacts.ts'
import { and } from './words.ts'

const place = (id: string, status: Place['status'] = 'online'): Place => ({ id, name: id.charAt(0).toUpperCase() + id.slice(1), status })
const [DESKTOP, LAPTOP, MINI, STUDIO] = [place('desktop'), place('laptop'), place('mini'), place('studio')]
const AWAY = place('mini', 'offline')
const ALL = [DESKTOP, LAPTOP, MINI, STUDIO]
const entry = (machine: string, state: HubPlanComputer['state'] = 'joining', reason: HubPlanComputer['reason'] = null): HubPlanComputer => ({ machine, state, reason })
const plan = (from: Partial<HubPlanFrom> = {}, more: Partial<MovePlan> = {}): MovePlan => ({
  id: 'plan', hub: { machine: 'studio', state: 'on', reason: null }, computers: [entry('laptop'), entry('mini')], press: 1, askedAt: '2026-12-24T12:00:00.000Z', endsAt: null, ...more,
  from: { machine: 'desktop', state: 'on', reason: null, go: true, endedAt: null, stays: false, accounts: {}, missing: [], jobs: [], teammates: 0, ...from },
})
const missing = (more: Partial<HubPlanMissing> = {}): HubPlanMissing => ({ agent: 'claude', kind: 'account', reason: 'absent', account: 'old-deep', label: 'DeepSeek', pair: 'old-deep', to: null, by: ['setting'], ...more })
const NO_SIGN_IN = missing({ kind: 'subscription', account: null, label: null })
const NOBODY: ReadonlySet<string> = new Set()
const RUNS = oldHub({ state: 'on' }, DESKTOP)
const OFFLINE = oldHub({ state: 'on' }, place('desktop', 'offline'))
const OFF = oldHub({ state: 'off' }, DESKTOP)
const run = (id: string, session: string, more: Partial<KeepsAsk['runs'][number]> = {}): KeepsAsk['runs'][number] => ({ id, session, choice: undefined!, work: undefined!, state: 'running', machine: 'laptop', requestedMachine: null, queuedCause: null, ...more })
const ask = (one: MovePlan, more: Partial<KeepsAsk> = {}): KeepsAsk => ({
  plan: one, computers: ALL, runs: [run('r1', 's1'), run('r2', 's2')], onOld: new Set(['laptop', 'mini']), models: new Set(), sessions: [{ id: 's1', title: 'Q3 board deck' }, { id: 's2', title: 'Pricing page' }],
  old: RUNS, to: 'Studio', help: (_, computer) => ({ why: `Tailscale is off on ${computer.name}.`, act: 'Start Tailscale' }), ...more,
})
const saysOf = (one: KeepsAsk) => keepsOf(one).map(({ says, under, asks, acts }) => [says, under, asks, acts.map(({ label }) => label)])

test('a move is at one of four steps, and that comes from the record alone', () => {
  assert.equal(moveStepOf(plan({ go: false })), 'accounts')
  assert.equal(moveStepOf(plan()), 'moving')
  assert.equal(moveStepOf(plan({ stays: true })), 'back')
  assert.equal(moveStepOf(plan({ endedAt: '2026-12-24T13:00:00.000Z' })), 'ended')
  assert.equal(moveStepOf(plan({ stays: true, endedAt: '2026-12-24T13:00:00.000Z' })), 'ended')
})

test('the old hub runs only when its computer is there too, whatever the record says', () => {
  assert.deepEqual([RUNS.runs, RUNS.says], [true, 'Desktop is still your hub.'])
  assert.deepEqual([OFFLINE.runs, OFFLINE.away, OFFLINE.says], [false, true, 'Desktop is offline.'])
  assert.deepEqual([OFF.runs, OFF.away, OFF.says], [false, false, 'The hub on Desktop is off.'])
  assert.deepEqual([oldHub({ state: 'off' }, undefined).runs, oldHub({ state: 'off' }, undefined).away], [false, false])
})

const guest = (id: string, name: string | null, removed = false) => ({ id, by: 'code' as const, name, computer: null, lastUsedAt: null, used: null, reached: false, removed })

test('each teammate who still has access is named, and one without a readable name is counted', () => {
  const two = teammatesOf({ guests: [guest('a', 'Maya'), guest('b', 'Tom'), guest('c', 'Gone', true)] })
  assert.equal(codesText(two, 'Studio', RUNS), 'Maya and Tom use Desktop and need a new code each for Studio.')
  assert.equal(codesText(two, 'Studio', OFFLINE), 'Maya and Tom can’t use a hub now and need a new code each for Studio.')
  assert.equal(codesText(two.slice(0, 1), 'Studio', null), 'Maya needs a new code for Studio.')
  assert.equal(codesText(teammatesOf({ guests: [guest('a', null)] }), 'Studio', null), 'A teammate without a readable name needs a new code for Studio.')
  assert.equal(codesText(Array.from({ length: 5 }, (_, i) => ({ id: `${i}`, name: `Name ${i}` })), 'Studio', null), 'Name 0, Name 1, Name 2, Name 3 and Name 4 need a new code each for Studio.')
  assert.equal(codesText(teammatesOf({}), 'Studio', RUNS), null)
})

const held = (more: Partial<HeldAccount> = {}): HeldAccount => ({ id: 'old-claude', kind: 'subscription', agent: 'claude', name: 'Claude', who: null, plan: 'max', source: 'claude/mark/one', alsoOn: [], renews: 'sign_in', state: 'ready', windows: [], ...more })
const key = (id: string, name: string, more: Partial<HeldAccount> = {}) => held({ id, name, kind: 'key', source: null, plan: null, renews: 'key', ...more })
const DEEP = key('old-deep', 'DeepSeek')
const had = (old: HeldAccount[], own: HeldAccount[], from: Partial<Pick<HubPlanFrom, 'accounts' | 'missing'>> = {}) =>
  hadOf({ old, own, oldKeys: new Set(old.filter(({ source }) => source === null).map(({ id }) => id)), ownKeys: new Set(own.filter(({ source }) => source === null).map(({ id }) => id)), from: { accounts: {}, missing: [], ...from }, oldName: 'Desktop', to: 'Studio' })
const line = (...asked: Parameters<typeof had>) => had(...asked).map(({ state, says, needs, act, offers }) => [state, says, needs, act?.label ?? null, offers.map(({ name }) => name)])

test('a sign-in is ticked only when the same one works on the new hub', () => {
  assert.deepEqual(line([held()], [held({ id: 'new' })]), [['here', 'Signed in on Studio too', null, null, []]])
  assert.deepEqual(line([held()], []), [['missing', 'Not signed in on Studio', null, 'Sign in', []]])
  assert.deepEqual(line([held()], [held({ id: 'new', source: 'claude/mark/two' })]), [['missing', 'Studio is signed in with another account', null, null, []]])
  assert.deepEqual(line([held()], [held({ id: 'new', state: 'ended' })]), [['missing', 'The sign-in on Studio doesn’t work now', null, 'Sign in again', []]])
  assert.deepEqual(line([held({ state: 'disconnected' })], []), [['off', 'Disconnected on Desktop', null, null, []]])
  assert.deepEqual(line([held()], [], { missing: [NO_SIGN_IN] }), [['missing', 'Not signed in on Studio', 'Work is set to it.', 'Sign in', []]])
  assert.deepEqual(line([held({ agent: 'codex' })], [], { missing: [NO_SIGN_IN] }), [['missing', 'Not signed in on Studio', null, 'Sign in', []]])
})

test('a key is ticked only by the person’s pair, never because a name is the same', () => {
  const same = key('new-deep', 'DeepSeek')
  assert.deepEqual(line([DEEP], [same]), [['missing', 'Not on Studio yet', null, 'Add key', ['DeepSeek']]])
  assert.deepEqual(line([DEEP], [same], { accounts: { 'old-deep': { to: 'new-deep', paid: null } } }), [['here', 'Uses “DeepSeek” on Studio', null, null, []]])
  assert.deepEqual(line([DEEP], [], { accounts: { 'old-deep': { to: 'new-deep', paid: null } } }), [['missing', 'Not on Studio yet', null, 'Add key', []]])
  assert.deepEqual(line([DEEP], [{ ...same, state: 'off' }], { accounts: { 'old-deep': { to: 'new-deep', paid: null } } }), [['missing', '“DeepSeek” on Studio is turned off', null, 'Add key', []]])
  assert.deepEqual(line([DEEP], [same], { accounts: { 'old-deep': { to: 'new-deep', paid: null } }, missing: [missing()] }), [['missing', '“DeepSeek” on Studio can’t do the same work', 'Work is set to it.', 'Add key', []]])
  assert.deepEqual(line([key('old-qwen', 'Qwen 3', { kind: 'local' })], []), [['missing', 'Not on Studio yet', null, 'Add model', []]])
})

test('a key that was already there is offered once, and only for work of its own kind', () => {
  const [other, codex] = [key('new-a', 'Second'), key('new-b', 'GPT', { agent: 'codex' })]
  assert.deepEqual(had([DEEP], [other, codex])[0]!.offers, [{ id: 'new-a', name: 'Second', costs: true }])
  assert.deepEqual(had([DEEP, key('old-glm', 'GLM')], [other], { accounts: { 'old-glm': { to: 'new-a', paid: null } } })[0]!.offers, [])
  assert.deepEqual(had([DEEP], [key('new-l', 'Qwen 3', { kind: 'local' })])[0]!.offers, [{ id: 'new-l', name: 'Qwen 3', costs: false }])
  assert.deepEqual(offerText({ name: 'Second', costs: true }, DEEP, 'Studio'), ['Work that used “DeepSeek” then uses “Second” on Studio.', 'Your provider charges for “Second” per use.'])
  assert.deepEqual(offerText({ name: 'Qwen 3', costs: false }, DEEP, 'Studio'), ['Work that used “DeepSeek” then uses “Qwen 3” on Studio.'])
})

test('an account that was off on the old hub isn’t counted, unless work needs it', () => {
  const off = { ...DEEP, state: 'off' as const }
  const list = had([held(), off], [held({ id: 'new' })])
  assert.deepEqual([list[1]!.state, list[1]!.says, hadCount(list, 'Studio')], ['off', 'Turned off on Desktop', '1 of 1 on Studio'])
  assert.equal(had([off], [], { missing: [missing({ by: ['order', 'waiting'] })] })[0]!.needs, 'It’s in your order of accounts and work waits for it.')
  assert.equal(hadCount([], 'Studio'), null)
})

const COSTS_HUB = missing({ reason: 'costs', account: null, label: null, pair: 'claude', to: { account: 'new-deep', label: 'DeepSeek' } })
const COSTS_ONE = missing({ reason: 'costs', account: 'old-llama', label: 'Llama', pair: 'old-llama', to: { account: 'new-deep', label: 'DeepSeek' } })
const FOR_ALL = ' This is for work that names no account, also when Legan sends it to the hub by itself.'
const GOES = 'Legan asks again only when work like this needs “DeepSeek”.'
const OTHER = { does: 'choose', label: 'Choose another account' }
const PAY = { does: 'pay', to: 'new-deep', label: 'Use DeepSeek' }

test('work that can cost money now waits for a yes, and a model is offered only where it would help', () => {
  const lines = [
    { id: 'costs:claude:new-deep', asks: true, says: 'Claude Code can use “DeepSeek” on Studio', under: `“DeepSeek” costs money for each use.${FOR_ALL} If you don’t want the cost, remove “DeepSeek” from the hub on Studio.`, acts: [{ ...PAY, pair: 'claude' }] },
    { id: 'costs:old-llama:new-deep', asks: true, says: 'Work that used “Llama” can use “DeepSeek” on Studio', under: '“DeepSeek” costs money for each use.', acts: [{ ...PAY, pair: 'old-llama' }, { does: 'add', pair: 'old-llama', name: 'Llama', way: 'local', label: 'Add a model' }] },
  ]
  assert.deepEqual(costsOf([COSTS_HUB, COSTS_ONE, missing({ to: COSTS_ONE.to })], 'Studio'), lines)
  assert.deepEqual(costsOf([{ ...COSTS_ONE, pair: null }], 'Studio')[0]!.acts, [])
  const [several] = costsOf([{ ...COSTS_HUB, also: [NEW_GLM] }], 'Studio', undefined, { waits: false, others: new Set(['claude']) })
  assert.deepEqual([several!.says, several!.under, several!.acts], ['Claude Code can use “DeepSeek” and “GLM” on Studio', `They cost money for each use.${FOR_ALL} If you don’t want the cost, choose another account for every kind of work. Legan asks again only when work like this needs “DeepSeek” or “GLM”.`, [{ does: 'pay', pair: 'claude', to: 'new-deep', also: ['new-glm'], label: 'Use them' }, OTHER]])
  const one = plan({ missing: [COSTS_ONE] }, { computers: [entry('laptop')] })
  assert.deepEqual(keepsOf(ask(one)), [lines[1], { id: 'computer:laptop', says: 'Laptop hasn’t changed over', under: 'It waits until you decide about the cost. Leave it out: then it has no hub.', asks: false, acts: [{ does: 'leave_out', machine: 'laptop', label: 'Leave it out' }] }])
  assert.deepEqual(keepsOf(ask(one, { old: OFFLINE }))[0]!.acts.map(({ label }) => label), ['Use DeepSeek', 'Add a model', 'Move without it'])
  assert.equal(nothingToDo(one, keepsOf(ask(one)), false, false), false)
})

test('a pair without a yes to its cost isn’t ticked', () => {
  const same = key('new-deep', 'DeepSeek')
  const [first] = had([key('old-llama', 'Llama', { kind: 'local' })], [same], { accounts: { 'old-llama': { to: 'new-deep', paid: null } }, missing: [COSTS_ONE] })
  assert.deepEqual([first!.state, first!.says, first!.act, first!.needs], ['missing', '“DeepSeek” on Studio costs money for each use. It waits for your yes', null, null])
  const [other] = had([key('old-glm', 'GLM')], [same], { accounts: { 'old-glm': { to: 'new-deep', paid: { at: '2026-12-31T00:00:00.000Z' } } }, missing: [COSTS_ONE] })
  assert.deepEqual([other!.state, other!.says], ['here', 'Uses “DeepSeek” on Studio'])
})

test('the press and the questions name a cost as a cost, not as an account to add', () => {
  const press = (list: HubPlanMissing[]) => pressOf({ plan: plan({ go: false, missing: list }), onOld: new Set(['laptop', 'mini']), computers: ALL, had: [], usable: true, old: RUNS, to: 'Studio' }).lines
  const cost = 'Work can use “DeepSeek” on Studio, and that costs money for each use. Laptop and Mini stay on Desktop until you decide.'
  assert.deepEqual(press([COSTS_HUB, COSTS_ONE]), [cost])
  assert.deepEqual(press([{ ...COSTS_HUB, also: [NEW_GLM] }]), press([COSTS_HUB, { ...COSTS_ONE, to: NEW_GLM }]))
  assert.deepEqual(press([COSTS_HUB, { ...COSTS_ONE, to: { account: 'new-glm', label: 'GLM' } }]), ['Work can use “DeepSeek” and “GLM” on Studio, and they cost money for each use. Laptop and Mini stay on Desktop until you decide.'])
  assert.deepEqual(press([missing({ label: 'GLM' }), COSTS_ONE]), ['Work needs GLM, and it isn’t on Studio. Laptop and Mini stay on Desktop until you add it.', cost])
  const waits = 'Work that can use “DeepSeek” waits until you say yes to the cost.'
  assert.deepEqual(nowQuestion(ask(plan({ missing: [COSTS_ONE] }, { computers: [] }), { onOld: NOBODY })).lines, [waits])
  assert.deepEqual(withoutQuestion(plan({ missing: [COSTS_ONE] }), 'Studio'), { title: 'Move without “DeepSeek”?', lines: [waits], button: 'Move without it' })
  assert.deepEqual(withoutQuestion(plan({ missing: [missing({ label: 'GLM' }), COSTS_ONE] }), 'Studio'), { title: 'Move without GLM and “DeepSeek”?', lines: ['Work that needs GLM waits until you add it on Studio.', waits], button: 'Move without them' })
})

test('on the way back and at the end the page still asks, and says what can’t come back', () => {
  const back = plan({ machine: 'studio', stays: true, missing: [COSTS_HUB, missing({ pair: null })] }, { hub: { machine: 'desktop', state: 'on', reason: null }, computers: [] })
  const gone = ['DeepSeek isn’t on Desktop any more', 'Work is set to it.', true, []]
  assert.deepEqual(saysOf(ask(back, { old: OFFLINE, to: 'Desktop' })), [['Claude Code can use “DeepSeek” on Desktop', `“DeepSeek” costs money for each use.${FOR_ALL} If you don’t want the cost, remove “DeepSeek” from the hub on Desktop.`, true, ['Use DeepSeek']], gone])
  const end = (one: MovePlan, to = 'Studio', models = new Set<string>()) => endKeeps(one, to, models).map(({ says, under, asks, acts }) => [says, under, asks, acts.map(({ label }) => label)])
  assert.deepEqual(end(back, 'Desktop')[1], gone)
  assert.deepEqual(end(plan({ endedAt: 'x', missing: [COSTS_ONE, missing(), missing({ label: 'GLM', account: 'old-glm', pair: null }), NO_SIGN_IN] })), [
    ['Work that used “Llama” can use “DeepSeek” on Studio', '“DeepSeek” costs money for each use.', true, ['Use DeepSeek', 'Add a model']],
    ['DeepSeek isn’t on Studio', 'Work is set to it.', true, ['Add key']],
    ['GLM isn’t on Studio', 'Work is set to it.', true, []],
    ['Claude isn’t on Studio', 'Work is set to it.', true, ['Sign in']],
  ])
  assert.deepEqual(end(plan({ endedAt: 'x' })), [])
  const model = modelsOf({ accounts: [{ id: 'old-deep', kind: 'local' }, { id: 'old-glm', kind: 'key' }] as HubAccount[] })
  assert.deepEqual([...model], ['old-deep'])
  const local = [{ does: 'add', pair: 'old-deep', name: 'DeepSeek', way: 'local', label: 'Add model' }]
  assert.deepEqual(endKeeps(plan({ endedAt: 'x', missing: [missing()] }), 'Studio', model)[0]!.acts, local)
  assert.deepEqual(endKeeps(plan({ endedAt: 'x', missing: [missing({ account: 'old-glm', pair: 'old-glm' })] }), 'Studio', model)[0]!.acts, [{ does: 'add', pair: 'old-glm', name: 'DeepSeek', way: 'key', label: 'Add key' }])
  assert.deepEqual(keepsOf(ask(plan({ stays: true, missing: [missing()] }), { models: model }))[0]!.acts, local)
})

const BY_ITSELF = ' This is for work that Legan sends to the hub by itself, also when you choose only the program or the computer for it.'
const DEEPSEEK = { account: 'new-deep', label: 'DeepSeek' }
const NEW_GLM = { account: 'new-glm', label: 'GLM' }
const HUB_ASKS: HubAsk[] = [{ agent: 'claude', accounts: [DEEPSEEK], work: ['chat', 'document'] }]

test('without a move the hub’s page still asks, in the words of the move, and says how to say no', () => {
  const start = (cost: string) => `${cost} money for each use.${BY_ITSELF} New work like this waits until you decide. If you don’t want the cost, `
  const [one, choose] = [start('“DeepSeek” costs'), `choose another account for ${and(WORK_ROWS.slice(0, 2).map(({ label }) => `“${label}”`))}, and send again what already waits.`]
  assert.deepEqual(asksOn(HUB_ASKS, [], 'Studio', new Set(['claude'])), [{ id: 'costs:claude:new-deep', asks: true, says: 'Claude Code can use “DeepSeek” on Studio', under: `${one}${choose} ${GOES}`, acts: [{ ...PAY, pair: 'claude' }, OTHER] }])
  const shown = (others: string[], asks = HUB_ASKS) => asksOn(asks, [], 'Studio', new Set(others)).map(({ says, under, acts }) => [says, under, acts])
  assert.deepEqual(shown(['codex']), [['Claude Code can use “DeepSeek” on Studio', `${one}${choose} Or remove “DeepSeek” from the hub on Studio. ${GOES}`, [{ ...PAY, pair: 'claude' }, OTHER]]])
  assert.deepEqual(shown([]), [['Claude Code can use “DeepSeek” on Studio', `${one}remove “DeepSeek” from the hub on Studio.`, [{ ...PAY, pair: 'claude' }]]])
  assert.deepEqual(shown([], [{ ...HUB_ASKS[0]!, accounts: [DEEPSEEK, NEW_GLM] }]), [['Claude Code can use “DeepSeek” and “GLM” on Studio', `${start('They cost')}remove “DeepSeek” and “GLM” from the hub on Studio.`, [{ does: 'pay', pair: 'claude', to: 'new-deep', also: ['new-glm'], label: 'Use them' }]]])
  assert.deepEqual([asksOn(undefined, [], 'Studio', NOBODY), shown([], [{ ...HUB_ASKS[0]!, accounts: [] }])], [[], []])
})

test('until Done a yes on the hub’s page also counts for work that is set to the old hub, and the question says so', () => {
  const under = (ended: HubPlanMissing[]) => asksOn(HUB_ASKS, [], 'Studio', NOBODY, ended)[0]!.under
  assert.ok(under([COSTS_HUB]).includes(FOR_ALL))
  for (const ended of [[], [COSTS_ONE], [{ ...COSTS_HUB, agent: 'codex' as const }]]) assert.ok(under(ended).includes(BY_ITSELF) && !under(ended).includes(FOR_ALL))
})

test('the end of a move names the work that is still set to the old hub while that hub is off', () => {
  const at = (routes: SourceRoutes, more: object = {}) => setToHub({ computer: { routes }, settings: { features: { factory: { enabled: false } } }, ...more } as unknown as Parameters<typeof setToHub>[0], 'desktop')
  const on = (source: string | null) => ({ agent: 'claude' as const, source, model: null })
  assert.deepEqual(at({ chat: on('claude/hub/desktop'), document: on('claude/hub/studio'), message: on(null), thread: on('claude/hub/desktop') }), ['Issues, chats and tools'])
  assert.deepEqual(at({ chat: on('claude/hub/desktop'), thread: on('claude/hub/desktop') }, { conversation: true }), ['Issues, chats and tools', 'The conversation with Legan'])
  assert.deepEqual(at({}), [])
  assert.deepEqual(setKeeps(['Mail and Telegram'], OFF, 'Desktop'), [{ id: 'set', asks: true, says: '“Mail and Telegram” is still set to the hub on Desktop', under: 'The hub on Desktop is off. New work of this kind goes to another account once you choose one. A job that already waits has to be sent again, with “Send to another account” if it’s there.', acts: [OTHER] }])
  assert.deepEqual(setKeeps(['Builds', 'Mail and Telegram'], OFFLINE, 'Desktop').map(({ says, under }) => [says, under]), [['“Builds” and “Mail and Telegram” are still set to the hub on Desktop', 'Desktop is offline. New work of these kinds goes to another account once you choose one. A job that already waits has to be sent again, with “Send to another account” if it’s there.']])
  assert.deepEqual([setKeeps(['Builds'], RUNS, 'Desktop'), setKeeps([], OFF, 'Desktop')], [[], []])
})

test('one question is drawn once: by the move while it goes on, and by the hub after its end', () => {
  assert.deepEqual(asksOn(HUB_ASKS, [COSTS_HUB], 'Studio', NOBODY), [])
  for (const drawn of [[COSTS_ONE], [missing({ account: null })], [{ ...COSTS_HUB, agent: 'codex' as const }]]) assert.equal(asksOn(HUB_ASKS, drawn, 'Studio', NOBODY).length, 1)
  assert.deepEqual(notOnHub([COSTS_HUB, COSTS_ONE, NO_SIGN_IN], HUB_ASKS), [COSTS_ONE, NO_SIGN_IN])
  assert.deepEqual(notOnHub([COSTS_HUB, COSTS_ONE]), [COSTS_HUB, COSTS_ONE])
  assert.match(endKeeps(plan({ endedAt: 'x', missing: [COSTS_HUB] }), 'Studio', NOBODY)[0]!.under, /New work like this waits until you decide/)
})

test('another account is one that work can go to: not this hub, and no hub that is off', () => {
  const at = (machine: string, state: string, guest = false) => ({ machine, state, guest }) as unknown as HubPlace
  const list = [{ agent: 'codex', offered: true, canPick: true, hub: null }, { agent: 'grok', offered: false, canPick: true, hub: null }, { agent: 'claude', offered: true, canPick: true, hub: at('studio', 'answers') }, { agent: 'claude', offered: true, canPick: true, hub: at('desktop', 'off') }] as const
  assert.deepEqual([...otherAccounts(list, 'studio')], ['codex'])
  assert.deepEqual([...otherAccounts([{ agent: 'claude', offered: true, canPick: false, hub: null }], 'studio')], [], 'Router offers a disconnected sign-in, but nobody can pick it')
  assert.deepEqual([...otherAccounts([{ agent: 'claude', offered: true, canPick: true, hub: at('desktop', 'answers') }], 'studio')], ['claude'])
  assert.deepEqual([...otherAccounts([{ agent: 'claude', offered: true, canPick: true, hub: at('desktop', 'answers') }], 'studio', 'desktop')], [], 'the old hub of a move goes')
  assert.deepEqual([...otherAccounts([{ agent: 'claude', offered: true, canPick: true, hub: at('studio', 'silent', true) }], 'studio')], ['claude'])
})

test('before the press the page says exactly what it does', () => {
  const press = (one: MovePlan, list = had([held()], [held({ id: 'new' })]), old = RUNS, usable = true) => pressOf({ plan: one, onOld: new Set(['laptop', 'mini']), computers: ALL, had: list, usable, old, to: 'Studio' })
  const before = plan({ go: false })
  assert.deepEqual(press(before), { lines: ['Laptop and Mini change to Studio. Then the hub on Desktop turns off.'], blocked: undefined })
  assert.deepEqual(press(before, undefined, OFFLINE).lines, ['Laptop and Mini change to Studio. When Desktop is back, it turns off its hub by itself.'])
  assert.deepEqual(press(before, undefined, OFF).lines, ['Laptop and Mini change to Studio.'])
  assert.deepEqual(press(plan({ go: false }, { computers: [entry('laptop'), entry('studio')] })).lines, ['Laptop changes to Studio. Then the hub on Desktop turns off.', 'Mini has no hub after the move.'])
  assert.deepEqual(press(plan({ go: false }, { computers: [] })).lines, ['Studio becomes your hub. Then the hub on Desktop turns off.', 'Laptop and Mini have no hub after the move.'])
  assert.deepEqual(press(plan({ go: false, missing: [missing()] }), had([DEEP], [], { missing: [missing()] })).lines, ['Work needs DeepSeek, and it isn’t on Studio. Laptop and Mini stay on Desktop until you add it.'])
  assert.deepEqual(press(before, had([DEEP], [])).lines[1], 'DeepSeek isn’t on Studio. Nothing in Legan is set to it.')
  assert.equal(press(before, [], RUNS, false).blocked, 'Add an account first.')
  assert.equal(press(plan({ go: false }, { hub: { machine: 'studio', state: 'turning_on', reason: null } })).blocked, 'The hub on Studio isn’t on yet.')
})

test('every reason that keeps the old hub on has its own line, with what follows and what helps', () => {
  const one = plan({ missing: [missing()], jobs: ['r1'], teammates: 1 }, { computers: [entry('laptop', 'blocked', 'tailscale_stopped'), entry('mini')] })
  assert.deepEqual(saysOf(ask(one, { computers: [DESKTOP, LAPTOP, AWAY, STUDIO] })), [
    ['DeepSeek isn’t on Studio', 'Work is set to it.', true, ['See the accounts']],
    ['Laptop can’t change over', 'Tailscale is off on Laptop. Until then it uses Desktop. Leave it out: then it has no hub.', true, ['Start Tailscale', 'Leave it out']],
    ['Mini hasn’t changed over', 'It changes over when it’s back. Leave it out: then it has no hub.', false, ['Leave it out']],
    ['“Q3 board deck” still runs through Desktop', 'It ends there first.', false, []],
    ['A job of a teammate still runs through Desktop', 'It ends there first.', false, []],
  ])
  assert.deepEqual(saysOf(ask(plan({}, { computers: [entry('laptop', 'joined'), entry('mini', 'left_out', 'windows')] }))), [])
  assert.deepEqual(saysOf(ask(plan({}, { computers: [entry('studio')] }))), [['Studio hasn’t changed over', 'It changes over by itself.', false, []]])
  assert.match(saysOf(ask(plan({ missing: [missing()] })))[1]![1] as string, /^It waits for the account that is missing on Studio\./)
  assert.deepEqual(saysOf(ask(plan({ jobs: ['r1', 'r2', 'x', 'y', 'z'], teammates: 2 }, { computers: [] }))).map(([says]) => says), ['“Q3 board deck”, “Pricing page”, “Untitled job” and 2 more jobs still run through Desktop', '2 jobs of teammates still run through Desktop'])
})

test('a hub that didn’t turn off says why, and can be asked again', () => {
  const [failed] = keepsOf(ask(plan({ state: 'blocked', reason: 'no_systemd' }, { computers: [] })))
  assert.deepEqual([failed!.says, failed!.acts], ['Desktop didn’t turn off its hub', [{ does: 'again', label: 'Try again' }]])
  assert.match(failed!.under, /hub off/)
  assert.match(keepsOf(ask(plan({ state: 'blocked', reason: 'too_old' }, { computers: [] })))[0]!.under, /too old.*legan hub off/)
})

test('a sign-in that is only on the old computer is open only while that one is away', () => {
  const one = plan({ missing: [NO_SIGN_IN] }, { computers: [] })
  assert.deepEqual(saysOf(ask(one)), [])
  assert.deepEqual(saysOf(ask(one, { old: OFFLINE })), [['Claude isn’t on Studio', 'Work that needs it waits until you sign in on Studio, or until Desktop is back.', true, ['See the accounts', 'Move without it']]])
})

test('while going back nobody can be left out, and a sign-in doesn’t matter', () => {
  const back = plan({ machine: 'studio', stays: true, missing: [NO_SIGN_IN] }, { hub: { machine: 'desktop', state: 'on', reason: null }, computers: [entry('laptop'), entry('mini')] })
  const asked = ask(back, { old: oldHub({ state: 'on' }, STUDIO), to: 'Desktop', computers: [DESKTOP, LAPTOP, AWAY, STUDIO] })
  assert.deepEqual(saysOf(asked), [['Laptop hasn’t gone back', 'It goes back by itself.', false, []], ['Mini hasn’t gone back', 'It goes back once it’s online.', false, []]])
  assert.equal(keepsTitle('back', asked.old, 'Desktop'), 'What still has to go back to Desktop')
  assert.equal(nothingToDo(back, keepsOf(asked), false, false), true)
})

test('"nothing to do" is said only where nothing at all is open for the person', () => {
  const says = (one: MovePlan, needsKey = false, hubAsks = false, more: Partial<KeepsAsk> = {}) => nothingToDo(one, keepsOf(ask(one, more)), needsKey, hubAsks)
  const busy = plan({ jobs: ['r1'] })
  assert.equal(says(busy), true)
  assert.equal(says(busy, true), false)
  assert.equal(says(busy, false, true), false)
  assert.equal(says(plan({ go: false })), false)
  assert.equal(says(plan({ missing: [missing()] })), false)
  assert.equal(says(plan({}, { computers: [entry('laptop', 'needs_approval')] })), false)
  assert.equal(says(plan({ state: 'blocked', reason: 'failed' })), false)
  assert.equal(says(plan({}, { hub: { machine: 'studio', state: 'blocked', reason: 'failed' } })), false)
  assert.equal(says(plan({}, { hub: { machine: 'studio', state: 'off', reason: null } })), false)
  assert.equal(says(plan({ endedAt: 'x', state: 'off' }, { computers: [] }), true), false)
  assert.equal(says(plan({ endedAt: 'x', state: 'waits' }, { computers: [] })), true)
})

test('"turn off now" and "stay" are there only while the old hub can answer', () => {
  assert.deepEqual(offersOf(plan({ go: false }), RUNS), { now: false, stay: true })
  assert.deepEqual(offersOf(plan(), RUNS), { now: true, stay: true })
  assert.deepEqual(offersOf(plan({ state: 'turning_off' }), RUNS), { now: false, stay: false })
  assert.deepEqual(offersOf(plan({ state: 'blocked', reason: 'stuck' }), RUNS), { now: false, stay: false })
  assert.deepEqual(offersOf(plan(), OFFLINE), { now: false, stay: false })
  assert.deepEqual(offersOf(plan({ stays: true }), RUNS), { now: false, stay: false })
  assert.deepEqual(offersOf(plan({ endedAt: 'x' }), RUNS), { now: false, stay: false })
})

test('the question before turning off names only what is true', () => {
  const question = nowQuestion(ask(plan({ jobs: ['r1', 'r2'], teammates: 1, missing: [missing(), NO_SIGN_IN] }, { computers: [entry('laptop'), entry('mini'), entry('spare', 'needs_approval')] }), { computers: [DESKTOP, LAPTOP, AWAY, STUDIO, place('spare')] }))
  assert.deepEqual(question, {
    title: 'Turn off the hub on Desktop now?', button: 'Turn off now',
    lines: [
      'Laptop changes over first.',
      'These jobs end: “Q3 board deck” and “Pricing page”.',
      'A job of a teammate ends.',
      'Mini has no hub until it’s back. Then it changes to Studio by itself.',
      'Spare has no hub until it can change to Studio.',
      'Work that needs DeepSeek waits until you add it on Studio.',
    ],
  })
  assert.deepEqual(nowQuestion(ask(plan({}, { computers: [entry('laptop', 'joined')] }), { onOld: NOBODY })).lines, ['Nothing uses it any more.'])
  assert.deepEqual(withoutQuestion(plan({ missing: [missing(), NO_SIGN_IN] }), 'Studio'), { title: 'Move without DeepSeek and Claude?', lines: ['Work that needs them waits until you add them on Studio.'], button: 'Move without them' })
})

test('"stay" says who goes back, or that nothing has changed yet', () => {
  assert.deepEqual(stayQuestion(ask(plan({}, { computers: [entry('laptop', 'joined'), entry('mini')] }))), {
    title: 'Stay on Desktop?', button: 'Stay on Desktop',
    lines: ['Laptop goes back to Desktop. Jobs that began on Studio end there first.', 'Studio stays on as a hub of its own. You can turn it off on its page.'],
  })
  assert.equal(stayQuestion(ask(plan({ go: false }))).lines[0], 'No computer has changed over yet.')
  assert.equal(stayQuestion(ask(plan({ go: false }, { hub: { machine: 'studio', state: 'needs_approval', reason: null } }))).lines.length, 1)
})

const stored = (label: string, kind: HubAccount['kind'] = 'key'): HubAccount => ({ id: label, label, kind, form: 'anthropic', on: true })

test('the end says how the old hub is, who needs a code, and how to remove its keys', () => {
  const end = (from: Partial<HubPlanFrom>, computers = ALL, accounts = [stored('DeepSeek'), stored('Qwen 3', 'local')]) => endOf({
    onOld: NOBODY, plan: plan({ endedAt: 'x', state: 'off', ...from }, { computers: [entry('laptop', 'joined'), entry('mini', 'joined'), entry('studio', 'joined')] }), computers, old: RUNS, to: 'Studio', uses: { teammates: [{ id: 'a', name: 'Maya' }], devices: [] }, oldAccounts: accounts,
  })
  const done = end({})
  assert.equal(done.title, 'Studio is your hub now. Laptop and Mini use it. The hub on Desktop is off.')
  assert.equal(done.codes, 'Maya needs a new code for Studio.')
  assert.deepEqual(done.keys, { text: 'Desktop still has its key. To remove it, run this in Terminal there. It works while the hub is off.', command: '~/.legan/bin/legan hub remove \'DeepSeek\'' })
  assert.match(end({ state: 'waits' }, [place('desktop', 'offline'), LAPTOP, MINI, STUDIO]).title, /Desktop turns off its hub by itself when it’s back\.$/)
  assert.match(end({ state: 'on', reason: 'turned_on_since' }).title, /The hub on Desktop was turned on again there, or somebody let in a teammate or a device there\. So it stays on\.$/)
  assert.equal(end({}, [LAPTOP, MINI, STUDIO]).keys, null)
  assert.equal(end({}, ALL, []).keys, null)
  assert.deepEqual(endOf({ onOld: NOBODY, plan: plan({ machine: 'studio', endedAt: 'x', stays: true }, { hub: { machine: 'desktop', state: 'on', reason: null }, computers: [entry('laptop', 'joined')] }), computers: ALL, old: RUNS, to: 'Desktop', uses: { teammates: [{ id: 'a', name: 'Maya' }], devices: [] }, oldAccounts: [stored('DeepSeek')] }), { title: 'Desktop is your hub again. Laptop uses it.', still: null, codes: null, unknown: null, devices: null, keys: null })
})

test('a name in the command to copy stays one word for the shell', () => {
  const command = (label: string) => endOf({ onOld: NOBODY, plan: plan({ endedAt: 'x', state: 'off' }), computers: ALL, old: RUNS, to: 'Studio', uses: { teammates: [], devices: [] }, oldAccounts: [stored(label)] }).keys!.command
  assert.equal(command('a\'; rm -rf $(b) "c"'), '~/.legan/bin/legan hub remove \'a\'\\\'\'; rm -rf $(b) "c"\'')
})

test('no mix of states says a wrong word or leaves a hole in a sentence', () => {
  const states: HubPlanComputer['state'][] = ['needs_tailscale', 'needs_approval', 'joining', 'joined', 'blocked', 'left_out']
  let seen = 0
  for (const state of states) for (const status of ['online', 'offline'] as const) for (const stateFrom of ['on', 'turning_off', 'waits', 'off', 'blocked'] as const) for (const flags of [{}, { go: false }, { stays: true }, { endedAt: 'x' }]) for (const missed of [[], [missing()], [missing({ account: null, label: null })], [COSTS_HUB, COSTS_ONE], [missing(), NO_SIGN_IN]]) for (const hubState of ['on', 'off'] as const) {
    const one = plan({ state: stateFrom, missing: missed, jobs: ['r1'], teammates: 1, ...flags }, { computers: [entry('laptop', state)], hub: { machine: 'studio', state: hubState, reason: null } })
    const old = oldHub(one.from, place('desktop', status))
    const asked = ask(one, { old })
    const list = keepsOf(asked)
    const words = [JSON.stringify(list), JSON.stringify([nowQuestion(asked), stayQuestion(asked), pressOf({ plan: one, onOld: new Set(['laptop']), computers: ALL, had: [], usable: true, old, to: 'Studio' }), endOf({ onOld: NOBODY, plan: one, computers: ALL, old, to: 'Studio', uses: { teammates: [], devices: [] }, oldAccounts: [] }), endKeeps(one, 'Studio', new Set()), withoutQuestion(one, 'Studio')])].join(' ')
    assert.doesNotMatch(words, /undefined|null null|NaN|\[object|\b(?:node|gateway|tailnet|mesh|orchestrate|seamless)\b| {2}|\.\./i)
    assert.equal(new Set(list.map(({ id }) => id)).size, list.length)
    if (nothingToDo(one, list, false, false)) assert.ok(!list.some(({ asks }) => asks))
    seen++
  }
  assert.equal(seen, 2400)
})

test('a computer that got the old hub again holds it, and one of another hub doesn’t', () => {
  const again = plan({}, { computers: [entry('laptop', 'left_out', 'other_hub')] })
  assert.deepEqual(saysOf(ask(again)), [['Laptop uses Desktop again', 'You chose that, so Desktop stays on. Leave it out: then it has no hub.', true, ['Use Studio', 'Leave it out']]])
  assert.deepEqual(saysOf(ask(again, { onOld: new Set() })), [])
  const under = (state: HubPlanFrom['state'], old = RUNS) => saysOf(ask({ ...again, from: { ...again.from, state } }, { old }))
  assert.deepEqual(under('turning_off'), [['Laptop uses Desktop again', 'You chose that, but Desktop turns off its hub. Then Laptop has no hub.', true, ['Use Studio', 'Leave it out']]])
  assert.deepEqual(under('waits', OFFLINE), [['Laptop is set to use Desktop again', 'You chose that, but Desktop is offline, so Laptop has no hub. The move ends when it uses Studio or you leave it out.', true, ['Use Studio', 'Leave it out']]])
  assert.deepEqual(under('off', OFF), [['Laptop is set to use Desktop again', 'You chose that, but the hub on Desktop is off, so Laptop has no hub. The move ends when it uses Studio or you leave it out.', true, ['Use Studio', 'Leave it out']]])
  assert.deepEqual(saysOf(ask({ ...again, from: { ...again.from, stays: true } })), [])
})

test('a paused computer opens its own page, because asking again wouldn’t help', () => {
  const [line] = keepsOf(ask(plan({}, { computers: [entry('laptop', 'blocked', 'paused')] }), { help: () => ({ why: 'Legan is paused on Laptop.', act: null }) }))
  assert.deepEqual(line!.acts, [{ does: 'open', machine: 'laptop', label: 'Open Laptop' }, { does: 'leave_out', machine: 'laptop', label: 'Leave it out' }])
})

test('work for the old computer itself is named only while that one is away', () => {
  const runs = [run('r8', 's1', { state: 'queued', machine: null, requestedMachine: 'desktop', queuedCause: 'chosen_offline' }), run('r9', 's1', { state: 'queued', machine: null, requestedMachine: 'laptop', queuedCause: 'chosen_offline' })]
  assert.deepEqual(saysOf(ask(plan({}, { computers: [] }), { runs, old: OFFLINE })), [['1 job waits for Desktop itself', 'Send it to another computer, or wait until Desktop is back.', false, []]])
  assert.deepEqual(saysOf(ask(plan({}, { computers: [] }), { runs })), [])
})

test('the question before turning off names everyone who loses the hub, and says so when it can’t know', () => {
  const uses = { teammates: ['Maya', 'Tom', 'Ann', 'Ben'].map(name => ({ id: name, name })), devices: ['tablet'] }
  const wentBack = plan({}, { computers: [entry('laptop', 'joined'), entry('mini', 'left_out', 'other_hub')] })
  const lines = (one: MovePlan, more: Partial<KeepsAsk> = {}) => nowQuestion(ask(one, { onOld: new Set(['mini', 'studio']), uses: { teammates: [], devices: [] }, ...more })).lines
  assert.deepEqual(lines(wentBack, { uses }), [
    'Mini still uses Desktop and will have no hub.',
    'Maya, Tom, Ann and Ben use Desktop and will have no hub until they have a new code for Studio.',
    'tablet will have no hub, because its key works only on Desktop. For a new key, run ~/.legan/bin/legan hub allow with its name in Terminal on Studio.',
  ])
  assert.deepEqual(lines(plan({}, { computers: [entry('laptop', 'joined')] })), ['Mini still uses Desktop and will have no hub.'])
  assert.deepEqual(lines(plan({}, { computers: [entry('mini')] })), ['Mini changes over first.'])
  assert.deepEqual(lines(wentBack, { onOld: NOBODY }), ['Nothing uses it any more.'])
  assert.deepEqual(lines(wentBack, { onOld: NOBODY, old: OFFLINE }), ['Desktop is offline, so Legan can’t say if something else uses its hub.'])
  assert.deepEqual(lines(wentBack, { onOld: NOBODY, uses: usesOf({}) }), ['Legan on Desktop is too old to say which teammates use its hub.', 'If you allowed a device of your own on Desktop with a command, its key works only there. For a new key, run ~/.legan/bin/legan hub allow with its name in Terminal on Studio.'])
})

test('a device let in with a command is named before the move and at its end', () => {
  const allow = 'run ~/.legan/bin/legan hub allow with its name in Terminal on Studio.'
  assert.equal(devicesText([], 'Desktop', 'Studio'), null)
  assert.equal(devicesText(['tablet'], 'Desktop', 'Studio'), `tablet can use Desktop with a key of its own, and its key works only there. For a new key, ${allow}`)
  assert.equal(devicesText(['tablet', 'kiosk'], 'Desktop', 'Studio'), `tablet and kiosk can use Desktop with a key of their own, and their keys work only there. For a new key for each, ${allow}`)
  assert.match(devicesText(['a', 'b', 'c', 'd'], 'Desktop', 'Studio')!, /^a, b, c and d can use Desktop/)
  assert.deepEqual(usesOf({ guests: [guest('a', 'Maya')], allowed: [{ id: 'x', name: 'tablet' }] }), { teammates: [{ id: 'a', name: 'Maya' }], devices: ['tablet'] })
  assert.deepEqual(usesOf(undefined), { teammates: [], devices: [] })
  const end = (computers: Place[], stays = false) => endOf({ onOld: NOBODY, plan: plan({ endedAt: 'x', state: 'off', stays }), computers, old: OFF, to: 'Studio', uses: { teammates: [], devices: ['tablet'] }, oldAccounts: [] }).devices
  assert.equal(endOf({ onOld: NOBODY, plan: plan({ endedAt: 'x', state: 'off' }), computers: [LAPTOP], old: OFF, to: 'Studio', uses: usesOf({}), oldAccounts: [] }).unknown, null)
  assert.match(end(ALL)!, /^tablet can use Desktop/)
  assert.deepEqual([end([LAPTOP]), end(ALL, true)], [null, null])
})

test('the end says who has no hub, or who still uses the old one, and what Legan can’t know', () => {
  const end = (from: Partial<HubPlanFrom>, more: Partial<Parameters<typeof endOf>[0]> = {}) => endOf({ plan: plan({ endedAt: 'x', ...from }, { computers: [entry('laptop', 'joined'), entry('mini', 'left_out', 'other_hub')] }), onOld: new Set(['mini']), computers: ALL, old: RUNS, to: 'Studio', uses: { teammates: [], devices: [] }, oldAccounts: [], ...more })
  assert.equal(end({ state: 'off' }).title, 'Studio is your hub now. Laptop uses it. The hub on Desktop is off. Mini has no hub.')
  assert.match(end({ state: 'on', reason: 'turned_on_since' }).title, /So it stays on\. Mini still uses Desktop\.$/)
  assert.match(end({ state: 'blocked', reason: 'stuck' }).title, /Mini still uses Desktop\.$/)
  assert.doesNotMatch(end({ state: 'off' }, { onOld: NOBODY }).title, /Mini/)
  const unknown = 'Legan on Desktop is too old to say which teammates use its hub. Each of them needs a new code for Studio.'
  assert.equal(end({ state: 'off' }, { uses: usesOf({}) }).unknown, unknown)
  assert.deepEqual([end({ state: 'off' }).unknown, unknownText([], 'Desktop', 'Studio'), unknownText(null, 'Desktop', 'Studio')], [null, null, unknown])
})

test('however many computers lose the hub, each one is named before the press', () => {
  const ids = ['ada', 'bea', 'cleo', 'dora', 'emil']
  const five = 'Ada, Bea, Cleo, Dora and Emil'
  const at = (status: Place['status']) => [DESKTOP, STUDIO, ...ids.map(id => ({ ...place(id), status }))]
  const lines = (one: MovePlan, computers: Place[], onOld = NOBODY) => nowQuestion(ask(one, { computers, onOld, uses: { teammates: [], devices: [] } })).lines
  assert.deepEqual(lines(plan({}, { computers: ids.map(id => entry(id)) }), at('offline')), [`${five} have no hub until they’re back. Then they change to Studio by themselves.`])
  assert.deepEqual(lines(plan({}, { computers: ids.map(id => entry(id, 'needs_approval')) }), at('online')), [`${five} have no hub until they can change to Studio.`])
  assert.deepEqual(lines(plan({}, { computers: [] }), at('online'), new Set(ids)), [`${five} still use Desktop and will have no hub.`])
  assert.ok(pressOf({ plan: plan({ go: false }, { computers: [] }), onOld: new Set(ids), computers: at('online'), had: [], usable: true, old: RUNS, to: 'Studio' }).lines.includes(`${five} have no hub after the move.`))
  const before = (old: typeof RUNS, state: HubPlanComputer['state'], list: HubPlanMissing[] = []) => pressOf({ plan: plan({ go: false, missing: list }, { computers: ids.map(id => entry(id, state)) }), onOld: NOBODY, computers: at('online'), had: [], usable: true, old, to: 'Studio' }).lines[0]!
  assert.ok(before(OFF, 'needs_approval').startsWith(`${five} can’t change yet and have no hub until then.`))
  assert.ok(before(RUNS, 'needs_approval').startsWith('5 computers can’t change yet, and use Desktop until then.'))
  assert.ok(before(OFF, 'joining', [missing()]).includes(`${five} have no hub until you add it.`))
})

test('while the old hub is off nobody is said to stay on it', () => {
  const press = (old: typeof RUNS, list: HubPlanMissing[], computers = [entry('laptop'), entry('mini')]) => pressOf({ plan: plan({ go: false, missing: list }, { computers }), onOld: NOBODY, computers: ALL, had: [], usable: true, old, to: 'Studio' }).lines
  for (const old of [OFFLINE, OFF, oldHub({ state: 'off' }, undefined)]) {
    assert.deepEqual(press(old, [missing()]), ['Work needs DeepSeek, and it isn’t on Studio. Laptop and Mini have no hub until you add it.'])
    assert.deepEqual(press(old, [COSTS_ONE], [entry('laptop')]), ['Work can use “DeepSeek” on Studio, and that costs money for each use. Laptop has no hub until you decide.'])
  }
})

test('a computer that can’t change yet, or was left out, isn’t said to change', () => {
  const press = (computers: HubPlanComputer[], old = RUNS, onOld = new Set(['laptop', 'mini'])) => pressOf({ plan: plan({ go: false }, { computers }), onOld, computers: ALL, had: [], usable: true, old, to: 'Studio' }).lines
  assert.deepEqual(press([entry('laptop', 'blocked', 'paused'), entry('mini')]), ['Mini changes to Studio. Laptop can’t change yet, and uses Desktop until then. After that the hub on Desktop turns off.'])
  assert.deepEqual(press([entry('laptop', 'blocked', 'paused'), entry('mini', 'needs_approval')], OFF), ['Laptop and Mini can’t change yet and have no hub until then.'])
  assert.deepEqual(press([entry('laptop'), entry('mini', 'left_out', 'other_hub')]), ['Laptop changes to Studio. Then the hub on Desktop turns off.', 'Mini has no hub after the move.'])
  assert.deepEqual(press([entry('laptop')], RUNS, new Set(['laptop'])), ['Laptop changes to Studio. Then the hub on Desktop turns off.'])
})

test('an account that is there already is offered beside the button that adds one, never one that is paired', () => {
  const own = [key('new-a', 'Second'), key('new-l', 'Qwen 3', { kind: 'local' }), key('new-off', 'Off', { state: 'off' }), held({ id: 'signed' })]
  const ids = new Set(['new-a', 'new-l', 'new-off'])
  assert.deepEqual(spareFor(own, ids, {}, 'claude'), [{ id: 'new-a', name: 'Second', costs: true }, { id: 'new-l', name: 'Qwen 3', costs: false }])
  assert.deepEqual(spareFor(own, ids, { old: { to: 'new-a', paid: null } }, 'claude').map(({ id }) => id), ['new-l'])
  assert.deepEqual(spareFor(own, ids, {}, 'codex'), [])
  const [offer] = endKeeps(plan({ endedAt: 'x', missing: [missing()] }), 'Studio', NOBODY, new Set(['claude']))[0]!.acts
  assert.deepEqual(offer, { does: 'offer', pair: 'old-deep', agent: 'claude', name: 'DeepSeek', label: 'Use one that’s there' })
  const labels = (list: HubPlanMissing[]) => costsOf(list, 'Studio', new Set(['claude'])).map(({ acts }) => acts.map(({ label }) => label))
  assert.deepEqual(labels([COSTS_ONE, COSTS_HUB]), [['Use DeepSeek', 'Use one that’s there', 'Add a model'], ['Use DeepSeek']])
})

test('the end says why the old hub is still on, and where to turn it off', () => {
  const end = (from: Partial<HubPlanFrom>, computers = ALL) => endOf({ onOld: NOBODY, plan: plan({ endedAt: 'x', ...from }), computers, old: RUNS, to: 'Studio', uses: { teammates: [], devices: [] }, oldAccounts: [] })
  const open = 'To turn it off, open its page and choose Turn off the hub in the menu.'
  assert.equal(end({ state: 'on' }).still, open)
  assert.equal(end({ state: 'blocked', reason: 'stuck' }).still, `An earlier hub on Desktop can’t be ended. Restart Desktop, then try again. ${open}`)
  assert.match(end({ state: 'blocked', reason: 'too_old' }).still!, /legan hub off in Terminal there\.$/)
  assert.deepEqual([end({ state: 'off' }), end({ state: 'on', reason: 'turned_on_since' }), end({ state: 'turning_off' }), end({ state: 'on' }, [place('desktop', 'offline')]), end({ state: 'on' }, [])].map(({ still }) => still), [null, null, null, null, null])
  assert.match(end({ state: 'turning_off' }).title, /Desktop turns off its hub now\.$/)
})
