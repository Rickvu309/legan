import type { SourceAnswer, TokenWeek } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type Queryable } from '../../platform/index.ts'
import type { PageAgents } from '../../platform/pageAgents/pageAgents.ts'

export type Knows = PageAgents['knows']

const RELOAD = { reason: 'page_outdated', text: 'Reload this page to go on with this work.' }

export function mustKnow(knows: Knows | undefined, ...agents: unknown[]): void {
  if (knows && !agents.every(knows)) throw new HttpError(409, RELOAD.reason, RELOAD.text)
}

const part = (value: unknown, field: string): unknown => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[field] : undefined)

export async function buildsWith(tx: Queryable, accountId: AccountId, issue: { id: string | null; data: unknown }): Promise<unknown> {
  const build = part(issue.data, 'build')
  const agent = part(build, 'agent')
  if (issue.id === null || typeof agent !== 'string') return null
  const { rows: [last] } = await tx.query<{ at: Date | null }>('select max(created_at) as at from runs_runs where account_id = $1 and issue_id = $2 and turn is null', [accountId, issue.id])
  return !last?.at || String(part(build, 'at') ?? '') > last.at.toISOString() ? agent : null
}

export const answerForPage = (answer: SourceAnswer, page: PageAgents): SourceAnswer =>
  page.knows(answer.chosen?.agent) ? answer : { chosen: null, waiting: null, refused: { ...RELOAD, machine: null, account: null } }

export const weekForPage = (week: TokenWeek, page: PageAgents): TokenWeek => ({ ...week, rows: week.rows.filter(({ agent }) => page.knows(agent)) })
