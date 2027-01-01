import type { BotEntry, BotPage } from '../../../../shared/index.ts'
import { newId, type AccountId, type Queryable, type Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Shown } from './documentIds.ts'
import { resting } from './resting.ts'

export const PAGE = 50

export const APP = 'app'

export type Origin = 'own' | 'outside' | 'legan'

export type EntryFile = { name: string; fileId?: string }

export type Words = { files: EntryFile[]; sent?: string; unread?: string; replies?: string[]; quotes?: string[]; items?: string[]; behind?: string[]; undo?: true }

export type MailCard = { subject: string | null; from?: { address: string; name: string | null }; to?: string | null; files: (string | EntryFile)[] }

export type Choice = { id: string; label: string; step?: unknown }

export type Asked = { answers: Choice[] | null; card?: { id: string; version: number }; replies?: string[]; quotes?: string[]; items?: string[]; behind?: string[] }

type Said =
  | { kind: 'message'; text: string | null; content: Words }
  | { kind: 'card'; subkind: 'mail'; content: MailCard }
  | { kind: 'notice'; subkind: string; text: string; reason: string; content?: { path: string; product: 'office' | 'factory'; retry?: string; about?: { issues: readonly string[]; documents: readonly string[] } } }
  | { kind: 'question'; text: string; reason: string; content: Asked; expiresAt: Date }

type Placed = { key: string; channel: string; itemId?: string | null; at: Date; heldBack?: string | null; apart?: boolean }

export type EntryWorkspace = AccountId | 'erased' | null

export type NewEntry = Placed & Said & ({ author: 'person'; origin: 'own' | 'outside' } | { author: 'legan'; origin: 'legan' | 'outside' }) & { workspace?: EntryWorkspace; ownOnly?: boolean; refs?: string[]; repliesTo?: string[]; belongsTo?: string | null; unsent?: boolean }

export type NewCard = Placed & { subkind: string; origin: 'legan' | 'outside'; content: Record<string, unknown> }

export type Entry = BotEntry

export type Page = BotPage

export type Answered = { taken: true } | { taken: false; why: 'answered' | 'expired' | 'not_allowed' | 'unknown'; answer: string | null }

export type EntryRow = {
  id: string
  seq: string
  kind: Entry['kind']
  subkind: string | null
  author: Entry['author']
  origin: Origin
  channel: string
  item_id: string | null
  text: string | null
  content: Record<string, unknown>
  reason: string | null
  held_back: string | null
  belongs_to: string | null
  version: number
  expires_at: Date | null
  answer: string | null
  answered_at: Date | null
  at: Date
  changed_at: Date
}

export const COLUMNS = 'id, seq, kind, subkind, author, origin, channel, item_id, text, content, reason, held_back, belongs_to, version, expires_at, answer, answered_at, at, changed_at'

const NEWEST = `select ${COLUMNS} from bot_entries where account_id = $1 order by at desc, seq desc limit ${PAGE + 1}`
const OLDER = `select ${COLUMNS} from bot_entries where account_id = $1 and (at, seq) < ($2, $3) order by at desc, seq desc limit ${PAGE + 1}`
const NEWER = `select ${COLUMNS} from bot_entries where account_id = $1 and (at, seq) > ($2, $3) order by at, seq limit $4`
const UP_TO = `select ${COLUMNS} from bot_entries where account_id = $1 and (at, seq) <= ($2, $3) order by at desc, seq desc limit $4`

export const UNKNOWN_PLACE = 'That place in the conversation is not known.'

const CURSOR = /^(\d{1,15})-(\d{1,18})$/

const shownIn = ({ behind: _behind, given: _given, usedWeb: _usedWeb, ...content }: Record<string, unknown>, kind: Entry['kind']): Record<string, unknown> => {
  if (kind === 'notice') delete content['to']
  return content
}

export const entryOf = (row: EntryRow): Entry => ({
  id: row.id,
  seq: Number(row.seq),
  kind: row.kind,
  subkind: row.subkind,
  author: row.author,
  origin: row.origin,
  channel: row.channel,
  itemId: row.item_id,
  text: row.text,
  content: shownIn(row.content, row.kind),
  reason: row.reason,
  heldBack: row.held_back,
  belongsTo: row.belongs_to,
  version: row.version,
  expiresAt: row.expires_at?.toISOString() ?? null,
  answer: row.answer,
  answeredAt: row.answered_at?.toISOString() ?? null,
  at: row.at.toISOString(),
  changedAt: row.changed_at.toISOString(),
})

