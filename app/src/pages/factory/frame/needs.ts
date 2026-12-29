import { AGENTS, anyAgent } from '../../../lib/agent/computer.ts'
import { readyWithoutSignIn, type Account } from '../../../lib/accounts/accounts.ts'

export function needs(accounts: readonly Account[]): string {
  const [through] = accounts.some(one => one.called === 'account' && !one.stops) ? [] : readyWithoutSignIn(accounts)
  if (through?.own) return `You can plan right away. A build can use ${through.own.name}, and ${AGENTS[through.agent].label} needs no sign-in for it.`
  const more = anyAgent({ ability: 'builds', onlyChoice: true })
  const either = anyAgent({ ability: 'builds', computers: [{}] })
  return `You can plan right away. A build needs a Mac or a Linux computer you own, with ${either} signed in${more ? `, or ${more} on Linux` : ''}.`
}
