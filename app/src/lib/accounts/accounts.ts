import { useMemo } from 'react'
import type { AgentAccount, AgentId, AiSource, Computer, Hub, HubUse, WorkKind } from '../../../../shared/index.ts'
import { AGENTS, AGENT_IDS, NEEDS, can, isWindows, knowsAgent } from '../agent/computer.ts'
import { hubPlaces, type HubPlace } from '../hubs/hubs.ts'
import { useStore } from '../store.ts'
import { useTimePassed } from '../timePassed/useTimePassed.ts'
import { recentText, whenText } from '../when.ts'
import { sourcesOf, type Source } from './accountStates.ts'
import { fromHub } from './fromHub.ts'
import { runsWithoutSignIn, stoppedOn } from './states.ts'

export type Account = {
  source: string
  agent: AgentId
  name: string
  computer: Computer | null
  on: (now: Date) => string | null
  called: 'account' | 'address' | 'hub'
  planSignIn?: boolean
  onPlan?: boolean
  offered: boolean
  short: string | null
  stops: string | null
  mayStillWork: boolean
  canPick: boolean
  cost: string | null
  paid: boolean
  price: string | null
  ownModel: boolean
  own: { name: string; heldBy: string; readyOn: readonly string[] } | null
  hub: HubPlace | null
  lost: { title: string; text: string } | null
}

export const isAddress = (source: string | null | undefined): boolean => !!source?.startsWith('asrc_')

type Listed = { computers?: readonly Computer[] | undefined; agentAccounts?: readonly AgentAccount[] | undefined; aiSources?: readonly AiSource[] | undefined; hubs?: readonly Hub[] | undefined; hubUses?: readonly HubUse[] | undefined }

const NOT_OFFERED: ReadonlySet<Source['situation']> = new Set(['disconnected', 'different_sign_in'])

function fromSignIn({ source, agent, label, who, held, situation, takesWork, state, paidByUse, price }: Source & { source: string }): Omit<Account, 'on'> {
  return {
    source, agent, called: 'account', offered: true, short: null, ownModel: false, own: null, hub: null, lost: null,
    name: label === who ? who : `${label}, ${who}`,
    computer: held[0]?.computer ?? null,
    planSignIn: held.every(one => one.account.method === AGENTS[agent].planSignIn?.method && !one.account.address?.custom),
    onPlan: held.every(one => !one.account.address && (one.account.method === 'oauth_token' || AGENT_IDS.some(id => AGENTS[id].planSignIn?.method === one.account.method))),
    stops: takesWork ? null : situation === 'ready' ? 'Its computer is paused' : state,
    mayStillWork: situation === 'expired',
    canPick: !NOT_OFFERED.has(situation),
    cost: paidByUse ? 'Charged per use' : null,
    paid: paidByUse,
    price: paidByUse ? price : null,
  }
}

const ADDRESS_STOPS: Record<Exclude<AiSource['state'], 'ready'>, string> = { off: 'Off', key_refused: 'Key refused', company_settings: 'Blocked by company settings' }

function fromAddress({ source, agent, name, kind, state }: AiSource, computer: Computer): Omit<Account, 'on'> {
  return {
    source, agent, computer, called: 'address', hub: null, lost: null, offered: true, short: null, ownModel: true, mayStillWork: false,
    name: `${AGENTS[agent].label}, ${name}`,
    own: { name, heldBy: computer.id, readyOn: state === 'ready' && runsWithoutSignIn(computer, agent) ? [computer.id] : [] },
    stops: state === 'ready' ? stoppedOn(computer, agent) : ADDRESS_STOPS[state],
    canPick: state === 'ready' || state === 'key_refused',
    cost: kind === 'key' ? 'May be charged per use' : `Runs on ${computer.name}`,
    paid: kind === 'key',
    price: kind === 'key' ? 'This address can cost money for each use.' : `Runs on ${computer.name}. Good for drafts and small jobs.`,
  }
}

