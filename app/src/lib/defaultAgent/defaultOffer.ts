import type { AgentAccount, AgentId, Computer, ThisComputer } from '../../../../shared/index.ts'
import { accountView } from '../accounts/accountStates.ts'
import { accountsOf, readyWithoutSignIn, type Account } from '../accounts/accounts.ts'
import { AGENTS, AGENT_IDS, NEEDS, anyAgent, can, holdsOutside, isWindows, knowsAgent } from '../agent/computer.ts'
import type { AppState } from '../store.ts'
import { readyOn } from './readyOn.ts'
import { WORK_ROWS, inUse, routeOf, type WorkRow } from './workRows.ts'

type Facts = Pick<AppState, 'settings' | 'conversation'> & {
  computer: Pick<ThisComputer, 'agent' | 'machine' | 'routes'>
  computers: readonly Computer[] | undefined
  signIns: readonly AgentAccount[] | undefined
  accounts: readonly Account[]
}

export type Offer = { agent: AgentId; computer: string; waitsFor: AgentId }

const FIRST: AgentId = 'codex'
const rank = (id: AgentId): number => (id === FIRST ? 0 : AGENTS[id].byChoice ? 2 : 1)
const IN_ORDER = AGENT_IDS.toSorted((a, b) => rank(a) - rank(b))

const does = (id: AgentId, { kind }: WorkRow): boolean => {
  const needs = NEEDS[kind]
  return !needs || can(id, needs)
}

function mayStart(computer: Computer, id: AgentId, signIns: readonly AgentAccount[]): boolean {
  const agent = computer.agents?.find(one => one.id === id)
  if (!agent || isWindows(computer)) return false
  const online = computer.status === 'online'
  const account = signIns.find(one => one.machine === computer.id && one.agent === id) ?? null
  if (!online && account?.state === 'unknown') return !agent.problem
  const works = online && !computer.pausedAt && ['unchecked', undefined].includes(agent.problem)
  if (works && account && accountsOf({ computers: [computer], agentAccounts: [account] }).some(one => one.mayStillWork)) return true
  const { situation } = accountView({ ...computer, status: 'online' }, id, account)
  return situation === 'ready' || (situation === 'unchecked' && online) || (situation === 'not_found' && !agent.problem)
}

const byHub = (id: AgentId, accounts: readonly Account[], signIns: readonly AgentAccount[]): boolean =>
  readyWithoutSignIn(accounts, { agent: id }).some(one => one.called === 'hub') && signIns.every(one => one.agent !== id || one.state === 'disconnected')

export function defaultOffer({ computer: { agent: waitsFor, machine, routes }, computers, signIns, accounts, ...shownIn }: Facts): Offer | null {
  if (!computers || !signIns || !knowsAgent(waitsFor)) return null
  if (computers.some(one => mayStart(one, waitsFor, signIns)) || byHub(waitsFor, accounts, signIns)) return null
  const waiting = WORK_ROWS.filter(row => (row.shown?.(shownIn) ?? true) && row.starts !== 'now' && !inUse(routeOf(row, routes), accounts) && does(waitsFor, row))
  for (const agent of IN_ORDER) {
    const ready = agent === waitsFor || !waiting.some(row => does(agent, row)) ? [] : readyOn(computers, signIns, agent).filter(one => one.agents.some(({ id }) => id === agent))
    const on = ready.find(one => one.id === machine) ?? ready[0]
    if (on) return { agent, computer: on.name, waitsFor }
  }
  return null
}

export function offerText({ agent, computer, waitsFor }: Offer): { title: string; text: string } {
  const [{ label, byChoice }, usual] = [AGENTS[agent], AGENTS[waitsFor].label]
  const says = byChoice ? `${usual}, your default agent, isn’t ready. ${label} works on documents and chats.` : `Your default agent is ${usual}, which isn’t ready. Some new work waits for it.`
  return { title: `${label} is ready on “${computer}”`, text: holdsOutside(agent) ? says : `${says} Work from email still needs ${anyAgent('outsideText')}.` }
}
