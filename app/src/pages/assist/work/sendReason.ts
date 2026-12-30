import type { AgentAbility, AgentId, WorkKind } from '../../../../../shared/index.ts'
import { choicesFor, type Account } from '../../../lib/accounts/accounts.ts'
import { AGENTS, NEEDS, agentOf, anyAgent, can, holdsOutside, knowsAgent, type workTarget } from '../../../lib/agent/computer.ts'
import { ONLY_COMPUTER, computerSaid } from '../computerWords.ts'

export const asksAgent = (reason: string | undefined): boolean => reason === 'agent_not_chosen'

const plain = (one: Account) => one.planSignIn === true && !one.paid
const priority = (one: Account) => plain(one) ? 0 : one.hub?.guest ? 2 : 1

export function placeFor(account: Account | null | undefined, accounts: readonly Account[], kind: WorkKind = 'chat') {
  if (!account || plain(account)) return null
  return choicesFor(kind, accounts).find(item => item.value === account.source) ?? null
}

export function outsideWork(reason: string | null | undefined, listed: readonly Account[], kind: WorkKind = 'chat', previous?: string | null, usual?: string | null) {
  if (reason !== 'not_held') return null
  const needs = NEEDS[kind]
  const accounts = listed.filter(one => one.offered && one.canPick && !one.stops && holdsOutside(one.agent) && (!needs || can(one.agent, needs)))
  const ranked = accounts.toSorted((a, b) => priority(a) - priority(b))
  const first = ranked[0]
  const others = first && ranked.filter(one => one.source !== previous && priority(one) === priority(first))
  const account = others?.find(one => plain(one) && one.source === usual) ?? others?.[0] ?? first ?? null
  const showMenu = accounts.some(one => one.source !== previous && one.source !== account?.source)
  const name = account && AGENTS[account.agent].label
  const label = name ? `Run with ${name}` : 'Open Router'
  const chooseLabel = name ? `Choose ${name}` : label
  const help = account ? null : `To run this, get ${anyAgent('outsideText')} ready on one of your computers.`
  return { accounts, account, label, chooseLabel, help, showMenu, place: placeFor(account, accounts, kind) }
}

type SendComputer = { id: string; name: string; status: string }
type SendWork = {
  busy?: boolean
  waiting?: { label: string } | null
  issue?: { id: string } | null
  remote?: boolean
  code?: boolean
  chosen?: SendComputer | null
  computers?: readonly SendComputer[]
  files?: readonly { state: string }[]
  will?: { waiting: { text: string } | null; refused: { reason?: string; text: string } | null; unready?: Unready | null }
}
type SendReason = { text: string; action?: 'add' | 'choose' | 'agent' | 'computers' | 'outside'; blocked: boolean; agents?: true }

const count = (n: number) => n === 1 ? '1 file' : `${n} files`
export const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

export function failedFiles(files: readonly { state: string }[]): string | null {
  const failed = files.filter(f => f.state === 'failed').length
  return failed ? `${count(failed)} couldn’t upload. Remove ${failed === 1 ? 'it' : 'them'} to send.` : null
}

function chooseBeforeSending(): string {
  const agent = anyAgent('outsideText')
  return `This work includes a file or text from someone else, and Legan gives such work only to ${agent} for now. Choose ${agent} for this work, then send it.`
}

export function sendReason({ busy = false, waiting = null, issue = null, remote = false, code = false, chosen = null, computers = [], files = [], will }: SendWork): SendReason | null {
  if (busy) {
    const text = waiting ? `${issue!.id} is ${lower(waiting.label)}. Open it to see what it needs.` : `Legan is working on ${issue!.id}. Open it to follow along.`
    return { text, blocked: false }
  }
  if (!remote && !code) return null
  if (!chosen) return { text: 'Add a computer so Legan can start.', action: 'add', blocked: true }
  if (chosen.status !== 'online') {
    const other = computers.some(c => c.id !== chosen.id && c.status === 'online')
    const said = computerSaid(chosen, computers)
    return { text: other ? `“${said}” is offline. Choose another computer.` : `${computers.length > 1 ? `“${said}”` : said} is offline. Wake it, or start Legan on it again.`, action: other ? 'choose' : 'computers', blocked: true }
  }
  if (!remote) return null
  const text = failedFiles(files)
  if (text) return { text, blocked: true }
  const uploading = files.filter(f => f.state === 'uploading').length
  if (uploading) return { text: `Uploading ${count(uploading)}…`, blocked: true }
  if (will?.refused?.reason === 'not_held') return { text: chooseBeforeSending(), action: 'outside', blocked: true }
  const answer = will?.refused ?? will?.waiting
  if (!will || !answer) return null
  const { refused, unready } = will
  const agents = unready?.others.length ? { agents: true } as const : null
  const said = unready?.text ?? answer.text
  return refused ? { text: said, action: agents || asksAgent(refused.reason) ? 'agent' : 'choose', blocked: true, ...agents } : { text: said, blocked: false, ...agents }
}

export function saidOnPage(reason: SendReason | null, { busy = false, files = [] }: Pick<SendWork, 'busy' | 'files'> = {}): string | null {
  const uploading = reason?.blocked && !reason.action && !failedFiles(files)
  return reason && !busy && !uploading ? reason.text : null
}

type Place = Pick<Found, 'chosen' | 'list' | 'target' | 'ready' | 'refused'>

const at = (chosen: SendComputer, list: readonly SendComputer[]) => {
  const said = computerSaid(chosen, list)
  return said === ONLY_COMPUTER ? lower(said) : `“${said}”`
}

export function standInWords(agent: AgentId, usual: AgentId | null, { chosen, list, target, ready, refused }: Place): string | null {
  if (!usual || !chosen || chosen.status !== 'online' || refused) return null
  if (ready.includes(usual) || ['ready', 'unchecked'].includes(agentOf(target, usual).state)) return null
  const { label, on, onlyOnLinux } = AGENTS[usual]
  const why = on(chosen).unsupported ? onlyOnLinux.replace(/\.$/, '') : `${label} isn’t ready on ${at(chosen, list)}`
  return `${why}, so this goes to ${AGENTS[agent].label}.`
}

type Found = Pick<ReturnType<typeof workTarget>, 'chosen' | 'list' | 'target'> & { ready: readonly AgentId[] } & Omit<NonNullable<SendWork['will']>, 'unready'>
type Unready = { text: string; blocked: boolean; others: AgentId[] }

export function unreadyAgent(agent: AgentId, { chosen, list, target, ready, waiting, refused }: Found, needs?: AgentAbility): Unready | null {
  const answer = refused ?? waiting
  if (!answer || !chosen || ready.includes(agent) || refused?.reason === 'not_held') return null
  const { state } = agentOf(target, agent)
  const unknown = refused?.reason === 'machine_unknown' && chosen.lastSeenAt !== null && state !== 'unchecked'
  const problem = state === 'missing' ? 'installed' : 'ready'
  const { label, on, onlyOnLinux } = AGENTS[agent]
  return {
    text: on(chosen).unsupported ? onlyOnLinux : unknown ? `${label} isn’t ${problem} on ${at(chosen, list)}.` : answer.text,
    blocked: !!refused,
    others: chosen.status === 'online' ? ready.filter(id => knowsAgent(id) && (!needs || can(id, needs))) : [],
  }
}