export async function shownEntries(shown: Shown, accountId: AccountId, entries: readonly Entry[]): Promise<Entry[]> {
  const show = await shown(accountId, entries.flatMap(({ author, text }) => (author === 'legan' && text ? [text] : [])))
  const rest = resting()
  const seen: Entry[] = []
  for (const entry of entries) {
    if (entry.author !== 'legan' || !entry.text) {
      seen.push(entry)
      continue
    }
    await rest(entry.text)
    seen.push({ ...entry, text: show(entry.text) })
  }
  return seen
}

const conversationLock = (accountId: string): string => `select pg_advisory_xact_lock(hashtextextended('bot:' || ${accountId}, 0))`

export const ERASE_LOCK: string = conversationLock('(select id from erasing)')

export const lockConversation = (tx: Tx, accountId: AccountId): Promise<unknown> => tx.query(conversationLock('$1'), [accountId])

export type Place = { at: Date; seq: string }

export const cursorOf = ({ at, seq }: Place): string => `${at.getTime()}-${seq}`

export function placeOf(cursor: string): Place | null {
  const [, at, seq] = CURSOR.exec(cursor) ?? []
  return at && seq ? { at: new Date(Number(at)), seq } : null
}

export function pageQuery(accountId: AccountId, before: string | null): { sql: string; params: unknown[] } | null {
  if (before === null) return { sql: NEWEST, params: [accountId] }
  const from = placeOf(before)
  return from && { sql: OLDER, params: [accountId, from.at, from.seq] }
}

export async function readPage(db: Queryable, accountId: AccountId, before: string | null): Promise<Page | null> {
  const query = pageQuery(accountId, before)
  if (!query) return null
  const { rows } = await db.query<EntryRow>(query.sql, query.params)
  const shown = rows.slice(0, PAGE)
  const last = shown.at(-1)
  return { entries: shown.map(entryOf), before: last && rows.length > PAGE ? cursorOf(last) : null }
}

async function newerThan(db: Queryable, accountId: AccountId, from: Place, most: number): Promise<{ rows: EntryRow[]; after: string | null }> {
  const { rows } = await db.query<EntryRow>(NEWER, [accountId, from.at, from.seq, most + 1])
  const shown = rows.slice(0, most).toReversed()
  return { rows: shown, after: shown[0] && rows.length > most ? cursorOf(shown[0]) : null }
}

export async function readNewer(db: Queryable, accountId: AccountId, after: string): Promise<Page | null> {
  const from = placeOf(after)
  if (!from) return null
  const newer = await newerThan(db, accountId, from, PAGE)
  return { entries: newer.rows.map(entryOf), before: cursorOf(newer.rows.at(-1) ?? from), after: newer.after }
}

export async function readAround(db: Queryable, accountId: AccountId, id: string): Promise<Page | null> {
  const from = (await db.query<Place>('select at, seq from bot_entries where account_id = $1 and id = $2', [accountId, id])).rows[0]
  if (!from) return null
  const newer = await newerThan(db, accountId, from, PAGE / 2)
  const most = PAGE - newer.rows.length
  const { rows } = await db.query<EntryRow>(UP_TO, [accountId, from.at, from.seq, most + 1])
  const older = rows.slice(0, most)
  const last = older.at(-1)
  return { entries: [...newer.rows, ...older].map(entryOf), before: last && rows.length > most ? cursorOf(last) : null, after: newer.after }
}

export async function readEntries(db: Queryable, accountId: AccountId, ids: readonly string[]): Promise<Entry[]> {
  const { rows } = await db.query<EntryRow>(`select ${COLUMNS} from bot_entries where account_id = $1 and id = any($2)`, [accountId, ids])
  return rows.map(entryOf)
}

export async function byRef(db: Queryable, accountId: AccountId, refs: readonly string[]): Promise<{ id: string; key: string; itemId: string | null } | null> {
  if (!refs.length) return null
  const { rows } = await db.query<{ id: string; key: string; itemId: string | null }>(
    'select id, key, item_id as "itemId" from bot_entries where refs && $2::text[] and account_id = $1 order by at desc, seq desc limit 1',
    [accountId, refs],
  )
  return rows[0] ?? null
}

export const idOf = async (tx: Queryable, accountId: AccountId, key: string): Promise<string | null> =>
  (await tx.query<{ id: string }>('select id from bot_entries where account_id = $1 and key = $2', [accountId, key])).rows[0]?.id ?? null

