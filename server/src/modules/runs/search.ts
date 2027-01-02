import type { AccountId, Platform, RunId, Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Policy, Reader, WorkspaceHandle } from '../workspace/index.ts'
import { CLEAN, type Writer } from './carried.ts'
import { laterIn } from './laterMessages.ts'
import { QUESTION_PREFIX } from './prompt.ts'
import { aboveQuestion, withoutMarker } from './question.ts'
import { agentsOwn } from './store.ts'
import { wordsOf } from './words.ts'

export type Found = { sessionId: string; runId: RunId | null; kind: 'title' | 'message' | 'answer' }

export type Search = {
  openFor(accounts: 'all' | ReadonlySet<string>): void
  look(reader: Reader, text: string, among: readonly string[] | null, most: number, options?: { inTitles?: boolean; exclude?: readonly string[] }): Promise<Found[]>
  put(tx: Tx, run: { id: RunId; account_id: AccountId; session_id: string }): Promise<void>
  changed: NonNullable<Policy['written']>
  removed: NonNullable<Policy['removed']>
  fill(): Promise<number>
}

export type Said = { writer: Writer | null; message: string | null; result: string | null; late: string | null; note: string | null; question: string | null; above: string | null }

type Hit = { session_id: string; run_id: string; kind: Found['kind']; at: Date }

export const CHATS = 'agentSessions'
const MOST_WORDS = 12
const CHATS_AT_ONCE = 20
const RUNS_AT_ONCE = 100
const BYTES_AT_ONCE = 250_000
const LOOKED_AT = 500
const FIRST_PAUSE_MS = 60_000
const LONGEST_PAUSE_MS = 6 * 60 * FIRST_PAUSE_MS
const SAMPLE = 50
const NEWEST = 300
const COMMON = SAMPLE / 10
const ENOUGH = SAMPLE / 20
const READ = 6000
const COUNT_STEP = 500
const LONG = 150
const TITLE_WORD = '=title'
const CHAT_NAME = 'chat-'
const NAME_LETTERS = 8

export const IN_A_CHAT = `r.turn is null and coalesce(r.work->>'action', 'build') = 'build'`
const IS_ANSWER = `exists (select 1 from runs_runs asked where asked.account_id = r.account_id and asked.session_id = r.session_id and asked.n < r.n and asked.work->>'order' = r.work->>'order' and asked.work->>'attempt' = r.work->>'attempt')`
const IS_OVER = `(r.state in ('done', 'failed', 'stopped', 'waiting_input') or coalesce(r.late ? 'end', false))`

const ALL_WORDS = `with hits as materialized (
  select account_id, person_id, session_id, run_id, kind, at from runs_search where words @@ $3::tsquery
), chats as materialized (
  select session_id, bool_or(kind = 'title') as titled, max(at) as newest from hits where account_id = $1 and person_id = $2 and session_id <> all($5::text[]) group by session_id order by titled desc, newest desc, session_id limit $4
), best as (
  select distinct on (session_id) session_id, run_id, kind, at, titled, newest from chats join hits using (session_id) where account_id = $1 and person_id = $2 order by session_id, kind = 'title' desc, at desc, run_id
)
select session_id, run_id, kind, at from best order by titled desc, newest desc, session_id`

const NEWEST_WITH = `with newest as materialized (
  select session_id, run_id, kind, at, words from runs_search where account_id = $1 and person_id = $2 and session_id <> all($5::text[]) order by at desc limit ${NEWEST}
), best as (
  select distinct on (session_id) session_id, run_id, kind, at from newest where words @@ $3::tsquery and kind <> 'title' order by session_id, at desc, run_id
)
select session_id, run_id, kind, at from best order by at desc, session_id limit $4`