export function accountsOf({ computers = [], agentAccounts = [], aiSources = [], hubs, hubUses }: Listed, now: Date = new Date()): Account[] {
  const seen = new Set<string>()
  const signIns = sourcesOf(computers, agentAccounts).filter((one): one is Source & { source: string } => {
    if (!one.source || seen.has(one.source) || one.held.every(({ computer }) => isWindows(computer))) return false
    seen.add(one.source)
    return true
  })
  const addresses = aiSources.flatMap(address => {
    const computer = computers.find(({ id }) => id === address.machine)
    return computer && !isWindows(computer) && !AGENTS[address.agent].on(computer).unsupported ? [fromAddress(address, computer)] : []
  })
  return [...signIns.map(fromSignIn), ...addresses, ...hubPlaces(hubs, hubUses, computers, now).map(place => fromHub(place, computers))].map(one => ({ ...one, on: now => (one.computer && namesApart(computers, { now }).get(one.computer.id)) ?? null }))
}

export const readyWithoutSignIn = (accounts: readonly Account[], { machine, agent }: { machine?: string; agent?: AgentId } = {}): Account[] => accounts
  .filter(one => one.own && knowsAgent(one.agent) && (!agent || one.agent === agent) && (machine ? one.own.readyOn.includes(machine) : one.own.readyOn.length > 0))
  .toSorted((a, b) => Number(b.called === 'hub') - Number(a.called === 'hub'))

export function useAccounts(): Account[] {
  const computers = useStore(s => s.computers)
  const agentAccounts = useStore(s => s.agentAccounts)
  const aiSources = useStore(s => s.aiSources)
  const hubs = useStore(s => s.hubs)
  const hubUses = useStore(s => s.hubUses)
  const now = useTimePassed(hubUses?.map(({ limited }) => limited?.until) ?? [])
  return useMemo(() => accountsOf({ computers, agentAccounts, aiSources, hubs, hubUses }, now), [computers, agentAccounts, aiSources, hubs, hubUses, now])
}

const takes = (kind: WorkKind, { agent }: Account): boolean => {
  const needs = NEEDS[kind]
  return needs ? can(agent, needs) : knowsAgent(agent)
}

type Named = { id: string; name: string; status?: Computer['status'] | undefined; os?: string | null | undefined; lastSeenAt?: string | null | undefined; agents?: Computer['agents'] | undefined }

const lastSeen = ({ status, lastSeenAt }: Named, now: Date): string =>
  status === 'online' ? 'online' : lastSeenAt ? `last seen ${recentText(lastSeenAt, now) ?? whenText(lastSeenAt, { day: true, mid: true, now })}` : 'not connected yet'

const BOTH = new Intl.ListFormat('en-GB', { type: 'conjunction' })
const programs = (computer: Named): string => Array.isArray(computer.agents) ? BOTH.format(AGENT_IDS.filter(id => AGENTS[id].on(computer).reported).map(id => AGENTS[id].label)) : ''

export function namesApart(all: readonly Named[], { now = new Date(), seen = true }: { now?: Date; seen?: boolean } = {}): Map<string, string> {
  const facts = [({ os }: Named) => os, ...(seen ? [(one: Named) => lastSeen(one, now)] : []), programs]
  const apart = facts.reduce<string[]>((labels, fact) => labels.map((label, i) => {
    const same = all.filter((_, other) => labels[other] === label)
    const more = fact(all[i]!)
    return more && same.some(one => fact(one) !== more) ? `${label}, ${more}` : label
  }), all.map(({ name }) => name))
  return new Map(all.map(({ id, name }, i) => {
    const alone = apart.indexOf(apart[i]!) === apart.lastIndexOf(apart[i]!)
    return [id, alone ? apart[i]! : `${apart[i]} (${all.filter(one => one.name === name).findIndex(one => one.id === id) + 1})`]
  }))
}

function toldApart({ name, called, on }: Account, now: Date): string {
  const place = on(now)
  return place ? `${name}${called === 'hub' ? ', used by' : ' on'} ${place}` : name
}

function stateAndPrice({ short, stops, cost, canPick, paid }: Account): string | undefined {
  const state = short ?? stops
  return [state, (!state || (paid && canPick)) && cost].filter(Boolean).join('. ') || undefined
}

export function choicesFor(kind: WorkKind, accounts: readonly Account[], kept: string | null = null, now: Date = new Date()): { value: string; label: string; description: string | undefined; disabled: boolean }[] {
  const offered = accounts.filter(one => (one.offered && takes(kind, one)) || one.source === kept)
  return offered.map(one => {
    return {
      value: one.source,
      label: offered.some(other => other !== one && other.name === one.name) ? toldApart(one, now) : one.name,
      description: stateAndPrice(one),
      disabled: !one.canPick && one.source !== kept,
    }
  })
}
