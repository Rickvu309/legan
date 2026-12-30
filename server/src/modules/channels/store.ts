import { newId, type AccountId, type InboundId, type Platform, type Queryable, type Tx } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import type { Heard, Origin, ThreadColumns } from './channel.ts'

export type InboundStatus = 'accepted' | 'held' | 'ignored' | 'processed' | 'failed'

export type HeldReason =
  | 'dmarc'
  | 'unknown_sender'
  | 'no_account'
  | 'too_large'
  | 'malformed'
  | 'not_private'
  | 'link_code_invalid'

export type IgnoredReason = 'automatic' | 'sender_verified' | 'linked' | 'unsupported' | 'empty' | 'armed' | 'answers_notice'

export type Decision = {
  status: 'accepted' | 'held' | 'ignored' | 'processed'
  reason: HeldReason | IgnoredReason | null
  accountId: AccountId | null
  kind: string
  continuesItemId: string | null
}

export type InboundRow = {
  channel: string
  sourceId: string
  rawFileKey: string | null
  payload: unknown
  receivedAt: Date
  album?: string | null
}

export const INBOUND_NOTIFY: string = 'channels_inbound'

export const SETTLED_TOPIC = 'runs.settled.channels'
export const WAITING_TOPIC = 'runs.waiting.channels'

export const RAW_MAIL_FOLDER = 'channels/email'
export const RAW_FILE_TOPIC = 'channels.raw_file'

export type RawFile = { key: string; inboundId: string }

export const stillThere = async (tx: Tx, inboundId: string): Promise<boolean> =>
  (await tx.query('select 1 from channels_inbound where id = $1 and text_deleted_at is null for share', [inboundId])).rowCount === 1

export const wasClosed = async (q: Queryable, key: string): Promise<boolean> =>
  (await q.query("select 1 from channels_sends where key in ($1, $1 || ':0') and payload ? 'closed'", [key])).rowCount > 0

export const partOf = (message: string): string =>
  `starts_with(key, ${message} || ':') and (said = ${message} or (said is null and substr(key, length(${message}) + 2) ~ '^[0-9]+(:[0-9]+)*$'))`

const GONE = Symbol('gone')

export async function recordOnce({ db }: Pick<Platform, 'db'>, conversation: BotHandle, accountId: AccountId, entry: Parameters<BotHandle['record']>[2], about: string | null = null): Promise<boolean> {
  try {
    return await db.tx(async tx => {
      if (about && !(await stillThere(tx, about))) return false
      const begun = await tx.query(`select 1 from channels_sends where account_id = $1 and (key = $2 or ${partOf('$2')}) limit 1`, [accountId, entry.key])
      await conversation.record(tx, accountId, { ...entry, unsent: !begun.rowCount })
      if ((await tx.query('select 1 from channels_sends where account_id = $1 and key in ($2, $3) and text_deleted_at is not null', [accountId, entry.key, `${entry.key}:0`])).rowCount) throw GONE
      return true
    })
  } catch (error) {
    if (error === GONE) return false
    throw error
  }
}

export type Went = { how: 'nothing' | 'part' | 'whole'; isUnsure: boolean }

const comesNext = (at: readonly number[], before: readonly number[]): boolean => {
  const level = at.findIndex((n, i) => n !== before[i])
  return level >= 0 && at.slice(level).every((n, i) => n === (i ? 0 : (before[level] ?? -1) + 1))
}

export async function howItWent(q: Queryable, accountId: string, key: string): Promise<Went> {
  const { rows } = await q.query<{ at: number[]; more: boolean; isUnsure: boolean }>(
    `select string_to_array(substr(key, length($2) + 2), ':')::int[] as at, payload ? 'more' as more, status = 'sending' as "isUnsure"
     from channels_sends where account_id = $1 and ${partOf('$2')} and text_deleted_at is null order by at`,
    [accountId, key],
  )
  const end = rows.findIndex(row => !row.more)
  const isWhole = end >= 0 && rows.slice(0, end + 1).every((row, i) => comesNext(row.at, rows[i - 1]?.at ?? []))
  return { how: !rows.length ? 'nothing' : isWhole ? 'whole' : 'part', isUnsure: rows.some(row => row.isUnsure) }
}

export const sendBegan = async (q: Queryable, key: string): Promise<boolean> =>
  (await q.query('select 1 from channels_sends where key = $1', [key])).rowCount > 0

export const lockRawFile = (tx: Tx, key: string) => tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [key])
export const lockRawFiles = (tx: Tx, keys: readonly string[]) =>
  tx.query('select pg_advisory_xact_lock(hashtextextended(k, 0)) from (select unnest($1::text[]) as k order by k) locked', [keys])

export type Stored = { id: InboundId; stored: boolean; status: InboundStatus; reason: Decision['reason'] }

