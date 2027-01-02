import { createHash } from 'node:crypto'
import type { AskFile } from './askFiles.ts'
import { NEXT, keepCounts } from './requestUsage.ts'
import { MOST_TRIES } from './limits.ts'
import type { AccountId, Platform, Queryable, RunId, Tx } from '../../platform/index.ts'

export type StartRow = { session: string; run: RunId; title: string; number: number; mainRun: RunId; startedBy: AccountId }
export type LatestStart = StartRow & { from: RunId[] }
export type StoppedBy = 'person' | 'main_agent' | 'with_main'
export type EveryStart = StartRow & { each: boolean; mainStop?: RunId | null; stoppedBy: StoppedBy | null }
export type NewStart = Omit<StartRow, 'number'> & { each: boolean; mainSession: string; key: string; requestRun: string; isNext: boolean; asked: readonly string[]; at: Date }
export type KeptStart = StartRow & Pick<NewStart, 'isNext' | 'asked'>

export type AskRow = { key: string; run: RunId; asked: string; talk: string; mainRun: RunId; requestRun: string; review: string | null; startedBy: AccountId; tries: number; stoppedBy: StoppedBy | null; at: Date; files: AskFile[]; carried: AskFile[]; endedRun: RunId | null }
export type GoesOnRow = { run: RunId; from: RunId[] }
export type NewAskRow = Omit<AskRow, 'tries' | 'stoppedBy' | 'review' | 'files' | 'carried' | 'endedRun'> & { files?: readonly AskFile[]; carried?: readonly AskFile[]; kind?: 'ask' | 'work'; mainSession: string; review?: string | null }

export type Stopping = { chats: string[]; questions: RunId[]; end(): Promise<void> }

export type Store = {
  on(accountId: AccountId): boolean
  hold(tx: Tx, accountId: AccountId, mainSession: string): Promise<void>
  byKey(q: Queryable, accountId: AccountId, mainSession: string, key: string): Promise<KeptStart | null>
  latest(q: Queryable, accountId: AccountId, mainSession: string): Promise<LatestStart[]>
  given(q: Queryable, accountId: AccountId, mainSession: string): Promise<number>
  every(q: Queryable, accountId: AccountId, mainSession: string): Promise<{ starts: EveryStart[]; hasAsked: boolean; hasWished: boolean; hasDeleted: boolean; hasBuilt: boolean }>
  runsOf(q: Queryable, accountId: AccountId, main: string, turns: readonly RunId[]): Promise<{ runs: RunId[]; others: RunId[] }>
  kinOf(q: Queryable, accountId: AccountId, session: string): Promise<'main' | 'subagent' | null>
  isSubagent(q: Queryable, accountId: AccountId, session: string): Promise<boolean>
  stopped(tx: Tx, accountId: AccountId, runs: readonly RunId[], by: StoppedBy): Promise<void>
  add(tx: Tx, accountId: AccountId, start: NewStart): Promise<number>
  asks(q: Queryable, accountId: AccountId, mainSession: string, key?: string): Promise<AskRow[]>
  ask(q: Queryable, accountId: AccountId, which: { run: RunId } | { main: string; key: string }): Promise<AskRow | null>
  works(q: Queryable, accountId: AccountId, mainSession: string): Promise<AskRow[]>
  begun(q: Queryable, accountId: AccountId, sessions: readonly string[], runs: readonly RunId[]): Promise<ReadonlySet<RunId>>
  goesOnIn(q: Queryable, accountId: AccountId, sessions: readonly string[]): Promise<GoesOnRow[]>
  goesOn(tx: Tx, accountId: AccountId, session: string, row: GoesOnRow): Promise<void>
  workEnded(tx: Tx, accountId: AccountId, mainSession: string, ends: readonly { line: string; run: RunId }[]): Promise<void>
  giversOf(q: Queryable, accountId: AccountId, asked: string): Promise<string[]>
  talksOf(q: Queryable, accountId: AccountId, mainSession: string): Promise<string[]>
  addAsk(tx: Tx, accountId: AccountId, ask: NewAskRow): Promise<void>
  dropAsk(tx: Tx, accountId: AccountId, run: RunId): Promise<void>
  askedAgain(tx: Tx, accountId: AccountId, before: RunId, run: RunId | null, written?: Pick<AskRow, 'files' | 'carried'>): Promise<void>
  askersOf(q: Queryable, accountId: AccountId, asked: string): Promise<{ main: string; run: RunId }[]>
  mainOf(q: Queryable, accountId: AccountId, session: string): Promise<string | null>
  forget(tx: Tx, accountId: AccountId, mainSession: string, session?: string): Promise<void>
}