const HOW_COMMON = `with recursive ends as materialized (
  select min(at) as oldest, max(at) as newest from runs_search where account_id = $1 and person_id = $2 and session_id <> all($4::text[])
), sample as materialized (
  select distinct on (s.ctid) s.words from ends cross join generate_series(0, ${SAMPLE / 10 - 1}) as part cross join lateral (
    select ctid, words from runs_search where account_id = $1 and person_id = $2 and session_id <> all($4::text[]) and at <= newest - (newest - oldest) * part / ${SAMPLE / 10} order by at desc limit 10
  ) s
), counted as (
  select 0 as step, ${COUNT_STEP}::bigint as last, 0::bigint as texts, 'infinity'::timestamptz as before
  union all
  select step + 1, newest.texts, newest.texts, newest.oldest from counted cross join lateral (
    select count(*) as texts, min(at) as oldest from (select at from runs_search where account_id = $1 and person_id = $2 and session_id <> all($4::text[]) and at < before order by at desc limit ${COUNT_STEP}) next
  ) newest where last = ${COUNT_STEP} and step < ${(READ * 2) / COUNT_STEP}
)
select lexeme as word, count(*)::int as texts, (select count(*)::int from sample) as size, (select sum(texts)::int from counted) as own from sample cross join lateral unnest(words) where lexeme = any($3) group by lexeme`

const SOME_WORDS = `with hits as materialized (
  select 1 << (asked.place - 1)::int as bit, s.account_id, s.person_id, s.session_id, s.run_id, s.kind, s.at, s.size
  from unnest($3::text[]) with ordinality as asked(word, place) join runs_search s on s.words @@ asked.word::tsquery
), own as materialized (
  select session_id, bit_or(bit) as bits, coalesce(bit_or(bit) filter (where kind = 'title'), 0) as titled, max(at) as newest, 1 + max(size)::float / ${LONG} as length
  from hits where account_id = $1 and person_id = $2 and session_id <> all($5) group by session_id
), worth as materialized (
  select 1 << place as bit, power(ln(1 + count(*)::float / greatest(1, count(*) filter (where bits & (1 << place) <> 0))), 2) as points
  from own cross join generate_series(0, cardinality($3::text[]) - 1) as place group by place
), scores as materialized (
  select bits, titled, sum(points * case when titled & bit <> 0 then 2 else 1 end) as total
  from (select distinct bits, titled from own) kinds join worth on bits & bit <> 0 group by bits, titled
), chats as materialized (
  select session_id, total / length as total, newest from own join scores using (bits, titled) order by total desc, newest desc, session_id limit $4
), theirs as materialized (
  select * from hits where session_id = any(array(select session_id from chats)) and account_id = $1 and person_id = $2
), texts as (
  select session_id, run_id, kind, at, total, newest, sum(points) as points from chats join theirs using (session_id) join worth using (bit) group by session_id, run_id, kind, at, total, newest
), best as (
  select distinct on (session_id) * from texts order by session_id, points desc, at desc, run_id
)
select session_id, run_id, kind, at from best order by total desc, newest desc, session_id`

const NEWEST_CHATS = `select session_id, '' as run_id, 'title' as kind, max(at) as at from (
  select session_id, at from runs_search where account_id = $1 and person_id = $2 and session_id <> all($4::text[]) order by at desc limit ${NEWEST}
) newest group by session_id order by at desc, session_id limit $3`

const AMONG = `with hits as (
  select distinct on (session_id) session_id, run_id, kind, at, hits from (
    select session_id, run_id, kind, at, (select count(*) from unnest($4::text[]) as word where words @@ word::tsquery) as hits from runs_search where account_id = $1 and person_id = $2 and session_id = any($3)
  ) texts where hits > 0 or cardinality($4::text[]) = 0 order by session_id, hits desc, kind = 'title' desc, at desc, run_id
)
select session_id, run_id, kind, at from hits order by hits desc, at desc, session_id limit $5`

export const OWN_CHATS = `select session_id, clean_title from runs_search where account_id = $1 and person_id = $2 and session_id = any($3) and run_id = '' and kind = 'title'`

