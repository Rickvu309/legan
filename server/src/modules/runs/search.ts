import { cut, type AccountId, type Platform, type RunId, type Tx } from '../../platform/index.ts'
import { folded } from '../../platform/whole.ts'
import type { Policy, Reader, WorkspaceHandle } from '../workspace/index.ts'
import { QUESTION_PREFIX } from './prompt.ts'

export type Found = { sessionId: string; title: string; runId: RunId | null; kind: 'title' | 'message' | 'answer'; at: string }

export type Search = {
  openFor(accounts: 'all' | ReadonlySet<string>): void
  find(reader: Reader, text: string, most?: number): Promise<Found[]>
  put(tx: Tx, run: { id: RunId; account_id: AccountId; session_id: string }): Promise<void>
  changed: NonNullable<Policy['written']>
  removed: NonNullable<Policy['removed']>
  fill(): Promise<number>
}

type Hit = { session_id: string; run_id: string; kind: Found['kind']; at: Date }

const CHATS = 'agentSessions'
const WORD = /[\p{L}\p{N}\p{M}]{1,64}/gu
const MOST_CHARS = 200_000
const MOST_WORDS = 12
const FOUND = 10
const CHATS_AT_ONCE = 20
const RUNS_AT_ONCE = 100

const IN_A_CHAT = `r.turn is null and r.work->>'quiet' is null and coalesce(r.work->>'action', '') not in ('checks', 'test', 'compare')`
const IS_OVER = `(r.state in ('done', 'failed', 'stopped', 'waiting_input') or coalesce(r.late ? 'end', false))`

const wordsOf = (text: string): string[] => [...new Set(folded(cut(text, MOST_CHARS)).match(WORD))]
const ownerWord = ({ workspace, person }: Reader): string => `=${workspace}=${person}`
const stored = (owner: Reader, text: string): string => [ownerWord(owner), ...wordsOf(text)].join(' ')
const askedFor = (owner: Reader, words: readonly string[]): string => [ownerWord(owner), ...words].map(word => `'${word}'`).join(' & ')
const titleIn = (data: Readonly<Record<string, unknown>> | null | undefined): string => (typeof data?.['title'] === 'string' ? data['title'].trim() : '')

