import type { Computer } from '../../../../shared/index.ts'
import { AGENTS, firstAble } from '../agent/computer.ts'
import { capital, throughHub, type HubPlace } from '../hubs/hubs.ts'
import { whenText } from '../when.ts'
import type { Account } from './accounts.ts'
import { runsWithoutSignIn } from './states.ts'

const AGENT = firstAble('hub')

export function fromHub(hub: HubPlace, computers: readonly Computer[]): Omit<Account, 'on'> {
  const { source, label: name, guest, machine, users: ids, state, until, serves, cost, price } = hub
  const holder = computers.find(({ id }) => id === machine) ?? null
  const users = computers.filter(({ id }) => ids.includes(id))
  const able = users.filter(computer => runsWithoutSignIn(computer, AGENT))
  const Name = capital(name)
  const says = (): [string, string] | null => {
    if (!users.length) return ['Not used', `No Mac or Linux computer uses ${name}`]
    if (state === 'silent') return ['Doesn’t answer', `${Name} doesn’t answer`]
    if (!serves) return ['No account', `${Name} has no account for ${AGENTS[AGENT].label}`]
    if (state === 'limited') return ['Limit reached', `Your limit on ${name} is reached until ${whenText(until, { mid: true })}. You can ask its owner for a higher one`]
    if (state === 'off') return ['Hub is off', `${Name} is off`]
    if (state === 'offline') return ['Hub is offline', `${Name} is offline`]
    return able.length ? null : ['No computer ready', `No computer that uses ${name} is ready`]
  }
  const [short = null, stops = null] = says() ?? []
  return {
    source, hub, agent: AGENT, called: 'hub', ownModel: true, mayStillWork: false, canPick: true,
    offered: users.length > 0 && serves,
    name: `${AGENTS[AGENT].label}, ${throughHub(name)}`,
    computer: users[0] ?? (guest ? holder : null),
    short, stops,
    lost: !guest && serves && able.length && (state === 'off' || state === 'offline') ? { title: `${Name} doesn’t answer`, text: 'Check that its computer is awake and the hub is on.' } : null,
    own: { name, heldBy: machine, readyOn: stops || guest ? [] : able.map(({ id }) => id) },
    cost,
    paid: !!cost && users.length > 0,
    price,
  }
}
