import type { WorkKind } from '../../../../../shared/index.ts'
import { choicesFor, type Account } from '../../../lib/accounts/accounts.ts'
import { AGENTS, NEEDS, anyAgent, can } from '../../../lib/agent/computer.ts'
import { computerSaid } from '../computerWords.ts'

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
  const accounts = listed.filter(one => one.offered && one.canPick && !one.stops && can(one.agent, 'outsideText') && (!needs || can(one.agent, needs)))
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
  will?: { waiting: { text: string } | null; refused: { reason?: string; text: string } | null }
}
type SendReason = { text: string; action?: 'add' | 'choose' | 'agent' | 'computers' | 'outside'; blocked: boolean }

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
  if (will?.refused) return { text: will.refused.text, action: asksAgent(will.refused.reason) ? 'agent' : 'choose', blocked: true }
  return will?.waiting ? { text: will.waiting.text, blocked: false } : null
}
