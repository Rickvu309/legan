import assert from 'node:assert/strict'
import test from 'node:test'
import type { HeldAccount, Hub, HubPlan, HubPlanComputer, HubPlanHubState } from '../../../../../shared/index.ts'
import { needOf, topOf, type Need, type Top } from './needs.ts'
import { isInPane, nextStep, type Next } from './nextStep.ts'
import { hubText, isStopped } from './planFacts.ts'
import { stepsOf, tableOf, type Step } from './tableFacts.ts'

const NOW = new Date('2026-12-30T10:00:00.000Z')
const NAMES = { desktop: 'Desktop', laptop: 'Laptop', studio: 'Studio', mini: 'Mini' }
type Id = keyof typeof NAMES
const ENTRIES = {
  tailscale: ['needs_tailscale', null], approval: ['needs_approval', null], joining: ['joining', null], joined: ['joined', null], blocked: ['blocked', 'two_networks'], stopped: ['blocked', 'tailscale_stopped'],
  removed: ['left_out', 'removed'], paused: ['left_out', 'paused'], tooOld: ['left_out', 'too_old'], otherHub: ['left_out', 'other_hub'], teammate: ['left_out', 'teammates_hub'], windows: ['left_out', 'windows'],
} as const satisfies Record<string, readonly [HubPlanComputer['state'], HubPlanComputer['reason']]>
type In = keyof typeof ENTRIES

type Case = {
  plan?: Partial<Record<Id, In>> | null
  setup?: HubPlanHubState
  on?: boolean
  away?: Id[]
  joined?: Id[]
  leftOut?: Id[]
  signedOut?: Id[]
  account?: boolean
  failedOff?: boolean
  ready?: boolean
}

const CLAUDE: HeldAccount = { id: 'claude', kind: 'subscription', agent: 'claude', name: 'Claude', plan: 'max', who: null, alsoOn: [], renews: 'sign_in', source: 'claude', state: 'ready', windows: [] }

function shown({ plan = null, setup = 'on', on = true, away = [], joined = [], leftOut = [], signedOut = [], account = false, failedOff = false, ready = false }: Case): { next: Next | null; acts: Step['act'][] } {
  const computers = (Object.keys(NAMES) as Id[]).map(id => ({ id, name: NAMES[id], os: 'macOS 16.2', status: away.includes(id) ? 'offline' as const : 'online' as const, lastSeenAt: NOW.toISOString() }))
  const setsUp: HubPlan | undefined = plan ? { id: 'plan', hub: { machine: 'desktop', state: setup, reason: null }, press: 1, askedAt: NOW.toISOString(), endsAt: NOW.toISOString(), computers: Object.entries(plan).map(([machine, is]) => ({ machine, state: ENTRIES[is][0], reason: ENTRIES[is][1] })) } : undefined
  const hub: Hub = { id: 'desktop', machine: 'desktop', on, address: '100.64.0.9:47820', version: null, accounts: [], ...(leftOut.length && { leftOut }), callers: joined.map(machine => ({ join: machine, machine, name: machine, state: 'joined', refusal: null, lastUsedAt: null })) }
  const needs: Record<string, Need | null> = Object.fromEntries(computers.map(computer => [computer.id, signedOut.includes(computer.id) ? needOf({ not: null, tailscale: 'ended', network: null, recent: true, signIn: null }, { name: computer.name, hub: 'Desktop', computer }) : null]))
  const table = tableOf({ hub, hubs: [hub], computers, held: account ? [CLAUDE] : [], needs, plan: setsUp, now: NOW })
  const top: Top | null = topOf({
    state: away.includes('desktop') ? 'offline' : on ? 'online' : 'off', turning: null, need: needs['desktop'] ?? null, problem: failedOff ? 'Desktop didn’t answer.' : null, failed: failedOff ? 'hub_off' : null,
    text: on ? null : hubText(setsUp, 'Desktop').text ?? 'The hub is off.', stopped: isStopped(setsUp, on),
  })
  return { next: nextStep({ top, on, ready: ready && !top, table }), acts: stepsOf(table).map(({ act }) => act) }
}

const uses = (machine: Id): Next => ({ does: 'use', machine })
const sees = (machine: Id): Next => ({ does: 'see', machine })
const ACCOUNT: Next = { does: 'add_account', machine: null }
const TOP: Next = { does: 'top', machine: null }
const ALL: Id[] = ['laptop', 'studio', 'mini']

