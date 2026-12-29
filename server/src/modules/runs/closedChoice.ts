import { isDeepStrictEqual } from 'node:util'
import { listed } from '../../platform/agents/agentList.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Policy } from '../workspace/index.ts'

type Data = Readonly<Record<string, unknown>>

const fields = (value: unknown): Data => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Data) : {})

function newlyChosen(before: Data, next: Data): string[] {
  const routes = fields(before['routes'])
  const changed = Object.entries(fields(next['routes'])).flatMap(([kind, route]) => (isDeepStrictEqual(route, routes[kind]) ? [] : [fields(route)['agent']]))
  return [...(next['agent'] === before['agent'] ? [] : [next['agent']]), ...changed].filter(agent => typeof agent === 'string')
}

export const closedChoice = ({ openAgents, agentClosed }: Pick<IdentityHandle, 'openAgents' | 'agentClosed'>, settingsOf: (data: Data) => unknown): NonNullable<Policy['refuses']> =>
  async (tx, accountId, id, before, next) => {
    if (id !== 'computer') return null
    const byChoice = newlyChosen(fields(before && settingsOf(before)), fields(settingsOf(next))).filter(agent => listed(agent)?.byChoice)
    if (!byChoice.length) return null
    const open = await openAgents({ workspace: accountId, person: accountId }, tx)
    const closed = byChoice.find(agent => !open(agent))
    return closed === undefined ? null : agentClosed(closed)
  }
