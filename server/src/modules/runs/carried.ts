import type { MessageWriter } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type FileId, type Queryable, type RunId } from '../../platform/index.ts'

export type Writer = MessageWriter
export type WrittenBy = { by: 'agent'; run: RunId } | { by: 'legan'; run?: RunId } | Extract<Writer, { by: 'connection' }>

export type WrittenPlace = { run: RunId | null; document: null; wrote: Writer }

export type Carried = { outside: boolean; usedWeb: boolean }

export const CLEAN = "(r.mode = 'work' and r.web)"

export const AGENT_SAID = `(message <> '' and repeats is null and quote @> '[{"wrote":{"by":"connection"}}]')`

const BEFORE = 'e.account_id = f.account_id and e.session_id = f.session_id and e.n <= f.n'

const NOTHING: Carried = { outside: false, usedWeb: false }

export async function carriedBy(q: Queryable, accountId: AccountId, person: AccountId, runIds: readonly RunId[] = [], outsideNow: (runIds: readonly RunId[]) => Promise<ReadonlySet<RunId>>): Promise<Carried> {
  if (!runIds.length) return NOTHING
  const asked = [...new Set(runIds)]
  const { rows } = await q.query<{ outside: boolean; used_web: boolean }>(
    `select ${CLEAN} is not true as outside,
       (r.web and r.ended_at is null) or exists (select 1 from runs_runs e where e.account_id = r.account_id and e.session_id = r.session_id and e.n <= r.n and (e.id = r.id or e.claimed_by is not null) and e.used_web) as used_web
     from runs_runs r where r.account_id = $1 and r.id = any($2) and (r.turn is null or r.ask is not null) and coalesce(r.started_by, r.account_id) = $3`,
    [accountId, asked, person],
  )
  if (rows.length !== asked.length) throw new HttpError(404, 'not_found', 'Nothing is here.')
  return { outside: rows.some(row => row.outside) || (await outsideNow(asked)).size > 0, usedWeb: rows.some(row => row.used_web) }
}

export async function writerOf(q: Queryable, accountId: AccountId, written: WrittenBy | undefined): Promise<WrittenPlace | null> {
  if (!written) return null
  if (written.by === 'connection') return { run: null, document: null, wrote: written }
  if (!written.run) return { run: null, document: null, wrote: { by: 'legan' } }
  const { rows: [row] } = await q.query<{ chat: string }>('select session_id as chat from runs_runs where account_id = $1 and id = $2', [accountId, written.run])
  return row ? { run: written.run, document: null, wrote: { by: written.by, chat: row.chat } } : null
}

export async function holdOutside(q: Queryable, accountId: AccountId, sessionIds: readonly string[]): Promise<ReadonlySet<string>> {
  const asked = new Set(sessionIds)
  if (!asked.size) return asked
  const { rows } = await q.query<{ id: string }>(
    `select r.session_id as id from runs_runs r where r.account_id = $1 and r.session_id = any($2) group by r.session_id having bool_and(${CLEAN} is true)`,
    [accountId, [...asked]],
  )
  for (const { id } of rows) asked.delete(id)
  return asked
}

export async function passOnChats(q: Queryable, accountId: AccountId, runId: RunId, from: readonly (string | null)[]): Promise<void> {
  const runs = from.filter(id => id !== null)
  if (!runs.length) return
  await q.query(
    `update runs_runs r set saw_chats = true, read_runs = passed.read from (
       select coalesce(bool_or(e.saw_chats), false) as saw, array(select distinct one from runs_runs f join runs_runs e on ${BEFORE} cross join unnest(e.read_runs) as one where f.account_id = $1 and f.id = any($3)) as read
       from runs_runs f join runs_runs e on ${BEFORE} where f.account_id = $1 and f.id = any($3)
     ) passed where r.account_id = $1 and r.id = $2 and passed.saw`,
    [accountId, runId, runs],
  )
}

export async function carriedIn(q: Queryable, accountId: AccountId, sessionId: string): Promise<{ ids: string[]; files: FileId[]; runs: RunId[]; agentWords: string | null }> {
  const { rows } = await q.query<{ ids: string[]; files: FileId[]; runs: RunId[]; said: Date | null }>(
    `select array(select document_id union select project_id union select unnest(given) union select jsonb_array_elements_text(sources)
         union select input ->> 'document' from jsonb_array_elements(inputs) input union select place ->> 'document' from jsonb_array_elements(quote) place) as ids,
       array(select input ->> 'fileId' from jsonb_array_elements(inputs) input where input ->> 'document' is null) as files,
       array(select place ->> 'run' from jsonb_array_elements(quote) place where place ->> 'carried' = 'true') as runs,
       case when ${AGENT_SAID} then created_at end as said
     from runs_runs where account_id = $1 and session_id = $2 and turn is null`,
    [accountId, sessionId],
  )
  const once = <T extends string>(of: (row: (typeof rows)[number]) => readonly T[]) => [...new Set(rows.flatMap(of).filter(Boolean))]
  return { ids: once(row => row.ids), files: once(row => row.files), runs: once(row => row.runs), agentWords: rows.flatMap(({ said }) => said?.toISOString() ?? []).toSorted().at(-1) ?? null }
}