const CASES: [string, Case, Next | null][] = [
  ['an approval comes before an install', { plan: { laptop: 'tailscale', studio: 'approval', mini: 'joining' } }, uses('studio')],
  ['an install comes before a refusal', { plan: { laptop: 'blocked', studio: 'tailscale' } }, uses('studio')],
  ['a refusal comes before an account', { plan: { laptop: 'blocked', studio: 'joined' }, joined: ['studio'] }, uses('laptop')],
  ['an offline computer that needs an approval waits', { plan: { laptop: 'approval', studio: 'approval' }, away: ['laptop'] }, uses('studio')],
  ['offline computers that need an approval leave the account', { plan: { laptop: 'approval', studio: 'tailscale' }, away: ['laptop', 'studio'] }, ACCOUNT],
  ['a refused computer that is offline can’t be tried again', { plan: { laptop: 'blocked', studio: 'stopped' }, away: ['laptop'] }, uses('studio')],
  ['nothing but the account while the others join automatically', { plan: { laptop: 'joining', studio: 'joining', mini: 'joining' }, away: ['mini'] }, ACCOUNT],
  ['nothing at all when that is there too', { plan: { laptop: 'joining', studio: 'joining' }, account: true }, null],
  ['left out during the setup', { plan: { laptop: 'removed', studio: 'joining' }, account: true }, null],
  ['not named in the setup', { plan: { studio: 'joining' }, account: true }, null],
  ['left out after the end of the setup', { leftOut: ['laptop'], joined: ['studio', 'mini'], account: true }, null],
  ['everybody left out after the end', { leftOut: ALL }, ACCOUNT],
  ['left out, and one that came later', { leftOut: ['laptop'], joined: ['studio'], account: true }, uses('mini')],
  ['paused and too old while the others have joined', { plan: { laptop: 'paused', studio: 'tooOld', mini: 'joined' }, joined: ['mini'], account: true }, null],
  ['a paused computer that lost Tailscale', { plan: { laptop: 'paused', studio: 'joined', mini: 'joined' }, joined: ['studio', 'mini'], signedOut: ['laptop'], account: true }, null],
  ['computers of other hubs and with Windows', { plan: { laptop: 'otherHub', studio: 'teammate', mini: 'windows' }, account: true }, null],
  ['a computer signed out of Tailscale is seen, not approved', { plan: { laptop: 'joining' }, leftOut: ['studio', 'mini'], signedOut: ['laptop'] }, sees('laptop')],
  ['a joined computer that lost Tailscale', { joined: ALL, signedOut: ['mini'], account: true }, sees('mini')],
  ['a left out computer that lost Tailscale', { leftOut: ['mini'], joined: ['laptop', 'studio'], signedOut: ['mini'], account: true }, null],
  ['the hub’s own sign-in comes first', { plan: { laptop: 'approval' }, signedOut: ['desktop'] }, { does: 'top', machine: 'desktop' }],
  ['a setup that stands still', { plan: { laptop: 'joining', studio: 'approval' }, setup: 'off', failedOff: true }, TOP],
  ['a hub that is off', { on: false, joined: ALL }, TOP],
  ['a hub that was turned off in the middle', { plan: { laptop: 'approval' }, setup: 'off', on: false }, TOP],
  ['a hub whose computer is away', { on: false, away: ['desktop'], plan: { laptop: 'approval' }, setup: 'turning_on' }, null],
  ['ready, but one still needs the person', { plan: { laptop: 'joined', studio: 'approval', mini: 'joining' }, joined: ['laptop'], account: true, ready: true }, uses('studio')],
  ['one refused and one that lost Tailscale', { plan: { laptop: 'joining', studio: 'blocked', mini: 'joining' }, signedOut: ['laptop'], account: true }, uses('studio')],
  ['a finished setup', { joined: ALL, account: true, ready: true }, { does: 'ready', machine: null }],
  ['a hub without a setup asks for the first computer', {}, uses('laptop')],
]

test('one next step in every state', () => {
  for (const [name, one, next] of CASES) assert.deepEqual(shown(one).next, next, name)
})

test('in every mix of two computers and an account, the next step is one that can be done now', () => {
  const kinds = Object.keys(ENTRIES) as In[]
  for (const laptop of kinds) for (const studio of kinds) for (const away of [[], ['laptop'], ['studio']] as Id[][]) for (const account of [false, true]) {
    const both = { laptop, studio }
    const { next } = shown({ plan: both, away, account, leftOut: ['mini'], joined: (['laptop', 'studio'] as const).filter(id => both[id] === 'joined') })
    const doable = (['laptop', 'studio'] as const).filter(id => !away.includes(id) && ['tailscale', 'approval', 'blocked', 'stopped'].includes(both[id]))
    const about = `${laptop} ${studio}, away: ${away.join()}, account: ${account}`
    if (doable.length) assert.ok(next?.does === 'use' && doable.includes(next.machine as 'laptop'), about)
    else assert.deepEqual(next, account ? null : ACCOUNT, about)
  }
})

test('the list of steps names the same computer', () => {
  for (const [name, one, next] of CASES) if (next?.does === 'use' || (next?.does === 'see' && next.machine)) assert.ok(shown(one).acts.some(act => act?.machine === next.machine), name)
})

test('the main button moves into the pane that is open for its computer', () => {
  assert.equal(isInPane(uses('laptop'), { is: 'computer', id: 'laptop' }, 'desktop'), true)
  assert.equal(isInPane(uses('laptop'), { is: 'computer', id: 'studio' }, 'desktop'), false)
  assert.equal(isInPane({ does: 'top', machine: 'desktop' }, { is: 'hub', id: null }, 'desktop'), true)
  assert.equal(isInPane(TOP, { is: 'hub', id: null }, 'desktop'), false)
  assert.equal(isInPane(uses('laptop'), null, 'desktop'), false)
})
