import type { AgentAccount, Computer } from '../../../../shared/index.ts'
import { accountView } from '../../lib/accounts/accountStates.ts'
import { readyWithoutSignIn, type Account } from '../../lib/accounts/accounts.ts'
import { AGENTS, AGENT_IDS, anyAgent, isWindows, knowsAgent } from '../../lib/agent/computer.ts'
import { capital } from '../../lib/hubs/hubs.ts'

type Headline = { title: string; text: string }

const PEOPLE: ReadonlySet<string> = new Set(AGENT_IDS.flatMap(id => AGENTS[id].planSignIn?.method ?? []))

const NAMED = 3

const byChoice = (list: readonly Account[]): string => {
  const hub = list.find(one => one.hub?.guest && !one.stops)?.hub
  return hub ? ` Work can also go through ${hub.label} once you choose it in What goes where.` : ''
}

const problemOf = (computer: Computer | undefined, id: string): string | undefined => computer?.agents?.find(agent => agent.id === id)?.problem

const and = (names: readonly string[]): string => new Intl.ListFormat('en').format(names.length > NAMED + 1 ? [...names.slice(0, NAMED), `${names.length - NAMED} more`] : names)

function uncheckedOn(open: readonly Computer[]): Headline | null {
  for (const computer of open) {
    for (const id of AGENT_IDS) {
      const { byItself } = accountView(computer, id, null)
      if (byItself) return { title: `${AGENTS[id].label} isn’t checked yet`, text: byItself }
    }
  }
  return null
}

function needOf(open: readonly Computer[], usable: readonly AgentAccount[], accounts: readonly AgentAccount[]): Headline {
  const on = (state: AgentAccount['state']) => accounts.filter(account => account.state === state && open.some(computer => computer.id === account.machine))
  const [off] = on('disconnected')
  if (off) return { title: `${AGENTS[off.agent].label} is disconnected`, text: `Connect ${AGENTS[off.agent].label} to let it take new work.` }
  if (usable.some(({ agent, machine }) => problemOf(open.find(({ id }) => id === machine), agent) !== 'unchecked')) return { title: 'Your AI needs a fix', text: `Open a computer’s page to see what stops ${anyAgent()} there.` }
  const key = on('expired').find(account => !PEOPLE.has(account.method))
  if (key) return { title: `Replace a key for ${AGENTS[key.agent].label}`, text: `The key or token on ${open.find(computer => computer.id === key.machine)!.name} has expired. Replace it there.` }
  const ended = [...on('signed_out'), ...on('expired')].some(({ agent, machine }) => problemOf(open.find(({ id }) => id === machine), agent) !== 'unchecked')
  const unchecked = ended ? null : uncheckedOn(open)
  if (unchecked) return unchecked
  const signs = open.filter(computer => !computer.updateAvailable || accounts.some(account => account.machine === computer.id))
  if (!signs.length) return {
    title: open.length === 1 ? `Legan on ${open[0]!.name} is out of date` : 'Legan is out of date on your computers',
    text: !open.some(computer => computer.notTaken?.why === 'needs_command') ? 'It updates by itself when it isn’t working, then your accounts show here.'
      : open.length === 1 ? 'This update needs a command. The computer’s page has it. After you run it, your accounts show here.'
      : 'Each computer’s page says how it updates. After the update, your accounts show here.',
  }
  return { title: signs.length === 1 ? `Sign in on ${signs[0]!.name}` : 'Sign in on a computer', text: `Sign in to ${anyAgent()} to start work.` }
}

export function headlineOf(computers: readonly Computer[], every: readonly AgentAccount[], running: number, list: readonly Account[]): Headline {
  const cannotUse = (account: AgentAccount): boolean => {
    const computer = computers.find(({ id }) => id === account.machine)
    return !!computer && accountView(computer, account.agent, account).situation === 'unnamed'
  }
  const accounts = every.filter(account => knowsAgent(account.agent) && !cannotUse(account))
  const [first] = computers
  if (!first) return { title: 'Add your first computer', text: `Legan runs your work on a computer where you’ve signed in to ${anyAgent()}.` }
  const online = computers.filter(computer => computer.status === 'online')
  if (!online.length) return computers.length === 1
    ? { title: `${first.name} is offline`, text: 'Wake it, or start Legan on it again.' }
    : { title: 'All computers are offline', text: 'Wake a computer or start Legan on it.' }
  const on = (state: AgentAccount['state'], among: readonly Computer[]) => accounts.filter(account => account.state === state && among.some(computer => computer.id === account.machine))
  const able = online.filter(computer => !isWindows(computer))
  if (!able.length) return {
    title: 'Legan doesn’t start work on Windows yet',
    text: 'Use a Mac or a Linux computer.',
  }
  const [asks] = on('changed', able)
  if (asks) return {
    title: 'Check your new sign-in',
    text: `${AGENTS[asks.agent].label} changed accounts on ${online.find(computer => computer.id === asks.machine)!.name}. Choose whether to use the new sign-in.`,
  }
  const open = able.filter(computer => !computer.pausedAt)
  const usable = on('ready', open)
  const programs = AGENT_IDS.filter(id => usable.some(account => account.agent === id && !problemOf(open.find(computer => computer.id === account.machine), id))).map(id => AGENTS[id].label)
  const works = readyWithoutSignIn(list)
  const own = list.filter(one => works.includes(one))
  const ready = [...new Set([...programs, ...own.map(one => one.own!.name)])]
  const names = !programs.length && own[0]?.called === 'hub' ? capital(and(ready)) : and(ready)
  const count = computers.length === 1 ? `${first.name} is online.` : `${online.length} of ${computers.length} computers are online.`
  const says = ready.length ? `${count} ${names} ${ready.length === 1 ? 'is' : 'are'} ready.` : count
  if (running) return { title: running === 1 ? 'One job is running' : `${running} jobs are running`, text: says }
  if (ready.length) return { title: 'Ready for work', text: says }
  if (!open.length) return { title: able.length === 1 ? `${able[0]!.name} is paused` : 'Your computers are paused', text: 'Open a computer’s page to let it take new work.' }
  const { title, text } = list.find(one => one.lost)?.lost ?? needOf(open, usable, accounts)
  return { title, text: `${text}${byChoice(list)}` }
}