const FIELDS = 'session_id as session, run_id as run, title, number, main_run as "mainRun", started_by as "startedBy"'

export const SESSION = 'sub-'
export const START = 'subagents:start:'
export const ASK = 'subagents:ask:'
export const TALK = 'ask-'
const ASKS_SHOWN = 60
const WAKE = 'subagents:wake:'

export const startIds = (mainSession: string, key: string): { session: string; request: string } => {
  const hash = createHash('sha256').update(JSON.stringify([mainSession, key])).digest('hex').slice(0, 40)
  return { session: `${SESSION}${hash}`, request: `${START}${hash}` }
}

export const nextId = (mainSession: string, key: string): string => `${NEXT}${createHash('sha256').update(JSON.stringify([mainSession, key])).digest('hex').slice(0, 40)}`

export const talkOf = (mainSession: string, asked: string): string => `${TALK}${createHash('sha256').update(JSON.stringify([mainSession, asked])).digest('hex').slice(0, 40)}`

export const askId = (mainSession: string, key: string, tries: number): string => `${ASK}${createHash('sha256').update(JSON.stringify([mainSession, key])).digest('hex').slice(0, 40)}:${tries}`

const MOVED = 'move:'
export const wakeId = (requestRun: string, name: string): string => `${WAKE}${requestRun}:${name}`

export const requestOf = ({ runId, requestId }: { runId: RunId; requestId: string | null }): RunId =>
  (requestId?.startsWith(WAKE) ? requestId.slice(WAKE.length).split(':')[0] : requestId?.startsWith(MOVED) ? requestId.slice(MOVED.length) : runId) as RunId

export type Stored<Row extends AskRow = AskRow> = Omit<Row, 'files' | 'carried'> & { files: (AskFile & { carried?: true })[] }
const ASK_FIELDS = 'n, request_key as key, run_id as run, asked_session as asked, talk, main_run as "mainRun", request_run as "requestRun", review, started_by as "startedBy", tries, stopped_by as "stoppedBy", created_at as at, files, ended_run as "endedRun"'
export const withCarried = <Row extends { files: Stored['files'] }>({ files, ...row }: Row): Omit<Row, 'files'> & Pick<AskRow, 'files' | 'carried'> => ({ ...row, files: files.filter(file => !file.carried), carried: files.flatMap(({ carried, ...file }) => (carried ? [file] : [])) })
export const filesOf = ({ files, carried }: AskRow): AskFile[] => [...files, ...carried]
const marked = (carried: readonly AskFile[]) => carried.map(file => ({ ...file, carried: true }))

const rowsOf = async (q: Queryable, accountId: AccountId, mainSession: string, kind: 'ask' | 'work', key: string | null = null): Promise<AskRow[]> => (await q.query<Stored>(
  `(select ${ASK_FIELDS} from subagents_asks where account_id = $1 and main_session = $2 and kind = $3 order by n desc limit ${ASKS_SHOWN})
   union select ${ASK_FIELDS} from subagents_asks where account_id = $1 and main_session = $2 and kind = $3 and request_key = $4 order by n`,
  [accountId, mainSession, kind, key],
)).rows.map(withCarried)