const TO_UNKNOWN = 'toUnknown'

export const repliedTo = (entry: string, to: string): string => `coalesce(${to}, case when ${entry}.content ? '${TO_UNKNOWN}' then 'unknown' end)`

export async function workspacesOf(db: Queryable, accountId: AccountId, ids: readonly string[]): Promise<Map<string, EntryWorkspace>> {
  if (!ids.length) return new Map()
  const { rows } = await db.query<{ id: string; workspace: EntryWorkspace }>('select id, workspace_id as workspace from bot_entries where account_id = $1 and id = any($2)', [accountId, ids])
  return new Map(rows.map(row => [row.id, row.workspace]))
}

export async function sharedWorkspace(tx: Queryable, accountId: AccountId, ids: readonly string[]): Promise<EntryWorkspace> {
  const known = await workspacesOf(tx, accountId, ids)
  const places = new Set(ids.map(id => known.get(id) ?? null))
  if (places.has('erased')) return 'erased'
  return places.size === 1 ? [...places][0] ?? null : null
}

export async function turnWorkspace(tx: Queryable, accountId: AccountId, turnId: string, belongsTo: string | null = null): Promise<EntryWorkspace> {
  const { rows } = await tx.query<{ entry_id: string }>('select entry_id from bot_turn_entries where turn_id = $1 union select unnest(carried) from bot_turns where id = $1', [turnId])
  return sharedWorkspace(tx, accountId, [...rows.map(row => row.entry_id), ...(belongsTo ? [belongsTo] : [])])
}

export type RecordEntry = (tx: Tx, accountId: AccountId, entry: NewEntry) => Promise<string>

export async function record(identity: Pick<IdentityHandle, 'workspaceToStore'>, tx: Tx, accountId: AccountId, entry: NewEntry): Promise<string> {
  const belongsTo = entry.belongsTo ?? (await byRef(tx, accountId, entry.repliesTo ?? []))?.id ?? null
  const content: Pick<Words, 'replies' | 'quotes'> & Record<string, unknown> = { ...('content' in entry && entry.content), ...(entry.kind === 'notice' && { to: accountId }), ...(entry.kind === 'message' && entry.author === 'person' && !belongsTo && entry.repliesTo?.length && { [TO_UNKNOWN]: true }) }
  const { replies = [], quotes = [] } = content
  const workspace = entry.workspace !== undefined || entry.author === 'person' ? entry.workspace : await sharedWorkspace(tx, accountId, [...(belongsTo ? [belongsTo] : []), ...replies, ...quotes])
  const stored = workspace && workspace !== 'erased' ? await identity.workspaceToStore(tx, workspace) : workspace ?? null
  const made = await tx.query<{ id: string }>(
    `insert into bot_entries (id, account_id, key, kind, subkind, author, origin, channel, item_id, text, content, reason, held_back, belongs_to, refs, expires_at, at, changed_at, own_only, apart, workspace_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $17, $18, $19, $20)
     on conflict (account_id, key) do nothing returning id`,
    [
      newId('ent', entry.at.getTime()),
      accountId,
      entry.key,
      entry.kind,
      'subkind' in entry ? entry.subkind : null,
      entry.author,
      entry.origin,
      entry.channel,
      entry.itemId ?? null,
      'text' in entry ? entry.text : null,
      JSON.stringify(content),
      'reason' in entry ? entry.reason : null,
      entry.heldBack ?? null,
      belongsTo,
      entry.refs ?? [],
      entry.kind === 'question' ? entry.expiresAt : null,
      entry.at,
      entry.ownOnly ?? null,
      entry.apart ?? false,
      stored,
    ],
  )
  const id = made.rows[0]?.id ?? await idOf(tx, accountId, entry.key)
  if (!id) throw new Error(`The entry ${entry.key} vanished while it was being written.`)
  if (entry.unsent && !made.rowCount) {
    await tx.query(
      `update bot_entries set text = $2, content = $3, origin = $5, own_only = $6, apart = $7, version = version + 1, changed_at = $4
       where id = $1 and (text, content, origin, own_only, apart) is distinct from ($2, $3::jsonb, $5, $6::boolean, $7::boolean)`,
      [id, 'text' in entry ? entry.text : null, JSON.stringify(content), entry.at, entry.origin, entry.ownOnly ?? null, entry.apart ?? false],
    )
  }
  return id
}

