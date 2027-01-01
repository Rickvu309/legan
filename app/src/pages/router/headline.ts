import type { AgentAccount, Computer } from '../../../../shared/index.ts'
import { accountView } from '../../lib/accounts/accountStates.ts'
import { readyWithoutSignIn, type Account } from '../../lib/accounts/accounts.ts'
import { AGENTS, AGENT_IDS, anyAgent, isWindows, knowsAgent } from '../../lib/agent/computer.ts'
import { readyOn } from '../../lib/defaultAgent/readyOn.ts'
import { capital } from '../../lib/hubs/hubs.ts'
import { howTheyUpdate } from '../../lib/updates/updates.ts'

export type Headline = { title: string; text: string; calm: boolean }

type Asks = Pick<Headline, 'title' | 'text'>

const PEOPLE: ReadonlySet<string> = new Set(AGENT_IDS.flatMap(id => AGENTS[id].planSignIn?.method ?? []))

const NAMED = 3

const byChoice = (list: readonly Account[]): string => {
  const hub = list.find(one => one.hub?.guest && !one.stops)?.hub
  return hub ? ` Or send work through ${hub.label}: choose it in What goes where.` : ''
}

const problemOf = (computer: Computer | undefined, id: string): string | undefined => computer?.agents?.find(agent => agent.id === id)?.problem

const and = (names: readonly string[]): string => new Intl.ListFormat('en').format(names.length > NAMED + 1 ? [...names.slice(0, NAMED), `${names.length - NAMED} more`] : names)

function uncheckedOn(open: readonly Computer[]): Asks | null {
  for (const computer of open) {
    for (const id of AGENT_IDS) {
      const { byItself } = accountView(computer, id, null)
      if (byItself) return { title: `${AGENTS[id].label} isn’t checked yet`, text: byItself }
    }
  }
  return null
}

function needOf(open: readonly Computer[], usable: readonly AgentAccount[], accounts: readonly AgentAccount[]): Asks {
  const on = (state: AgentAccount['state']) => accounts.filter(account => account.state === state && open.some(computer => computer.id === account.machine))
  const [off] = on('disconnected')
  if (off) return { title: `${AGENTS[off.agent].label} is disconnected`, text: `Connect it again to give it new work.` }
  if (usable.some(({ agent, machine }) => problemOf(open.find(({ id }) => id === machine), agent) !== 'unchecked')) return { title: 'Your AI can’t work right now', text: 'Open a computer to see what to fix.' }
  const key = on('expired').find(account => !PEOPLE.has(account.method))
  if (key) return { title: `Your ${AGENTS[key.agent].label} key has expired`, text: `Replace the key or token on ${open.find(computer => computer.id === key.machine)!.name}. Legan never asks for it here.` }
  const ended = [...on('signed_out'), ...on('expired')].some(({ agent, machine }) => problemOf(open.find(({ id }) => id === machine), agent) !== 'unchecked')
  const unchecked = ended ? null : uncheckedOn(open)
  if (unchecked) return unchecked
  const signs = open.filter(computer => !computer.updateAvailable || accounts.some(account => account.machine === computer.id))
  if (!signs.length) return {
    title: open.length === 1 ? `Legan on ${open[0]!.name} is out of date` : 'Legan is out of date on your computers',
    text: howTheyUpdate(open),
  }
  return { title: signs.length === 1 ? `Sign in on ${signs[0]!.name}` : 'Sign in on a computer', text: `Sign in to ${anyAgent()} there, and Legan can start.` }
}

function asksOf(computers: readonly Computer[], every: readonly AgentAccount[], running: number, list: readonly Account[]): Asks & { calm?: true } {
  const cannotUse = (account: AgentAccount): boolean => {
    const computer = computers.find(({ id }) => id === account.machine)
    return !!computer && accountView(computer, account.agent, account).situation === 'unnamed'
  }
  const accounts = every.filter(account => knowsAgent(account.agent) && !cannotUse(account))
  const [first] = computers
  if (!first) return { title: 'Add your first computer', text: 'Legan works on your own computer, with the AI you already use.' }
  const online = computers.filter(computer => computer.status === 'online')
  if (!online.length) return computers.length === 1
    ? { title: `${first.name} is offline`, text: 'Wake it up, or start Legan there.' }
    : { title: 'All your computers are offline', text: 'Wake one up, or start Legan on it.' }
  const on = (state: AgentAccount['state'], among: readonly Computer[]) => accounts.filter(account => account.state === state && among.some(computer => computer.id === account.machine))
  const able = online.filter(computer => !isWindows(computer))
  if (!able.length) return {
    title: 'Legan can’t work on Windows yet',
    text: 'Add a Mac or a Linux computer.',
  }
  const [asks] = on('changed', able)
  if (asks) return {
    title: `New sign-in on ${online.find(computer => computer.id === asks.machine)!.name}`,
    text: `${AGENTS[asks.agent].label} is signed in with another account there. Choose if Legan may use it.`,
  }
  const open = able.filter(computer => !computer.pausedAt)
  const usable = on('ready', open)
  const programs = AGENT_IDS.filter(id => readyOn(computers, every, id).length).map(id => AGENTS[id].label)
  const works = readyWithoutSignIn(list)
  const own = list.filter(one => works.includes(one))
  const ready = [...new Set([...programs, ...own.map(one => one.own!.name)])]
  const names = !programs.length && own[0]?.called === 'hub' ? capital(and(ready)) : and(ready)
  const count = computers.length === 1 ? `${first.name} is online.` : online.length < computers.length ? `${online.length} of ${computers.length} computers are online.` : computers.length === 2 ? 'Both computers are online.' : `All ${computers.length} computers are online.`
  const says = ready.length ? `${count} ${names} ${ready.length === 1 ? 'is' : 'are'} ready.` : count
  if (running) return { title: running === 1 ? 'One job is running' : `${running} jobs are running`, text: says, calm: true }
  if (ready.length) return { title: 'Ready for work', text: says, calm: true }
  if (!open.length) return { title: able.length === 1 ? `${able[0]!.name} is paused` : 'Your computers are paused', text: `Open ${able.length === 1 ? 'it' : 'one'} and turn on “Take new work”.` }
  const { title, text } = list.find(one => one.lost)?.lost ?? needOf(open, usable, accounts)
  return { title, text: `${text}${byChoice(list)}` }
}

export const headlineOf = (...facts: Parameters<typeof asksOf>): Headline => ({ calm: false, ...asksOf(...facts) })