export type Kept = { id: InboundId; accountId: AccountId | null; channel: string; status: string; reason: string | null; album: string | null; itemId: string | null; at: Date }

const SAID = new Set(['accepted', 'processed', 'failed'])
const SAID_TO_LEGAN = new Set(['armed', 'unsupported', 'answers_notice'])

export const isHeard = ({ status, reason }: Pick<Kept, 'status' | 'reason'>): boolean => SAID.has(status) || (reason !== null && SAID_TO_LEGAN.has(reason))

export async function keep(tx: Tx, conversation: BotHandle, row: Kept, heard: Heard & { origin: Origin; workspace?: AccountId }): Promise<void> {
  if (!row.accountId || !isHeard(row)) return
  if (row.album && heard.kind === 'message') {
    const { rows } = await tx.query<{ id: InboundId }>('select id from channels_inbound where account_id = $1 and album = $2 and text_deleted_at is null order by seq limit 1', [row.accountId, row.album])
    const first = rows[0]?.id
    if (first && first !== row.id) return conversation.join(tx, row.accountId, first, { text: heard.text, files: heard.content.files, refs: heard.refs, origin: heard.origin, at: row.at })
  }
  await conversation.record(tx, row.accountId, { ...heard, key: row.id, channel: row.channel, itemId: row.itemId, author: 'person', at: row.at })
}

export async function storeInbound(tx: Tx, conversation: BotHandle, row: InboundRow, decision: Decision, heard: (Heard & { origin: Origin; workspace?: AccountId }) | null): Promise<Stored> {
  const id = newId('inb', row.receivedAt.getTime())
  const album = decision.accountId ? row.album ?? null : null
  const { rows } = await tx.query<{ id: InboundId }>(
    `insert into channels_inbound (id, channel, source_id, account_id, status, reason, kind, continues_item_id, raw_file_key, payload, received_at, album, recorded)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true)
     on conflict (channel, source_id) do update set
       account_id = excluded.account_id, status = excluded.status, reason = excluded.reason, kind = excluded.kind,
       continues_item_id = excluded.continues_item_id, raw_file_key = excluded.raw_file_key, payload = excluded.payload,
       received_at = excluded.received_at, album = excluded.album, recorded = true
     where channels_inbound.status = 'held' and excluded.status <> 'held' and channels_inbound.text_deleted_at is null
     returning id`,
    [id, row.channel, row.sourceId, decision.accountId, decision.status, decision.reason, decision.kind, decision.continuesItemId, row.rawFileKey, JSON.stringify(row.payload), row.receivedAt, album],
  )
  const stored = rows[0]
  if (!stored) {
    const existing = await tx.query<{ id: InboundId; status: Stored['status']; reason: Decision['reason'] }>(
      'select id, status, reason from channels_inbound where channel = $1 and source_id = $2',
      [row.channel, row.sourceId],
    )
    const found = existing.rows[0]
    if (!found) throw new Error('The inbound row vanished while it was being stored.')
    return { ...found, stored: false }
  }
  if (heard) await keep(tx, conversation, { id: stored.id, accountId: decision.accountId, channel: row.channel, status: decision.status, reason: decision.reason, album, itemId: decision.continuesItemId, at: row.receivedAt }, heard)
  if (decision.status === 'accepted') await tx.query('select pg_notify($1, $2)', [INBOUND_NOTIFY, stored.id])
  return { id: stored.id, stored: true, status: decision.status, reason: decision.reason }
}

export type ThreadRow = { channel: string; columns: ThreadColumns }

type ThreadSql = {
  channel: string
  chat_id: string | null
  person_message_id: string | null
  email_to: string | null
  email_subject: string | null
  email_last_message_id: string | null
  email_references: string[]
}

export async function saveThread(tx: Queryable, accountId: AccountId, workItemId: string, channel: string, c: ThreadColumns, at: Date): Promise<void> {
  await tx.query(
    `insert into channels_threads (account_id, work_item_id, channel, chat_id, person_message_id, email_to, email_subject, email_last_message_id, email_references, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     on conflict (account_id, work_item_id) do update set
       channel = excluded.channel,
       chat_id = coalesce(excluded.chat_id, channels_threads.chat_id),
       person_message_id = coalesce(excluded.person_message_id, channels_threads.person_message_id),
       email_to = coalesce(excluded.email_to, channels_threads.email_to),
       email_subject = coalesce(channels_threads.email_subject, excluded.email_subject),
       email_last_message_id = coalesce(excluded.email_last_message_id, channels_threads.email_last_message_id),
       email_references = (select coalesce(jsonb_agg(v order by o), '[]') from (select v, min(o) o from jsonb_array_elements_text(channels_threads.email_references || excluded.email_references) with ordinality as e(v, o) group by v) d),
       updated_at = excluded.updated_at`,
    [accountId, workItemId, channel, c.chatId, c.personMessageId, c.emailTo, c.emailSubject, c.emailLastMessageId, JSON.stringify(c.emailReferences), at],
  )
}

