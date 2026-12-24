import type { ProjectCounts, ProjectDay, ProjectHistory } from '../../../../shared/index.ts'
import type { AccountId, Queryable } from '../../platform/index.ts'
import { countedAs } from './countedAs.ts'

export type IssueStep = { id: string; project: string | null; status: string | null; at: Date }

const QUARTER_HOUR = 15 * 60_000

export function dayIn(zone: string): ((at: Date) => string) | null {
  if (!zone) return null
  let format: Intl.DateTimeFormat
  try {
    format = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
  } catch {
    return null
  }
  const known = new Map<number, string>()
  return at => {
    const slot = Math.floor(at.getTime() / QUARTER_HOUR)
    let day = known.get(slot)
    if (day === undefined) known.set(slot, (day = format.format(slot * QUARTER_HOUR)))
    return day
  }
}

const differs = (a: ProjectCounts, b: ProjectCounts | undefined) => a.done !== (b?.done ?? 0) || a.active !== (b?.active ?? 0) || a.todo !== (b?.todo ?? 0)

export function foldHistory(steps: readonly IssueStep[], dayOf: (at: Date) => string): ProjectHistory {
  const issues = new Map<string, IssueStep>()
  const counts = new Map<string, ProjectCounts>()
  const history = new Map<string, ProjectDay[]>()
  const touched = new Set<string>()
  let day = ''

  const count = (step: IssueStep | undefined, by: 1 | -1) => {
    if (!step?.project) return
    const as = countedAs(step.status)
    if (!as) return
    let now = counts.get(step.project)
    if (!now) counts.set(step.project, (now = { done: 0, active: 0, todo: 0 }))
    now[as] += by
    touched.add(step.project)
  }
  const closeDay = () => {
    for (const project of touched) {
      const now = counts.get(project)
      const days = history.get(project) ?? []
      if (!now || !differs(now, days.at(-1))) continue
      days.push({ day, ...now })
      history.set(project, days)
    }
    touched.clear()
  }

  for (const step of steps) {
    const next = dayOf(step.at)
    if (next > day) {
      closeDay()
      day = next
    }
    count(issues.get(step.id), -1)
    count(step, 1)
    issues.set(step.id, step)
  }
  closeDay()
  return Object.fromEntries(history)
}

export async function readHistory(q: Queryable, accountId: AccountId, dayOf: (at: Date) => string): Promise<ProjectHistory> {
  const { rows } = await q.query<IssueStep>(
    `with states as materialized (
       select seq, id, created_at, data->>'project' as project, data->>'status' as status
       from workspace_changes
       where account_id = $1 and collection = 'issues'
     ),
     steps as (
       select *, lag(project) over issue as was_in, lag(status) over issue as was
       from states
       window issue as (partition by id order by seq)
     )
     select id, project, status, created_at as at
     from steps
     where project is distinct from was_in or status is distinct from was
     order by seq`,
    [accountId],
  )
  return foldHistory(rows, dayOf)
}