export const askedInChat = `select run_id from (
  select run_id, at, (select count(*) from unnest($3::text[]) as word where words @@ word::tsquery) as hits from runs_search where account_id = $1 and session_id = $2 and kind <> 'title'
) texts where hits > 0 order by hits desc, at desc, run_id`

const SAID = `jsonb_path_query_first(r.quote, '$[*].wrote') as writer, case when r.repeats is null and (r.work is null or ${IS_ANSWER}) then r.message end as message, r.result_text as result, r.late->'end'->>'text' as late, r.note, r.question,
  (select e.data->>'text' from runs_events e where r.question is not null and e.run_id = r.id and e.type = 'text' and strpos(e.data->>'text', '${QUESTION_PREFIX}') > 0 order by e.seq desc limit 1) as above`

export const SAID_IN = `select r.id, ${SAID} from runs_runs r where r.account_id = $1 and r.id = any($2)`

const NEXT = `select id from runs_runs where not searched and id = any(array(
  select id from (
    select id, bytes, sum(bytes) over (order by n desc) as so_far from (
      select id, n, octet_length(message) + coalesce(octet_length(result_text), 0) + coalesce(pg_column_size(late), 0) + coalesce((select sum(octet_length(message)) from runs_waiting where run_id = runs_runs.id and state = 'read'), 0) as bytes
      from runs_runs where account_id = $1 and session_id = $2 and not searched and turn is null order by n desc limit ${RUNS_AT_ONCE}
    ) newest
  ) counted where so_far <= ${BYTES_AT_ONCE} or so_far = bytes
)) order by n desc for update skip locked`

const IS_CLEAN = (workspace: string, session: string) => `(select coalesce(bool_and(${CLEAN} is true), false) from runs_runs r where r.account_id = ${workspace} and r.session_id = ${session})`

const OWNER = `select person_id from runs_search where account_id = $1 and session_id = $2 and run_id = '' and kind = 'title'`

export const ownerWord = ({ workspace, person }: Reader): string => `=${workspace}=${person}`
const stored = (owner: Reader, text: string): string => [ownerWord(owner), ...wordsOf(text)].join(' ')
export const chatName = (session: string): string => CHAT_NAME + session.toLowerCase().replace(/[^a-z0-9]/g, '').slice(-NAME_LETTERS)
export const nameWord = (name: string): string => `=${name}`
const storedTitle = (owner: Reader, session: string, title: string): string => `${TITLE_WORD} ${nameWord(chatName(session))} ${stored(owner, title)}`
const askedFor = (owner: Reader, words: readonly string[]): string => [ownerWord(owner), ...words].map(word => `'${word}'`).join(' & ')
export const titleIn = (data: Readonly<Record<string, unknown>> | null | undefined): string => (typeof data?.['title'] === 'string' ? data['title'].trim() : '')

export function answerOf({ result, late, note, question, above }: Said): string {
  const [said, saidLate] = [result, late].map(text => text && withoutMarker(agentsOwn(text, note) ?? text))
  return [above && question && aboveQuestion(above, question), question, said, saidLate].filter(Boolean).join('\n\n')
}

const remove = (tx: Tx, workspace: AccountId, chats: readonly string[]) => tx.query('delete from runs_search where account_id = $1 and session_id = any($2)', [workspace, chats])

