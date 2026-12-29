import { AGENTS, anyAgent } from '../../../lib/agent/computer.ts'
import { readyWithoutSignIn, type Account } from '../../../lib/accounts/accounts.ts'

export function needs(accounts: readonly Account[]): string {
  const [through] = accounts.some(one => one.called === 'account' && !one.stops) ? [] : readyWithoutSignIn(accounts)
  return through?.own
    ? `You can plan right away. A build can use ${through.own.name}, and ${AGENTS[through.agent].label} needs no sign-in for it.`
    : `You can plan right away. A build needs a Mac or a Linux computer you own, with ${anyAgent('builds')} signed in.`
}
