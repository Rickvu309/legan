import { useMemo } from 'react'
import type { AgentAccount, AgentId, AiSource, Computer, Hub, WorkKind } from '../../../../shared/index.ts'
import { AGENTS, isWindows } from '../agent/computer.ts'
import { useStore } from '../store.ts'
import { recentText, whenText } from '../when.ts'
import { sourcesOf, type Source } from './accountStates.ts'
import { fromHub } from './fromHub.ts'
import { runsWithoutSignIn, stoppedOn } from './states.ts'

export type Account = {
  source: string
  agent: AgentId
  name: string
  computer: Computer | null
  called: 'account' | 'address' | 'hub'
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
}

export const isAddress = (source: string | null | undefined): boolean => !!source?.startsWith('asrc_')

type Listed = { computers?: readonly Computer[] | undefined; agentAccounts?: readonly AgentAccount[] | undefined; aiSources?: readonly AiSource[] | undefined; hubs?: readonly Hub[] | undefined }

const NOT_OFFERED: ReadonlySet<Source['situation']> = new Set(['disconnected', 'different_sign_in'])

function fromSignIn({ source, agent, label, who, held, situation, takesWork, state, paidByUse, price }: Source & { source: string }): Account {
  return {
    source, agent, called: 'account', offered: true, short: null, ownModel: false, own: null,
    name: label === who ? who : `${label}, ${who}`,
    computer: held[0]?.computer ?? null,
    stops: takesWork ? null : situation === 'ready' ? 'Its computer is paused' : state,
    mayStillWork: situation === 'expired',
    canPick: !NOT_OFFERED.has(situation),
    cost: paidByUse ? 'Charged per use' : null,
    paid: paidByUse,
    price: paidByUse ? price : null,
  }
}

const ADDRESS_STOPS: Record<Exclude<AiSource['state'], 'ready'>, string> = { off: 'Off', key_refused: 'Key refused', company_settings: 'Blocked by company settings' }

function fromAddress({ source, agent, name, kind, state }: AiSource, computer: Computer): Account {
  return {
    source, agent, computer, called: 'address', offered: true, short: null, ownModel: true, mayStillWork: false,
    name: `${AGENTS[agent].label}, ${name}`,
    own: { name, heldBy: computer.id, readyOn: state === 'ready' && runsWithoutSignIn(computer, agent) ? [computer.id] : [] },
    stops: state === 'ready' ? stoppedOn(computer, agent) : ADDRESS_STOPS[state],
    canPick: state === 'ready' || state === 'key_refused',
    cost: kind === 'key' ? 'Charged per use' : `Runs on ${computer.name}`,
    paid: kind === 'key',
    price: kind === 'key' ? 'Your provider charges per use.' : `Runs on ${computer.name}. Good for drafts and small jobs.`,
  }
}

export function accountsOf({ computers = [], agentAccounts = [], aiSources = [], hubs = [] }: Listed): Account[] {
  const seen = new Set<string>()
  const signIns = sourcesOf(computers, agentAccounts).filter((one): one is Source & { source: string } => {
    if (!one.source || seen.has(one.source) || one.held.every(({ computer }) => isWindows(computer))) return false
    seen.add(one.source)
    return true
  })
  const addresses = aiSources.flatMap(address => {
    const computer = computers.find(({ id }) => id === address.machine)
    return computer && !isWindows(computer) ? [fromAddress(address, computer)] : []
  })
  return [...signIns.map(fromSignIn), ...addresses, ...hubs.map(hub => fromHub(hub, computers))]
}

export function useAccounts(): Account[] {
  const computers = useStore(s => s.computers)
  const agentAccounts = useStore(s => s.agentAccounts)
  const aiSources = useStore(s => s.aiSources)
  const hubs = useStore(s => s.hubs)
  return useMemo(() => accountsOf({ computers, agentAccounts, aiSources, hubs }), [computers, agentAccounts, aiSources, hubs])
}

const CLAUDE_ONLY: ReadonlySet<WorkKind> = new Set(['thread', 'factory_chat', 'test'])

const takes = (kind: WorkKind, { agent }: Account): boolean => agent === 'claude' || !CLAUDE_ONLY.has(kind)

const lastSeen = (at: string | null | undefined, now: Date): string => at ? `last seen ${recentText(at, now) ?? whenText(at, { day: true, mid: true, now })}` : 'not connected yet'

export function namesApart(list: readonly { name: string; os?: string | null | undefined; lastSeenAt?: string | null | undefined }[], { now = new Date(), seen = true }: { now?: Date; seen?: boolean } = {}): string[] {
  const apart = (labels: string[], more: (string | null | undefined)[]) => labels.map((label, i) => labels.indexOf(label) === labels.lastIndexOf(label) || !more[i] ? label : `${label}, ${more[i]}`)
  const bySystem = apart(list.map(({ name }) => name), list.map(({ os }) => os))
  return seen ? apart(bySystem, list.map(({ lastSeenAt }) => lastSeen(lastSeenAt, now))) : bySystem
}

function toldApart(same: readonly Account[]): string[] {
  const computers = [...new Set(same.flatMap(({ computer }) => computer ?? []))]
  const names = namesApart(computers)
  return same.map(({ name, called, computer }) => (computer ? `${name}${called === 'hub' ? ', used by' : ' on'} ${names[computers.indexOf(computer)]}` : name))
}

function stateAndPrice({ short, stops, cost, canPick, paid }: Account): string | undefined {
  const state = short ?? stops
  return [state, (!state || (paid && canPick)) && cost].filter(Boolean).join('. ') || undefined
}

export function choicesFor(kind: WorkKind, accounts: readonly Account[], kept: string | null = null): { value: string; label: string; description: string | undefined; disabled: boolean }[] {
  const offered = accounts.filter(one => (one.offered && takes(kind, one)) || one.source === kept)
  return offered.map(one => {
    const same = offered.filter(({ name }) => name === one.name)
    return {
      value: one.source,
      label: same.length === 1 ? one.name : toldApart(same)[same.indexOf(one)]!,
      description: stateAndPrice(one),
      disabled: !one.canPick && one.source !== kept,
    }
  })
}