export async function join(tx: Queryable, accountId: AccountId, key: string, more: { text: string | null; files: EntryFile[]; refs: string[]; origin: 'own' | 'outside'; at: Date }): Promise<void> {
  await tx.query(
    `update bot_entries set
       content = jsonb_set(content, '{files}', content->'files' || $3::jsonb),
       text = nullif(concat_ws(E'\\n', nullif(text, ''), nullif($4::text, '')), ''),
       refs = refs || $5::text[],
       origin = case when $6 = 'outside' then 'outside' else origin end,
       changed_at = $7
     where account_id = $1 and key = $2 and kind = 'message' and not refs @> $5::text[]`,
    [accountId, key, JSON.stringify(more.files), more.text, more.refs, more.origin, more.at],
  )
}

export async function card(tx: Queryable, accountId: AccountId, entry: NewCard): Promise<{ id: string; version: number }> {
  const { rows } = await tx.query<{ id: string; version: number }>(
    `insert into bot_entries (id, account_id, key, kind, subkind, author, origin, channel, item_id, content, at, changed_at)
     values ($1, $2, $3, 'card', $4, 'legan', $5, $6, $7, $8, $9, $9)
     on conflict (account_id, key) do update set
       version = bot_entries.version + case when bot_entries.content = excluded.content then 0 else 1 end,
       changed_at = case when bot_entries.content = excluded.content then bot_entries.changed_at else excluded.changed_at end,
       content = excluded.content, origin = excluded.origin, item_id = coalesce(excluded.item_id, bot_entries.item_id)
     where bot_entries.kind = 'card'
     returning id, version`,
    [newId('ent', entry.at.getTime()), accountId, entry.key, entry.subkind, entry.origin, entry.channel, entry.itemId ?? null, JSON.stringify(entry.content), entry.at],
  )
  const row = rows[0]
  if (!row) throw new Error(`${entry.key} is not a card.`)
  return row
}

export async function openAmong(db: Queryable, accountId: AccountId, keys: readonly string[]): Promise<ReadonlySet<string>> {
  if (!keys.length) return new Set()
  const { rows } = await db.query<{ key: string }>(
    `select e.key from bot_entries e where e.account_id = $1 and e.key = any($2) and (
       exists (select 1 from bot_turns t where t.account_id = $1 and t.state in ('waiting', 'running') and (e.id = any(t.carried) or exists (select 1 from bot_turn_entries m where m.turn_id = t.id and m.entry_id = e.id)))
       or exists (select 1 from bot_step_entries b join bot_steps s on s.id = b.step_id where b.entry_id = e.id and s.state in ('proposed', 'asked')))`,
    [accountId, keys],
  )
  return new Set(rows.map(row => row.key))
}

export async function place(tx: Queryable, accountId: AccountId, keys: readonly string[], itemId: string | null): Promise<void> {
  await tx.query('update bot_entries set item_id = $3 where account_id = $1 and key = any($2)', [accountId, keys, itemId])
}

export async function sent(tx: Queryable, accountId: AccountId, key: string, ref: string, at: Date): Promise<void> {
  await tx.query('update bot_entries set refs = refs || $3::text, sent_at = $4 where account_id = $1 and key = $2 and not refs @> array[$3::text]', [accountId, key, ref, at])
}

export const seenFrom = (channel: string, writtenAt: string): string => `case when ${channel} = '${APP}' then q.sent_at else date_trunc('second', q.sent_at) end < ${writtenAt} and (q.channel = ${channel} or ${channel} = '${APP}')`

export async function couldBeSeen(tx: Queryable, id: string, { channel, writtenAt }: { channel: string; writtenAt: Date | null }): Promise<boolean> {
  return (await tx.query(`select 1 from bot_entries q where q.id = $1 and ${seenFrom('$3::text', '$2')}`, [id, writtenAt, channel])).rowCount === 1
}

export async function shownAt(db: Queryable, accountId: AccountId, id: string): Promise<Date | null> {
  const { rows } = await db.query<{ at: Date }>("select greatest(at, sent_at) + interval '1 millisecond' as at from bot_entries where account_id = $1 and id = $2", [accountId, id])
  return rows[0]?.at ?? null
}

export async function hold(tx: Tx, accountId: AccountId, key: string): Promise<boolean> {
  return (await tx.query('select 1 from bot_entries where account_id = $1 and key = $2 for key share', [accountId, key])).rowCount === 1
}

export async function holdBack(tx: Queryable, accountId: AccountId, key: string, why: string | null): Promise<void> {
  await tx.query('update bot_entries set held_back = $3 where account_id = $1 and key = $2', [accountId, key, why])
}