export async function readThread(db: Queryable, accountId: AccountId, workItemId: string): Promise<ThreadRow | null> {
  const { rows } = await db.query<ThreadSql>(
    'select channel, chat_id, person_message_id, email_to, email_subject, email_last_message_id, email_references from channels_threads where account_id = $1 and work_item_id = $2',
    [accountId, workItemId],
  )
  const row = rows[0]
  if (!row) return null
  return {
    channel: row.channel,
    columns: {
      chatId: row.chat_id === null ? null : Number(row.chat_id),
      personMessageId: row.person_message_id === null ? null : Number(row.person_message_id),
      emailTo: row.email_to,
      emailSubject: row.email_subject,
      emailLastMessageId: row.email_last_message_id,
      emailReferences: row.email_references,
    },
  }
}

export async function channelsAsking(db: Queryable, runId: string): Promise<string[]> {
  const { rows } = await db.query<{ channel: string }>('select channel from channels_inbound where run_id = $1 group by channel order by max(seq) desc', [runId])
  return rows.map(r => r.channel)
}

export const ASK_LIMITS = { searched: 40, messages: 20, characters: 400_000 }

export type Asked = { channel: string; payload: unknown; runs: string[] }

const ROWS_OF_ONE_MESSAGE = 2

type AskingRun = { id: string; issueId: string | null }

const WORDS = `concat_ws(' ', coalesce(i.payload->>'own', i.payload->'message'->>'text'), i.payload->>'text', i.payload->'parsed'->>'subject', i.payload->'parsed'->>'text')`

const SEARCHED = `with own as materialized (select inbound_id as id, seq from channels_asked where account_id = $1 and run_id = $2 order by seq desc limit $6),
       earlier as materialized (
         select inbound_id as id, seq from channels_asked
         where account_id = $1 and work_item_id = $3 and run_id <> $2 and (select count(*) from own) < $6 order by seq desc limit $7),
       newest as materialized (
         select id, seq, bool_or(own) as own from (select id, seq, true as own from own union all select id, seq, false from earlier) each
         group by id, seq order by own desc, seq desc limit $6),
       sized as materialized (
         select n.id, n.seq, n.own, length(i.payload::text) as size
         from newest n join channels_inbound i on i.id = n.id where ${WORDS} ilike '%pdf%'),
       placed as (select id, row_number() over ranked as place, sum(size) over ranked as total from sized window ranked as (order by own desc, seq desc rows unbounded preceding))`

const searchedBy = (accountId: AccountId, run: AskingRun): unknown[] => [accountId, run.id, run.issueId, ASK_LIMITS.messages, ASK_LIMITS.characters, ASK_LIMITS.searched, ASK_LIMITS.searched * ROWS_OF_ONE_MESSAGE]

export const askedQuery = (accountId: AccountId, run: AskingRun): { sql: string; params: unknown[] } => ({
  sql: `${SEARCHED}
     select i.channel, i.payload, array(select a.run_id from channels_asked a where a.inbound_id = p.id and (a.run_id = $2 or a.work_item_id = $3)) as runs
     from placed p join channels_inbound i on i.id = p.id where p.place <= $4 and p.total <= $5 order by p.place`,
  params: searchedBy(accountId, run),
})

export async function askedFor(db: Queryable, accountId: AccountId, run: AskingRun): Promise<Asked[]> {
  const { sql, params } = askedQuery(accountId, run)
  return (await db.query<Asked>(sql, params)).rows
}

export async function runsNotSearched(db: Queryable, accountId: AccountId, run: AskingRun): Promise<string[]> {
  const { rows } = await db.query<{ run_id: string }>(
    `${SEARCHED},
       heard as (
         select inbound_id as id, run_id from channels_asked where account_id = $1 and run_id = $2
         union select inbound_id, run_id from channels_asked where account_id = $1 and work_item_id = $3)
     select distinct run_id from heard h
     where not exists (select 1 from newest n where n.id = h.id) or exists (select 1 from placed p where p.id = h.id and (p.place > $4 or p.total > $5))`,
    searchedBy(accountId, run),
  )
  return rows.map(row => row.run_id)
}

export async function recentThreadsInChat(db: Queryable, accountId: AccountId, channel: string, chatId: number): Promise<string[]> {
  const { rows } = await db.query<{ work_item_id: string }>(
    'select work_item_id from channels_threads where account_id = $1 and channel = $2 and chat_id = $3 order by updated_at desc limit 10',
    [accountId, channel, chatId],
  )
  return rows.map(r => r.work_item_id)
}