export function createSearch({ db, log, clock }: Pick<Platform, 'db' | 'log' | 'clock'>, records: Pick<WorkspaceHandle, 'list' | 'mutate'>, identities?: Pick<IdentityHandle, 'account'>): Search {
  let accounts: 'all' | ReadonlySet<string> = new Set()
  let filling = false
  let isLookedThrough = false
  let isMeasured = false
  const paused = new Map<string, { ms: number; until: number }>()
  const isOpen = (workspace: string) => accounts === 'all' || accounts.has(workspace)

  async function enter(tx: Tx, workspace: AccountId, session: string): Promise<Reader | null> {
    const [chat] = await records.list(workspace, CHATS, { tx, ids: [session], fields: ['title'] })
    const { rows: [first] } = await tx.query<{ person: AccountId; created_at: Date }>(`select coalesce(started_by, account_id) as person, created_at from runs_runs r where account_id = $1 and session_id = $2 and ${IN_A_CHAT} order by n limit 1`, [workspace, session])
    if (!chat || !first) return null
    if (identities && first.person !== workspace && (await identities.account(workspace)) && !(await identities.account(first.person))) return null
    const owner = { workspace, person: first.person }
    await tx.query(
      `insert into runs_search (account_id, person_id, session_id, run_id, kind, at, size, words, clean_title) values ($1, $2, $3, '', 'title', $4, 0, array_to_tsvector(string_to_array($5, ' ')), ${IS_CLEAN('$1', '$3')})`,
      [workspace, owner.person, session, first.created_at, storedTitle(owner, session, titleIn(chat.data))],
    )
    return owner
  }

  async function write(tx: Tx, workspace: AccountId, session: string, runs: readonly RunId[]): Promise<boolean> {
    const { rows } = await tx.query<Said & { id: RunId; person: AccountId | null; asked_at: Date; answered_at: Date; over: boolean }>(
      `select r.id, (${OWNER}) as person, r.created_at as asked_at, coalesce(r.ended_at, r.created_at) as answered_at, ${IS_OVER} as over, ${SAID}
       from runs_runs r where r.account_id = $1 and r.session_id = $2 and r.id = any($3) and ${IN_A_CHAT}`,
      [workspace, session, runs],
    )
    const person = rows[0]?.person
    const owner = person ? { workspace, person } : rows.length ? await enter(tx, workspace, session) : null
    if (!owner) return false
    const later = Map.groupBy(await laterIn(tx, workspace, { runs: rows.map(row => row.id) }), one => one.run)
    const texts = rows.flatMap(row => {
      const answer = answerOf(row)
      const asked = row.writer?.by === 'legan' ? '' : row.message ?? ''
      return [
        { id: row.id, kind: 'message', at: row.asked_at, words: stored(owner, [asked, ...(later.get(row.id) ?? []).map(one => one.message)].join('\n')) },
        ...(answer ? [{ id: row.id, kind: 'answer', at: row.answered_at, words: stored(owner, answer) }] : []),
      ]
    })
    await tx.query(
      `with put as (
         insert into runs_search (account_id, person_id, session_id, run_id, kind, at, size, words)
         select $1, $2, $3, one.id, one.kind, one.at, cardinality(string_to_array(one.words, ' ')), array_to_tsvector(string_to_array(one.words, ' ')) from unnest($4::text[], $5::text[], $6::timestamptz[], $7::text[]) as one(id, kind, at, words)
         on conflict (account_id, session_id, run_id, kind) do update set at = excluded.at, size = excluded.size, words = excluded.words where runs_search.words <> excluded.words
       ) update runs_runs set searched = true where id = any($8) and not searched`,
      [workspace, owner.person, session, texts.map(one => one.id), texts.map(one => one.kind), texts.map(one => one.at), texts.map(one => one.words), rows.flatMap(row => (row.over ? [row.id] : []))],
    )
    return true
  }

  const holdChats = (tx: Tx, workspace: AccountId) => records.mutate(workspace, 'server:runs', [], { tx })

  async function lookThrough(): Promise<void> {
    const { rows } = await db.query<{ account_id: AccountId; chats: string[] }>(
      `select account_id, array_agg(session_id) as chats from (
         select account_id, session_id, row_number() over (partition by account_id order by session_id) / ${LOOKED_AT} as part from runs_search where run_id = '' and kind = 'title'
       ) known group by account_id, part`,
    )
    for (const { account_id: workspace, chats } of rows) {
      await db.tx(async tx => {
        await holdChats(tx, workspace)
        const titles = new Map((await records.list(workspace, CHATS, { tx, ids: chats, fields: ['title'] })).map(chat => [chat.id, titleIn(chat.data)]))
        const gone = chats.filter(id => !titles.has(id))
        if (gone.length) await remove(tx, workspace, gone)
        const { rows: left } = await tx.query<{ session_id: string; person_id: AccountId }>(`select session_id, person_id from runs_search where account_id = $1 and session_id = any($2) and run_id = '' and kind = 'title'`, [workspace, [...titles.keys()]])
        await tx.query(
          `update runs_search s set words = now.words, clean_title = ${IS_CLEAN('s.account_id', 's.session_id')} from (select id, array_to_tsvector(string_to_array(words, ' ')) as words from unnest($2::text[], $3::text[]) as one(id, words)) now
           where s.account_id = $1 and s.session_id = now.id and s.run_id = '' and s.kind = 'title' and s.words <> now.words`,
          [workspace, left.map(row => row.session_id), left.map(row => storedTitle({ workspace, person: row.person_id }, row.session_id, titles.get(row.session_id)!))],
        )
      })
    }
    isLookedThrough = true
  }

  async function measure(): Promise<void> {
    isMeasured = true
    await db.query('analyze runs_search').catch((error: unknown) => log.warn('runs.search_not_measured', { error }))
  }

  const fillChat = (workspace: AccountId, session: string): Promise<number> => db.tx(async tx => {
    const { rows } = await tx.query<{ id: RunId }>(NEXT, [workspace, session])
    if (!rows.length) return 0
    await holdChats(tx, workspace)
    const ids = rows.map(row => row.id)
    const isChat = await write(tx, workspace, session, ids)
    await tx.query(`update runs_runs r set searched = true where id = any($1) and not searched and ($2 or not (${IN_A_CHAT}))`, [ids, !isChat])
    return ids.length
  })

  async function fillSome(): Promise<number> {
    if (!isLookedThrough) await lookThrough().catch((error: unknown) => log.warn('runs.search_not_looked_through', { error }))
    const now = clock.now().getTime()
    const tried = [...paused].flatMap(([key, { until }]) => (until > now ? [key] : []))
    let filled = 0
    for (let chats = 0; chats < CHATS_AT_ONCE; chats++) {
      const { rows: [next] } = await db.query<{ account_id: AccountId; session_id: string }>(
        `select account_id, session_id from runs_runs r where not searched and turn is null and ($1::text[] is null or account_id = any($1)) and account_id || ' ' || session_id <> all($2)
           and (${IS_OVER} or not exists (select 1 from runs_search s where s.account_id = r.account_id and s.session_id = r.session_id and s.run_id = r.id))
         order by account_id desc, n desc limit 1`,
        [accounts === 'all' ? null : [...accounts], tried],
      )
      if (!next) {
        if (!isMeasured) await measure()
        break
      }
      const key = `${next.account_id} ${next.session_id}`
      tried.push(key)
      try {
        filled += await fillChat(next.account_id, next.session_id)
        paused.delete(key)
      } catch (error) {
        const ms = Math.min(LONGEST_PAUSE_MS, (paused.get(key)?.ms ?? FIRST_PAUSE_MS / 2) * 2)
        paused.set(key, { ms, until: now + ms })
        log.warn('runs.search_not_filled', { accountId: next.account_id, sessionId: next.session_id, error })
      }
    }
    await db.query(`select gin_clean_pending_list('runs_search_words')`)
    return filled
  }

  async function withAll(reader: Reader, words: readonly string[], most: number, areCommon: boolean, exclude: readonly string[]): Promise<Hit[]> {
    const ask = async (sql: string, ...more: string[]) => (await db.query<Hit>(sql, [reader.workspace, reader.person, askedFor(reader, [...words, ...more]), most, exclude])).rows
    if (!areCommon) return ask(ALL_WORDS)
    const titled = await ask(ALL_WORDS, TITLE_WORD)
    const named = new Set(titled.map(hit => hit.session_id))
    const hits = [...titled, ...(await ask(NEWEST_WITH)).filter(hit => !named.has(hit.session_id))]
    return hits.length < most ? ask(ALL_WORDS) : hits.slice(0, most)
  }

  async function search(reader: Reader, words: readonly string[], most: number, exclude: readonly string[]): Promise<Hit[]> {
    const { workspace, person } = reader
    const { rows: sample } = await db.query<{ word: string; texts: number; size: number; own: number }>(HOW_COMMON, [workspace, person, words, exclude])
    const texts = new Map(sample.map(row => [row.word, row.own < SAMPLE ? 0 : (row.texts * SAMPLE) / row.size]))
    const own = sample[0]?.own ?? 0
    const enough = own < READ * 2 ? Math.max(ENOUGH, (READ * SAMPLE) / own) : ENOUGH
    let read = 0
    const telling = words.map(word => ({ word, texts: texts.get(word) ?? 0 })).toSorted((a, b) => a.texts - b.texts).filter((one, place) => (read += one.texts) <= (place ? enough : Math.max(enough, COMMON))).map(one => one.word)
    const exact = await withAll(reader, words, most, !telling.length, exclude)
    if (exact.length >= most || words.length < 2 || !telling.length) return exact
    const { rows } = await db.query<Hit>(SOME_WORDS, [workspace, person, telling.map(word => askedFor(reader, [word])), most - exact.length, [...exclude, ...exact.map(hit => hit.session_id)]])
    return [...exact, ...rows]
  }

  async function hitsFor(reader: Reader, text: string, among: readonly string[] | null, most: number, inTitles: boolean, exclude: readonly string[]): Promise<Hit[]> {
    const { workspace, person } = reader
    const words = wordsOf(text).slice(0, MOST_WORDS)
    if (!isOpen(workspace) || (text.trim() && !words.length)) return []
    if (among) {
      const closed = new Set(exclude)
      const open = among.filter(id => !closed.has(id))
      return open.length ? (await db.query<Hit>(AMONG, [workspace, person, open, words.map(word => `'${word}'`), most])).rows : []
    }
    if (inTitles && words.length) return (await db.query<Hit>(ALL_WORDS, [workspace, person, askedFor(reader, [...words, TITLE_WORD]), most, exclude])).rows
    return words.length ? search(reader, words, most, exclude) : (await db.query<Hit>(NEWEST_CHATS, [workspace, person, most, exclude])).rows
  }

  return {
    openFor(listed) {
      accounts = accounts === 'all' || listed === 'all' ? 'all' : new Set([...accounts, ...listed])
    },
    async put(tx, { id, account_id: workspace, session_id: session }) {
      if (isOpen(workspace)) await write(tx, workspace, session, [id])
    },
    async changed(tx, { workspace }, chats) {
      for (const { id, before, after } of chats) {
        if (!before) {
          await tx.query('update runs_runs set searched = false where id in (select id from runs_runs where account_id = $1 and session_id = $2 and searched for update skip locked)', [workspace, id])
        } else if (titleIn(before) !== titleIn(after)) {
          const { rows: [known] } = await tx.query<{ person_id: AccountId }>(OWNER, [workspace, id])
          if (known) await tx.query(`update runs_search set words = array_to_tsvector(string_to_array($3, ' ')), clean_title = ${IS_CLEAN('$1', '$2')} where account_id = $1 and session_id = $2 and run_id = '' and kind = 'title'`, [workspace, id, storedTitle({ workspace, person: known.person_id }, id, titleIn(after))])
        }
      }
    },
    async removed(tx, workspace, chats) {
      await remove(tx, workspace, chats)
    },
    async fill() {
      if (filling || (accounts !== 'all' && !accounts.size)) return 0
      filling = true
      return fillSome().finally(() => {
        filling = false
      })
    },
    async look(reader, text, among, most, { inTitles = false, exclude = [] } = {}) {
      return (await hitsFor(reader, text, among, most, inTitles, exclude)).map(hit => ({ sessionId: hit.session_id, runId: hit.kind === 'title' ? null : (hit.run_id as RunId), kind: hit.kind }))
    },
  }
}
