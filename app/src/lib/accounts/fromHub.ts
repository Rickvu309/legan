import type { AgentId, Computer, Hub } from '../../../../shared/index.ts'
import { AGENTS, isWindows } from '../agent/computer.ts'
import { capital, hubPrice, hubSource, throughHub } from '../hubs/hubs.ts'
import type { Account } from './accounts.ts'
import { runsWithoutSignIn } from './states.ts'

const AGENT: AgentId = 'claude'

export function fromHub(hub: Hub, computers: readonly Computer[]): Omit<Account, 'on'> {
  const holder = computers.find(({ id }) => id === hub.machine)
  const users = computers.filter(computer => !isWindows(computer) && hub.callers.some(caller => caller.machine === computer.id && caller.state === 'joined' && !caller.refusal))
  const able = users.filter(computer => runsWithoutSignIn(computer, AGENT))
  const accounts = hub.accounts.filter(({ on, form }) => on && form === 'anthropic')
  const keys = accounts.filter(({ kind }) => kind === 'key').length
  const name = `the hub on ${holder?.name ?? 'a computer'}`
  const Name = capital(name)
  const says = (): [string, string] | null => {
    if (!users.length) return ['Not used', `No Mac or Linux computer uses ${name}`]
    if (!accounts.length) return ['No account', `${Name} has no account for ${AGENTS[AGENT].label}`]
    if (!hub.on) return ['Hub is off', `${Name} is off`]
    if (holder?.status !== 'online') return ['Hub is offline', `${Name} is offline`]
    return able.length ? null : ['No computer ready', `No computer that uses ${name} is ready`]
  }
  const [short = null, stops = null] = says() ?? []
  return {
    source: hubSource(AGENT, hub.machine), agent: AGENT, called: 'hub', ownModel: true, mayStillWork: false, canPick: true,
    offered: users.length > 0 && accounts.length > 0,
    name: `${AGENTS[AGENT].label}, ${throughHub(name)}`,
    computer: users[0] ?? null,
    short, stops,
    own: { name, heldBy: hub.machine, readyOn: stops ? [] : able.map(({ id }) => id) },
    cost: !keys ? null : keys === accounts.length ? 'Charged per use' : 'May be charged per use',
    paid: keys > 0 && users.length > 0,
    price: hubPrice(hub.accounts, name),
  }
}