export function createSearch({ db, log }: Pick<Platform, 'db' | 'log'>, records: Pick<WorkspaceHandle, 'list' | 'mutate'>): Search {
  let accounts: 'all' | ReadonlySet<string> = new Set()
  let filling = false
  const isOpen = (workspace: string) => accounts === 'all' || accounts.has(workspace)

  async function ownerOf(tx: Tx, workspace: AccountId, session: string): Promise<Reader | null> {
    const { rows: [known] } = await tx.query<{ person_id: AccountId }>(`select person_id from runs_search where account_id = $1 and session_id = $2 and run_id = '' and kind = 'title'`, [workspace, session])
    if (known) return { workspace, person: known.person_id }
    const [chat] = await records.list(workspace, CHATS, { tx, ids: [session], fields: ['title'] })
    const { rows: [first] } = await tx.query<{ person: AccountId; created_at: Date }>(`select coalesce(started_by, account_id) as person, created_at from runs_runs r where account_id = $1 and session_id = $2 and ${IN_A_CHAT} order by n limit 1`, [workspace, session])
    if (!chat || !first) return null
    const owner = { workspace, person: first.person }
    await tx.query(
      `insert into runs_search (account_id, person_id, session_id, run_id, kind, at, words) values ($1, $2, $3, '', 'title', $4, array_to_tsvector(string_to_array($5, ' ')))`,
      [workspace, owner.person, session, first.created_at, stored(owner, titleIn(chat.data))],
    )
    return owner
  }

  async function write(tx: Tx, workspace: AccountId, session: string, runs: readonly RunId[]): Promise<boolean> {
    const owner = await ownerOf(tx, workspace, session)
    if (!owner) return false
    const { rows } = await tx.query<{ id: RunId; message: string; answer: string; asked_at: Date; answered_at: Date; over: boolean }>(
      `select r.id, case when r.repeats is null then r.message else '' end as message, r.created_at as asked_at, coalesce(r.ended_at, r.created_at) as answered_at, ${IS_OVER} as over,
         concat_ws(' ', (select e.data->>'text' from runs_events e where r.question is not null and e.run_id = r.id and e.type = 'text' and strpos(e.data->>'text', $4) > 0 order by e.seq desc limit 1), r.question, r.result_text, r.late->'end'->>'text') as answer
       from runs_runs r where r.account_id = $1 and r.session_id = $2 and r.id = any($3) and ${IN_A_CHAT}`,
      [workspace, session, runs, QUESTION_PREFIX],
    )
    const texts = rows.flatMap(({ id, message, answer, asked_at, answered_at }) => [
      { id, kind: 'message', at: asked_at, words: stored(owner, message) },
      ...(answer ? [{ id, kind: 'answer', at: answered_at, words: stored(owner, answer) }] : []),
    ])
    await tx.query(
      `with put as (
         insert into runs_search (account_id, person_id, session_id, run_id, kind, at, words)
         select $1, $2, $3, one.id, one.kind, one.at, array_to_tsvector(string_to_array(one.words, ' ')) from unnest($4::text[], $5::text[], $6::timestamptz[], $7::text[]) as one(id, kind, at, words)
         on conflict (account_id, session_id, run_id, kind) do update set at = excluded.at, words = excluded.words where runs_search.words <> excluded.words
       ) update runs_runs set searched = true where id = any($8) and not searched`,
      [workspace, owner.person, session, texts.map(one => one.id), texts.map(one => one.kind), texts.map(one => one.at), texts.map(one => one.words), rows.flatMap(row => (row.over ? [row.id] : []))],
    )
    return true
  }

  const fillChat = (workspace: AccountId, session: string): Promise<number> => db.tx(async tx => {
    const { rows } = await tx.query<{ id: RunId }>('select id from runs_runs where account_id = $1 and session_id = $2 and not searched and turn is null order by n desc limit $3 for update skip locked', [workspace, session, RUNS_AT_ONCE])
    if (!rows.length) return 0
    await records.mutate(workspace, 'server:runs', [], { tx })
    const ids = rows.map(row => row.id)
    const isChat = await write(tx, workspace, session, ids)
    await tx.query(`update runs_runs r set searched = true where id = any($1) and not searched and ($2 or not (${IN_A_CHAT}))`, [ids, !isChat])
    return ids.length
  })

  async function fillSome(): Promise<number> {
    const tried: string[] = []
    let filled = 0
    while (tried.length < CHATS_AT_ONCE) {
      const { rows: [next] } = await db.query<{ account_id: AccountId; session_id: string }>(
        `select account_id, session_id from runs_runs r where not searched and turn is null and ($1::text[] is null or account_id = any($1)) and session_id <> all($2)
           and (${IS_OVER} or not exists (select 1 from runs_search s where s.account_id = r.account_id and s.session_id = r.session_id and s.run_id = r.id))
         order by account_id desc, n desc limit 1`,
        [accounts === 'all' ? null : [...accounts], tried],
      )
      if (!next) break
      tried.push(next.session_id)
      filled += await fillChat(next.account_id, next.session_id).catch((error: unknown) => {
        log.warn('runs.search_not_filled', { accountId: next.account_id, sessionId: next.session_id, error })
        return 0
      })
    }
    return filled
  }

  return {
    openFor(listed) {
      accounts = listed
    },
    async put(tx, { id, account_id: workspace, session_id: session }) {
      if (isOpen(workspace)) await write(tx, workspace, session, [id])
    },
    async changed(tx, workspace, chats) {
      for (const { id, before, after } of chats) {
        if (!before) {
          await tx.query('update runs_runs set searched = false where id in (select id from runs_runs where account_id = $1 and session_id = $2 and searched for update skip locked)', [workspace, id])
        } else if (titleIn(before) !== titleIn(after)) {
          const { rows: [known] } = await tx.query<{ person_id: AccountId }>(`select person_id from runs_search where account_id = $1 and session_id = $2 and run_id = '' and kind = 'title'`, [workspace, id])
          if (known) await tx.query(`update runs_search set words = array_to_tsvector(string_to_array($3, ' ')) where account_id = $1 and session_id = $2 and run_id = '' and kind = 'title'`, [workspace, id, stored({ workspace, person: known.person_id }, titleIn(after))])
        }
      }
    },
    async removed(tx, workspace, chats) {
      await tx.query('delete from runs_search where account_id = $1 and session_id = any($2)', [workspace, chats])
    },
    async fill() {
      if (filling || (accounts !== 'all' && !accounts.size)) return 0
      filling = true
      return fillSome().finally(() => {
        filling = false
      })
    },
    async find(reader, text, most = FOUND) {
      const { workspace, person } = reader
      const words = wordsOf(text).slice(0, MOST_WORDS)
      if (!isOpen(workspace) || !words.length) return []
      const { rows: hits } = await db.query<Hit>(
        `select session_id, run_id, kind, at from (
           select distinct on (session_id) session_id, run_id, kind, at from runs_search where words @@ $3::tsquery and account_id = $1 and person_id = $2 order by session_id, kind = 'title' desc, at desc
         ) best order by kind = 'title' desc, at desc limit $4`,
        [workspace, person, askedFor(reader, words), most],
      )
      const live = new Map((await records.list(workspace, CHATS, { ids: hits.map(hit => hit.session_id), fields: ['title'] })).map(chat => [chat.id, titleIn(chat.data)]))
      return hits.flatMap(hit => {
        const title = live.get(hit.session_id)
        return title === undefined ? [] : [{ sessionId: hit.session_id, title, runId: hit.kind === 'title' ? null : (hit.run_id as RunId), kind: hit.kind, at: hit.at.toISOString() }]
      })
    },
  }
}