export const createStore = ({ config }: Pick<Platform, 'config'>): Store => ({
  on: accountId => config.router && config.subagents.on(accountId),
  async hold(tx, accountId, mainSession) {
    await tx.query("select pg_advisory_xact_lock(hashtextextended('subagents:' || $1 || ':' || $2, 0))", [accountId, mainSession])
  },
  async byKey(q, accountId, mainSession, key) {
    const { rows } = await q.query<KeptStart>(`select ${FIELDS}, is_next as "isNext", asked from subagents_starts where account_id = $1 and main_session = $2 and request_key = $3`, [accountId, mainSession, key])
    return rows[0] ?? null
  },
  async latest(q, accountId, mainSession) {
    const { rows } = await q.query<LatestStart>(
      `select l.session_id as session, l.run_id as run, f.title, f.number, array[f.run_id, f.main_run] as "from", l.main_run as "mainRun", l.started_by as "startedBy"
       from (select distinct on (session_id) * from subagents_starts where account_id = $1 and main_session = $2 order by session_id, n) f
       join (select distinct on (session_id) * from subagents_starts where account_id = $1 and main_session = $2 order by session_id, n desc) l using (session_id)
       order by f.n`,
      [accountId, mainSession],
    )
    return rows
  },
  async given(q, accountId, mainSession) {
    const { rows } = await q.query<{ given: number }>('select given from subagents_counts where account_id = $1 and main_session = $2', [accountId, mainSession])
    return rows[0]?.given ?? 0
  },
  async every(q, accountId, mainSession) {
    const { rows } = await q.query<EveryStart & { hasAsked: boolean; hasWished: boolean; hasDeleted: boolean; hasBuilt: boolean }>(
      `select chat.*, start.* from (select exists (select 1 from subagents_asks where account_id = $1 and main_session = $2) as "hasAsked", exists (select 1 from subagents_wishes where account_id = $1 and main_session = $2) as "hasWished", exists (select 1 from subagents_deleted where account_id = $1 and main_session = $2) as "hasDeleted", exists (select 1 from subagents_builds where account_id = $1 and main_session = $2) as "hasBuilt") chat
         left join lateral (select n, ${FIELDS}, tell_each as each, main_stop_run as "mainStop", case when main_stop_run is null then stopped_by else stop_actor end as "stoppedBy" from subagents_starts where account_id = $1 and main_session = $2) start on true order by start.n`,
      [accountId, mainSession],
    )
    return { starts: rows.filter(({ run }) => run), hasAsked: !!rows[0]?.hasAsked, hasWished: !!rows[0]?.hasWished, hasDeleted: !!rows[0]?.hasDeleted, hasBuilt: !!rows[0]?.hasBuilt }
  },
  async runsOf(q, accountId, main, turns) {
    const { rows } = await q.query<{ runs: RunId[]; others: RunId[] }>(
      `select array(select run_id from subagents_starts where account_id = $1 and main_session = $3 and main_run = any($2)) as runs,
       array(select run_id from subagents_asks where account_id = $1 and main_session = $3 and main_run = any($2)) as others`, [accountId, turns, main])
    return rows[0]!
  },
  async kinOf(q, accountId, session) {
    const { rows } = await q.query<{ is_main: boolean; is_subagent: boolean }>('select exists (select 1 from subagents_starts where account_id = $1 and main_session = $2) or exists (select 1 from subagents_asks where account_id = $1 and main_session = $2) or exists (select 1 from subagents_wishes where account_id = $1 and main_session = $2) or exists (select 1 from subagents_deleted where account_id = $1 and main_session = $2) or exists (select 1 from subagents_builds where account_id = $1 and main_session = $2) as is_main, exists (select 1 from subagents_starts where account_id = $1 and session_id = $2) as is_subagent', [accountId, session])
    return rows[0]?.is_main ? 'main' : rows[0]?.is_subagent ? 'subagent' : null
  },
  async isSubagent(q, accountId, session) {
    if (session.startsWith(SESSION)) return true
    const { rows } = await q.query('select 1 from subagents_starts where account_id = $1 and session_id = $2 limit 1', [accountId, session])
    return rows.length > 0
  },
  asks: (q, accountId, mainSession, key) => rowsOf(q, accountId, mainSession, 'ask', key),
  async ask(q, accountId, which) {
    const { rows } = await q.query<Stored>(`select ${ASK_FIELDS} from subagents_asks where account_id = $1 and kind = 'ask' and ${'run' in which ? 'run_id = $2' : 'main_session = $2 and request_key = $3'}`, [accountId, ...('run' in which ? [which.run] : [which.main, which.key])])
    return rows[0] ? withCarried(rows[0]) : null
  },
  works: (q, accountId, mainSession) => rowsOf(q, accountId, mainSession, 'work'),
  async begun(q, accountId, sessions, runs) {
    const from = ['subagents_starts', 'subagents_asks', 'subagents_wishes', 'subagents_deleted'].map(table => `select main_run as run from ${table} where account_id = $1 and main_session = any($2) and main_run = any($3)`)
    const { rows } = await q.query<{ run: RunId }>(from.join(' union '), [accountId, sessions, runs])
    return new Set(rows.map(({ run }) => run))
  },
  async goesOnIn(q, accountId, sessions) {
    const { rows } = await q.query<GoesOnRow>('select g.run_id as run, g.from_runs as "from" from subagents_goes_on g where g.account_id = $1 and g.session_id = any($2) order by g.n', [accountId, sessions])
    return rows
  },
  async goesOn(tx, accountId, session, { run, from }) {
    if (from.length) await tx.query(`insert into subagents_goes_on (account_id, session_id, run_id, from_runs) values ($1, $2, $3, $4)
      on conflict (account_id, session_id, run_id) do update set from_runs = array(select distinct unnest(subagents_goes_on.from_runs || excluded.from_runs))`, [accountId, session, run, from])
  },
  async workEnded(tx, accountId, mainSession, ends) {
    if (ends.length) await tx.query("update subagents_asks a set ended_run = e.run from jsonb_to_recordset($3) e (line text, run text) where a.account_id = $1 and a.main_session = $2 and a.run_id = e.line and a.kind = 'work'", [accountId, mainSession, JSON.stringify(ends)])
  },
  async giversOf(q, accountId, asked) {
    const { rows } = await q.query<{ main: string }>("select distinct main_session as main from subagents_asks where account_id = $1 and asked_session = $2 and kind = 'work' and ended_run is null order by main", [accountId, asked])
    return rows.map(({ main }) => main)
  },
  async addAsk(tx, accountId, { mainSession, key, startedBy, mainRun, requestRun, asked, talk, run, at, kind = 'ask', review = null, files = [], carried = [] }) {
    await tx.query(
      `insert into subagents_asks (account_id, main_session, request_key, started_by, main_run, request_run, asked_session, talk, run_id, created_at, kind, review, files) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [accountId, mainSession, key, startedBy, mainRun, requestRun, asked, talk, run, at, kind, review, JSON.stringify([...files, ...marked(carried)])],
    )
  },
  async dropAsk(tx, accountId, run) {
    await tx.query("delete from subagents_asks where account_id = $1 and run_id = $2 and kind = 'ask'", [accountId, run])
  },
  async askedAgain(tx, accountId, before, run, { files, carried } = { files: [], carried: [] }) {
    await tx.query(`update subagents_asks set run_id = coalesce($3, run_id), tries = case when $3::text is null then $4 else tries + 1 end,
       files = case when $3::text is null then files else $5::jsonb end where account_id = $1 and run_id = $2`, [accountId, before, run, MOST_TRIES, JSON.stringify([...files, ...marked(carried)])])
  },
  async talksOf(q, accountId, mainSession) {
    const { rows } = await q.query<{ talk: string }>('select distinct talk from subagents_asks where account_id = $1 and main_session = $2 and kind = \'ask\' order by talk', [accountId, mainSession])
    return rows.map(({ talk }) => talk)
  },
  async askersOf(q, accountId, asked) {
    const { rows } = await q.query<{ main: string; run: RunId }>('select main_session as main, run_id as run from subagents_asks where account_id = $1 and asked_session = $2 order by main_session, n', [accountId, asked])
    return rows
  },
  async mainOf(q, accountId, session) {
    const { rows } = await q.query<{ main: string }>('select main_session as main from subagents_starts where account_id = $1 and session_id = $2 limit 1', [accountId, session])
    return rows[0]?.main ?? null
  },
  async forget(tx, accountId, mainSession, session) {
    await tx.query(
      `delete from subagents_told where account_id = $1 and main_session = $2 and ($3::text is null or sub_run in (select run_id from subagents_starts where account_id = $1 and main_session = $2 and session_id = $3))`,
      [accountId, mainSession, session ?? null],
    )
    if (!session) {
      await tx.query('delete from subagents_deleted where account_id = $1 and main_session = $2', [accountId, mainSession])
      await tx.query('delete from subagents_goes_on where account_id = $1 and session_id = $2', [accountId, mainSession])
      await tx.query("update subagents_runs set calls = '{}' where account_id = $1 and session_id = $2", [accountId, mainSession])
    }
    await keepCounts(tx, accountId, mainSession, session)
  },
  async stopped(tx, accountId, runs, by) {
    await tx.query('update subagents_asks set stopped_by = $3 where account_id = $1 and run_id = any($2)', [accountId, runs, by])
    await tx.query(`update subagents_starts set stopped_by = case when main_stop_run is null then $3 else stopped_by end,
      stop_actor = case when main_stop_run is not null then $3 end
      where account_id = $1 and run_id = any($2)`, [accountId, runs, by])
  },
  async add(tx, accountId, { session, run, title, mainRun, startedBy, mainSession, key, requestRun, isNext, asked, each, at }) {
    const { rows } = await tx.query<{ number: number }>(
      `with counted as (
         insert into subagents_counts (account_id, main_session, given) select $1, $2, 1 where not $10::boolean
         on conflict (account_id, main_session) do update set given = subagents_counts.given + 1 returning given
       )
       insert into subagents_starts (account_id, main_session, request_key, started_by, main_run, request_run, session_id, run_id, title, is_next, asked, created_at, tell_each, number)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, coalesce((select given from counted), (select number from subagents_starts where account_id = $1 and main_session = $2 and session_id = $7 limit 1)))
       returning number`,
      [accountId, mainSession, key, startedBy, mainRun, requestRun, session, run, title, isNext, asked, at, each],
    )
    return rows[0]!.number
  },
})
