import { useMemo } from 'react'
import type { AgentAccount, AgentId, AiSource, Computer, WorkKind } from '../../../../shared/index.ts'
import { AGENTS, isWindows } from '../agent/computer.ts'
import { useStore } from '../store.ts'
import { sourcesOf, type Source } from './accountStates.ts'
import { stoppedOn } from './states.ts'

export type Account = {
  source: string
  agent: AgentId
  name: string
  computer: Computer | null
  called: 'account' | 'address'
  stops: string | null
  mayStillWork: boolean
  canPick: boolean
  cost: string | null
  price: string | null
  ownModel: boolean
}

export const isAddress = (source: string | null | undefined): boolean => !!source?.startsWith('asrc_')

type Listed = { computers?: readonly Computer[] | undefined; agentAccounts?: readonly AgentAccount[] | undefined; aiSources?: readonly AiSource[] | undefined }

const NOT_OFFERED: ReadonlySet<Source['situation']> = new Set(['disconnected', 'different_sign_in'])

function fromSignIn({ source, agent, label, who, held, situation, takesWork, state, paidByUse, price }: Source & { source: string }): Account {
  return {
    source, agent, called: 'account', ownModel: false,
    name: label === who ? who : `${label}, ${who}`,
    computer: held[0]?.computer ?? null,
    stops: takesWork ? null : situation === 'ready' ? 'Its computer is paused' : state,
    mayStillWork: situation === 'expired',
    canPick: !NOT_OFFERED.has(situation),
    cost: paidByUse ? 'Charged per use' : null,
    price: paidByUse ? price : null,
  }
}

const ADDRESS_STOPS: Record<Exclude<AiSource['state'], 'ready'>, string> = { off: 'Off', key_refused: 'Key refused', company_settings: 'Blocked by company settings' }

function fromAddress({ source, agent, name, kind, state }: AiSource, computer: Computer): Account {
  return {
    source, agent, computer, called: 'address', ownModel: true, mayStillWork: false,
    name: `${AGENTS[agent].label}, ${name}`,
    stops: state === 'ready' ? stoppedOn(computer, agent) : ADDRESS_STOPS[state],
    canPick: state === 'ready' || state === 'key_refused',
    cost: kind === 'key' ? 'Charged per use' : `Runs on ${computer.name}`,
    price: kind === 'key' ? 'Your provider charges per use.' : `Runs on ${computer.name}. Good for drafts and small jobs.`,
  }
}

export function accountsOf({ computers = [], agentAccounts = [], aiSources = [] }: Listed): Account[] {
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
  return [...signIns.map(fromSignIn), ...addresses]
}

export function useAccounts(): Account[] {
  const computers = useStore(s => s.computers)
  const agentAccounts = useStore(s => s.agentAccounts)
  const aiSources = useStore(s => s.aiSources)
  return useMemo(() => accountsOf({ computers, agentAccounts, aiSources }), [computers, agentAccounts, aiSources])
}

const CLAUDE_ONLY: ReadonlySet<WorkKind> = new Set(['thread', 'factory_chat'])
const NO_ADDRESS: ReadonlySet<WorkKind> = new Set(['build', 'test'])

const takes = (kind: WorkKind, { agent, called }: Account): boolean => (agent === 'claude' || !CLAUDE_ONLY.has(kind)) && !(called === 'address' && NO_ADDRESS.has(kind))

const toldApart = ({ name, computer }: Account): string => (computer ? `${name} on ${computer.name}` : name)

export function choicesFor(kind: WorkKind, accounts: readonly Account[], kept: string | null = null): { value: string; label: string; description: string | undefined; disabled: boolean }[] {
  const offered = accounts.filter(one => takes(kind, one) || one.source === kept)
  const names = offered.map(({ name }) => name)
  return offered.map((one, i) => ({
    value: one.source,
    label: names.indexOf(one.name) === i && names.lastIndexOf(one.name) === i ? one.name : toldApart(one),
    description: one.stops ?? one.cost ?? undefined,
    disabled: !one.canPick && one.source !== kept,
  }))
}
