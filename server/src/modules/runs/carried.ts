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

type Quoting = { sessionId: string; startedBy?: AccountId; quote?: readonly { run: string | null; carried?: true; wrote?: Writer }[] | null; carries?: readonly RunId[]; messageCarries?: readonly RunId[] }

export async function withQuoted<T extends Quoting>(q: Queryable, accountId: AccountId, sent: T): Promise<T> {
  const places = (sent.quote ?? []).filter(({ carried, wrote }) => !carried && (!wrote || wrote.by === 'agent'))
  const asked = places.flatMap(({ run }) => run ?? [])
  if (!asked.length) return sent
  const { rows } = await q.query<{ id: RunId }>(
    `select r.id from runs_runs r where r.account_id = $1 and r.id = any($2) and r.session_id <> $3 and (r.turn is null or r.ask is not null) and coalesce(r.started_by, r.account_id) = $4`,
    [accountId, asked, sent.sessionId, sent.startedBy ?? accountId],
  )
  if (!rows.length) return sent
  const carries = sent.carries ?? []
  const writers = rows.flatMap(({ id }) => (places.some(({ run, wrote }) => wrote && run === id) ? [id] : []))
  return { ...sent, messageCarries: [...sent.messageCarries ?? carries, ...writers], carries: [...new Set([...carries, ...rows.map(({ id }) => id)])] }
}

export type Behind = { files: FileId[]; projects: string[] }

type ReadTurn = { id: RunId; chat: string; without: RunId[]; project: string | null; files: FileId[] }

function behindIn(turns: readonly ReadTurn[], read: ReadonlySet<RunId>): ReadTurn[] {
  const leftOut = new Map<string, ReadonlySet<RunId>>()
  return turns.filter(({ id, chat, without }) => {
    const before = leftOut.get(chat)
    if (read.has(id)) leftOut.set(chat, new Set(before ? without.filter(one => before.has(one)) : without))
    return leftOut.get(chat)?.has(id) === false
  })
}

export async function behindRead(q: Queryable, accountId: AccountId, lists: readonly (readonly RunId[])[]): Promise<Behind[]> {
  const asked = [...new Set(lists.flat())]
  const { rows } = asked.length ? await q.query<ReadTurn>(
    `select e.id, e.session_id as chat, e.without, e.project_id as project, array(select input ->> 'fileId' from jsonb_array_elements(e.inputs) as input) as files
     from (select session_id, max(n) as n from runs_runs where account_id = $1 and id = any($2) group by session_id) f
     join runs_runs e on e.account_id = $1 and e.session_id = f.session_id and e.n <= f.n order by e.n desc`,
    [accountId, asked],
  ) : { rows: [] }
  return lists.map(list => {
    const turns = list.length ? behindIn(rows, new Set(list)) : []
    return { files: [...new Set(turns.flatMap(turn => turn.files))], projects: [...new Set(turns.flatMap(turn => turn.project ?? []))] }
  })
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

export async function sawChatsIn(q: Queryable, accountId: AccountId, runIds: readonly RunId[]): Promise<boolean> {
  const { rows } = await q.query<{ saw: boolean }>(`select coalesce(bool_or(e.saw_chats), false) as saw from runs_runs f join runs_runs e on ${BEFORE} where f.account_id = $1 and f.id = any($2)`, [accountId, runIds])
  return rows[0]?.saw === true
}

export async function passOnChats(q: Queryable, accountId: AccountId, runId: RunId, { carries, quotes = [], isWork = false }: { carries: readonly RunId[]; quotes?: readonly (string | null)[]; isWork?: boolean }): Promise<void> {
  const runs = [...carries, ...quotes.filter(id => id !== null)]
  if (!runs.length) return
  await q.query(
    `update runs_runs r set saw_chats = r.saw_chats or passed.saw or $5, read_runs = array(
       select unnest(r.read_runs) union select unnest(passed.read) union select unnest(array[f.id, f.repeats]) from runs_runs f where f.account_id = $1 and f.id = any($4) except select null
     ) from (
       select coalesce(bool_or(e.saw_chats), false) as saw, array(select distinct one from runs_runs f join runs_runs e on ${BEFORE} cross join unnest(e.read_runs) as one where f.account_id = $1 and f.id = any($3)) as read
       from runs_runs f join runs_runs e on ${BEFORE} where f.account_id = $1 and f.id = any($3)
     ) passed where r.account_id = $1 and r.id = $2`,
    [accountId, runId, runs, carries, isWork],
  )
}

export async function carriedIn(q: Queryable, accountId: AccountId, sessionId: string): Promise<{ ids: string[]; files: FileId[]; runs: RunId[]; agentWords: string | null }> {
  const { rows } = await q.query<{ ids: string[]; files: FileId[]; runs: RunId[]; read_runs: RunId[]; said: Date | null }>(
    `select read_runs, array(select issue_id union select document_id union select project_id
         union select source from unnest(given) source where not coalesce(kinds -> source ? 'watched', false) union select jsonb_array_elements_text(sources)
         union select input ->> 'document' from jsonb_array_elements(inputs) input union select place ->> 'document' from jsonb_array_elements(quote) place) as ids,
       array(select input ->> 'fileId' from jsonb_array_elements(inputs) input where input ->> 'document' is null) as files,
       array(select place ->> 'run' from jsonb_array_elements(quote) place where place ->> 'carried' = 'true') as runs,
       case when ${AGENT_SAID} then created_at end as said
     from runs_runs where account_id = $1 and session_id = $2 and turn is null`,
    [accountId, sessionId],
  )
  const once = <T extends string>(of: (row: (typeof rows)[number]) => readonly T[]) => [...new Set(rows.flatMap(of).filter(Boolean))]
  const [behind] = await behindRead(q, accountId, [once(row => row.read_runs)])
  return { ids: [...once(row => row.ids), ...behind!.projects], files: [...once(row => row.files), ...behind!.files], runs: once(row => row.runs), agentWords: rows.flatMap(({ said }) => said?.toISOString() ?? []).toSorted().at(-1) ?? null }
}