export async function arrived(tx: Queryable, accountId: AccountId, key: string): Promise<void> {
  await tx.query("update bot_entries set held_back = null where account_id = $1 and key = $2 and held_back = 'lost_contact'", [accountId, key])
}

export async function withoutFiles(tx: Queryable, accountId: AccountId, key: string, at: Date, but: readonly string[] = []): Promise<void> {
  await tx.query(
    `update bot_entries e set content = jsonb_set(content, '{files}', stay.files), version = version + 1, changed_at = $3
     from (select id, coalesce((select jsonb_agg(file order by n) from jsonb_array_elements(content->'files') with ordinality of(file, n) where file->>'fileId' = any($4)), '[]') as files
       from bot_entries where account_id = $1 and key = $2) stay
     where e.id = stay.id and e.content->'files' <> stay.files`,
    [accountId, key, at, but],
  )
}

export async function reword(tx: Queryable, accountId: AccountId, key: string, text: string, at: Date): Promise<void> {
  await tx.query("update bot_entries set text = $3, version = version + 1, changed_at = $4 where account_id = $1 and key = $2 and refs = '{}' and text is distinct from $3", [accountId, key, text, at])
}

export async function keepInApp(tx: Queryable, accountId: AccountId, key: string, at: Date): Promise<void> {
  await tx.query("update bot_entries set channel = $3, sent_at = $4 where account_id = $1 and key = $2 and refs = '{}'", [accountId, key, APP, at])
}

export async function answer(tx: Queryable, accountId: AccountId, question: string, given: string, at: Date): Promise<Answered> {
  const { rowCount } = await tx.query(
    `update bot_entries set answer = $3, answered_at = $4, changed_at = $4
     where id = $2 and account_id = $1 and kind = 'question' and answered_at is null and expires_at > $4
       and (content->'answers' @> jsonb_build_array(jsonb_build_object('id', $3::text))
         or exists (select 1 from bot_entries said where said.id = $3 and said.account_id = $1 and said.author = 'person'))`,
    [accountId, question, given, at],
  )
  if (rowCount) return { taken: true }
  const { rows } = await tx.query<{ answer: string | null; expires_at: Date }>("select answer, expires_at from bot_entries where id = $2 and account_id = $1 and kind = 'question'", [accountId, question])
  const row = rows[0]
  if (!row) return { taken: false, why: 'unknown', answer: null }
  if (row.answer !== null) return { taken: false, why: 'answered', answer: row.answer }
  return { taken: false, why: row.expires_at <= at ? 'expired' : 'not_allowed', answer: null }
}

export type Left = { id: string; key: string }

export async function withReplies(tx: Queryable, accountId: AccountId, ids: readonly string[], keys: readonly string[]): Promise<Left[]> {
  const { rows } = await tx.query<Left>(
    `with recursive links as materialized (
       select said.belongs_to as target, said.id, said.key from bot_entries said where said.account_id = $1 and said.author = 'legan' and said.belongs_to is not null
       union all
       select link.target, said.id, said.key from bot_entries said
         cross join lateral (values (said.content->'replies'), (said.content->'quotes')) as named(value)
         cross join lateral (
           select one.value #>> '{}' as target from jsonb_array_elements(case jsonb_typeof(named.value) when 'array' then named.value else '[]' end) as one(value) where jsonb_typeof(one.value) = 'string'
           union all select jsonb_object_keys(case jsonb_typeof(named.value) when 'object' then named.value else '{}' end)
           union all select named.value #>> '{}' where jsonb_typeof(named.value) = 'string') link
         where said.account_id = $1 and said.author = 'legan'
       union all
       select heard.entry_id, said.id, said.key from bot_entries said join bot_turn_entries heard on heard.turn_id = split_part(said.key, ':', 2)
         where said.account_id = $1 and said.author = 'legan' and said.key like 'turn:%'
     ), gone as (
       select id, key from bot_entries where account_id = $1 and (id = any($2) or key = any($3))
       union
       select links.id, links.key from gone join links on links.target = gone.id
     )
     select id, key from gone`,
    [accountId, ids, keys],
  )
  return rows
}

export const saidLater = (channel: string): string => `later.account_id = q.account_id and later.author = 'legan' and later.kind <> 'card'
  and (${channel} = '${APP}' or not (later.kind = 'notice' and (later.held_back is not null or later.channel <> q.channel))) and (later.at, later.seq) > (q.at, q.seq)`
