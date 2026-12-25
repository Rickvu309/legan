import type { AgentRun, TokenWeek } from '../../../../shared/index.ts'
import { AGENT_NAME } from '../../lib/agent/agentSession.ts'
import { WORK_NAMES } from '../../lib/why/why.ts'
import { dayOf, figure, type Choice, type Week, type Words } from './hubTokens.ts'

type Named = readonly { id: string; name: string }[]

export const JOB_GROUPINGS: readonly Choice[] = [
  { value: 'day', label: 'By day', column: 'Day' },
  { value: 'computer', label: 'By computer', column: 'Computer' },
  { value: 'work', label: 'By kind of work', column: 'Kind of work' },
  { value: 'account', label: 'By account', column: 'Account' },
  { value: 'model', label: 'By model', column: 'Model' },
]

export const JOB_WORDS: Words = {
  unit: 'job',
  never: { label: 'No tokens counted yet', description: 'Counts show here when a job ends.' },
  lost: n => `No token count arrived for ${n === 1 ? 'this job' : 'these jobs'}`,
}

const NO_NAME = 'unnamed'

const accountKey = ({ agent, source, label }: TokenWeek['rows'][number]): string => source ?? (label ? `${agent} ${label}` : NO_NAME)

const workName = (kind: string): string => kind in WORK_NAMES ? WORK_NAMES[kind as keyof typeof WORK_NAMES] : 'Other work'

export function jobWeek({ from, first, rows }: TokenWeek, computers: Named): Week {
  const names = new Map(computers.map(({ id, name }) => [id, name]))
  const accounts = new Map(rows.flatMap(row => row.label ? [[accountKey(row), `${AGENT_NAME[row.agent]}, ${row.label}`] as const] : []))
  return {
    from, first: first && dayOf(new Date(first)), since: first,
    rows: rows.map(row => ({ ...row, caller: row.machine, account: accounts.has(accountKey(row)) ? accountKey(row) : NO_NAME, work: workName(row.kind) })),
    callers: [...new Set(rows.map(({ machine }) => machine))].map(id => ({ id, name: names.get(id) ?? 'A computer you removed' })),
    accounts: [...accounts, [NO_NAME, 'Account not named'] as const].map(([id, name]) => ({ id, name })),
  }
}

const usesAi = ({ choice, work, agentSessionId }: Pick<AgentRun, 'choice' | 'work' | 'agentSessionId'>): boolean =>
  !!agentSessionId && choice?.kind !== 'checks' && choice?.kind !== 'delivery' && (!work || work.action === 'build' || work.action === 'test')

export function spentText(run: Pick<AgentRun, 'tokens' | 'choice' | 'work' | 'agentSessionId' | 'endedAt'>, since: string | null): string {
  const { tokens, endedAt } = run
  if (!tokens?.length) return since && endedAt && Date.parse(endedAt) >= Date.parse(since) && usesAi(run) ? 'Tokens not counted.' : ''
  const all = tokens.reduce((sum, { fresh, cached, written, output }) => sum + fresh + cached + written + output, 0)
  const cached = tokens.reduce((sum, one) => sum + one.cached, 0)
  return `${figure(all)} ${all === 1 ? 'token' : 'tokens'}${cached ? `, ${figure(cached)} of them from the cache` : ''}.`
}
