import type { ProjectCounts, ProjectDay, ProjectHistory } from '../../../../shared/index.ts'
import type { AccountId, Db, Tx } from '../../platform/index.ts'
import type { Reader, WorkspaceRecord } from './index.ts'
import { readLastData } from './read.ts'
import { soleOwner } from './reading.ts'
import { PLACE_FIELDS } from './recordAccess.ts'
import { fieldsSql, gateIn } from './visible.ts'
import { countedAs } from './countedAs.ts'
import { historyMemoryFor, type Step } from './historyMemory.ts'

export { createHistoryMemory, historyMemoryFor } from './historyMemory.ts'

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

async function issueSteps(q: Tx, accountId: AccountId): Promise<Step[]> {
  const { rows } = await q.query<Step>(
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
     select seq::float8 as seq, id, project, status, created_at as at
     from steps
     where project is distinct from was_in or status is distinct from was
     order by seq`,
    [accountId],
  )
  return rows
}

async function stepsIn(db: Db, tx: Tx, workspace: AccountId) {
  const store = historyMemoryFor(db)
  if (!store.enabled) return issueSteps(tx, workspace)
  const { rows } = await tx.query<{ first: string | null; latest: string | null }>(
    'select min(seq) as first, max(seq) as latest from workspace_changes where account_id = $1',
    [workspace],
  )
  const first = Number(rows[0]!.first)
  const latest = Number(rows[0]!.latest)
  if (!Number.isSafeInteger(latest)) return issueSteps(tx, workspace)
  const prefix = store.prefix(workspace, first, latest)
  if (!prefix) {
    const steps = await issueSteps(tx, workspace)
    tx.afterCommit(() => store.publish(workspace, first, latest, steps))
    return steps
  }
  const { steps, through } = prefix
  if (latest === through) return steps
  const { rows: tail } = await tx.query<Step>(
    `select seq::float8 as seq, id, data->>'project' as project, data->>'status' as status, created_at as at
     from workspace_changes
     where account_id = $1 and seq > $2 and collection = 'issues'
     order by seq`,
    [workspace, through],
  )
  if (!tail.length) {
    tx.afterCommit(() => store.advance(workspace, first, through, latest))
    return steps
  }
  const last = new Map<string, Step>()
  for (const step of steps) last.set(step.id, step)
  for (const step of tail) {
    const before = last.get(step.id)
    if ((before?.project ?? null) === step.project && (before?.status ?? null) === step.status) continue
    steps.push(step)
    last.set(step.id, step)
  }
  tx.afterCommit(() => store.publish(workspace, first, latest, steps))
  return steps
}

async function placesIn(tx: Tx, workspace: AccountId) {
  const { rows } = await tx.query<Omit<WorkspaceRecord, 'rev'> & { rev: string }>(
    `select collection, id, rev, deleted, ${fieldsSql(2)} as data from workspace_records
     where account_id = $1 and (collection = 'issues' or (collection = 'projects' and not deleted))`,
    [workspace, PLACE_FIELDS],
  )
  const last = await readLastData(tx, workspace, 'issues', rows.filter(row => row.deleted).map(row => row.id))
  const gone = new Set<WorkspaceRecord>()
  const records = rows.map(row => {
    const record = { collection: row.collection, id: row.id, rev: Number(row.rev), deleted: false, data: row.deleted ? last.get(row.id) ?? {} : row.data }
    if (row.deleted) gone.add(record)
    return record
  })
  return { records, gone }
}

export async function readHistory(db: Db, reader: Reader, membershipIn: Parameters<typeof gateIn>[2], dayOf: (at: Date) => string): Promise<ProjectHistory> {
  return db.tx(async tx => {
    await tx.query('set transaction isolation level repeatable read, read only')
    const gate = await gateIn(tx, reader, membershipIn)
    if (!gate) return {}
    const steps = await stepsIn(db, tx, reader.workspace)
    if (soleOwner(gate.membership)) return foldHistory(steps, dayOf)
    const { records, gone } = await placesIn(tx, reader.workspace)
    const issues = new Set<string>()
    const projects = new Set<string>()
    for (const { record } of await gate.filter(records, gone)) {
      if (record.collection === 'issues') issues.add(record.id)
      else projects.add(record.id)
    }
    const history = foldHistory(steps.filter(step => issues.has(step.id)), dayOf)
    return Object.fromEntries(Object.entries(history).filter(([project]) => projects.has(project)))
  })
}
