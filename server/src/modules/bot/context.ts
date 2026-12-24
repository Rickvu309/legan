import type { AccountId, Queryable, Tx } from '../../platform/index.ts'
import type { DocumentsHandle } from '../documents/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Origin } from './entries.ts'
import { factsOf } from './facts.ts'
import { mark } from './marks.ts'
import type { Need } from './needs.ts'
import { buildTurnPrompt, type Card, type Own, type Past } from './prompt.ts'
import { idsIn } from './words.ts'

const RECENT = 100
const CARDS = 20

type Row = { id: string; author: 'person' | 'legan'; origin: Origin; item_id: string | null; items: string[] | null; given: string[] | null; text: string | null; at: Date; own_only: boolean | null }

const COLUMNS = 'id, author, origin, item_id, content->\'items\' as items, content->\'given\' as given, text, at, own_only'

const SAID_SINCE = `and (origin <> 'legan' or $2::timestamptz is null or (at > $2 and not exists (
  select 1 from bot_turns t where t.account_id = $1 and t.started_at <= $2 and starts_with(bot_entries.key, 'turn:' || t.id || ':'))))`

async function begunHere(tx: Tx, accountId: AccountId): Promise<(id: string) => boolean> {
  const { rows } = await tx.query<{ id: string }>("select distinct item_id as id from bot_entries where account_id = $1 and author = 'person' and origin = 'own' and item_id is not null", [accountId])
  const begun = new Set(rows.map(row => row.id))
  return id => begun.has(id)
}

export async function messagesOf(db: Queryable, turnId: string): Promise<Own[]> {
  const { rows } = await db.query<{ id: string; at: Date; text: string }>(
    `select e.id, e.at, coalesce(e.text, '') as text from bot_turn_entries t join bot_entries e on e.id = t.entry_id where t.turn_id = $1 order by e.at, e.seq`,
    [turnId],
  )
  return rows.map(row => ({ is: 'own', ...row }))
}

export async function writePrompt(tx: Tx, { records, documents }: { records: Pick<WorkspaceHandle, 'list' | 'isOutside' | 'leganMayRead'>; documents: Pick<DocumentsHandle, 'unjudged'> }, accountId: AccountId, turn: { at: Date; zone: string | null; answering: Own[]; carried: string[]; mayRead: boolean; readOffAt?: Date | null; now: { at: Date; needs: Need[] } | null; questionPrefix: string }): Promise<{ prompt: string; ownOnly: boolean; given: string[] }> {
  const answering = new Set([...turn.answering.map(said => said.id), ...turn.carried])
  const { rows: open } = await tx.query<Own>("select 'own' as is, id, at, text from bot_entries where account_id = $1 and id = any($2) order by at, seq", [accountId, turn.carried])
  const { rows: said } = await tx.query<Row>(`select ${COLUMNS} from bot_entries where account_id = $1 and not apart ${turn.mayRead ? '' : SAID_SINCE} order by at desc, seq desc limit ${RECENT}`, [accountId, ...(turn.mayRead ? [] : [turn.readOffAt ?? null])])
  const isShown = turn.mayRead ? () => true : await begunHere(tx, accountId)
  const rows = said.map(row => ({ ...row, item_id: row.item_id && isShown(row.item_id) ? row.item_id : null, items: row.items?.filter(isShown) ?? null }))
  const cards = new Set<string>()
  const listed = (turn.now?.needs ?? []).filter(need => turn.mayRead || (need.issue && isShown(need.issue)))
  const wanted = [...new Set([...rows.flatMap(row => (row.origin === 'own' ? [] : [row.item_id, ...(row.items ?? [])])), ...listed.map(need => need.issue)].filter(id => typeof id === 'string'))]
  const known = new Map<string, Card>()
  const theirs = new Set<string>()
  const hidden = new Set<string>()
  const unjudged = new Set(wanted.length ? await documents.unjudged(tx, accountId, wanted) : [])
  for (const collection of wanted.length ? ['issues', 'documents', 'projects'] : []) {
    for (const { id, data } of await records.list(accountId, collection, { ids: wanted, fields: ['title', 'name', 'status', 'source', 'outside', 'importedPrivate', 'project'], tx })) {
      if (!data) continue
      if (collection === 'issues' && !records.leganMayRead(data)) {
        hidden.add(id)
        continue
      }
      known.set(id, { item: id, state: String(data['status'] ?? 'document'), title: String(data['title'] ?? data['name'] ?? '') })
      if (!records.isOutside(data) && !(collection === 'documents' && unjudged.has(id))) theirs.add(id)
    }
  }
  const about = new Map(rows.flatMap((row, i) => (row.author === 'legan' && row.text ? [[row, [said[i]?.item_id, ...(said[i]?.items ?? []), ...(row.given ?? []), ...idsIn(row.text)].filter(id => typeof id === 'string')] as const] : [])))
  const mentioned = [...new Set([...about.values()].flat())].filter(id => !known.has(id))
  for (const { id, data } of mentioned.length ? await records.list(accountId, 'issues', { ids: mentioned, fields: ['importedPrivate', 'project'], tx }) : []) if (data && !records.leganMayRead(data)) hidden.add(id)
  const namesHidden = (row: Row) => [row.item_id, ...(row.items ?? []), ...(about.get(row) ?? [])].some(id => id !== null && hidden.has(id))
  const needs = listed.map(need => (typeof need.issue === 'string' && !known.has(need.issue) ? { ...need, title: '', key: null, step: '', issue: null, hidden: true as const } : need))
  const recent: Past[] = []
  let allOwn = true
  const put = (past: Past, own: boolean) => {
    recent.push(past)
    allOwn &&= own
  }
  const isTheirs = (id: string) => theirs.has(id) || !known.has(id)
  for (const row of rows) {
    if (answering.has(row.id)) continue
    if (row.origin !== 'outside') {
      if (row.text && !(row.author === 'legan' && namesHidden(row))) put({ is: row.author === 'person' ? 'own' : 'legan', id: row.id, at: row.at, text: row.text }, row.origin === 'own' || (row.own_only ?? (row.item_id !== null && theirs.has(row.item_id))))
      continue
    }
    if (row.items) {
      put({ is: 'named', at: row.at, work: row.items.filter(id => !hidden.has(id)).map(id => known.get(id) ?? { item: id, gone: true }) }, row.items.every(isTheirs))
      continue
    }
    if (!row.item_id && row.author === 'person') allOwn = false
    if (!row.item_id || cards.has(row.item_id) || cards.size === CARDS) continue
    cards.add(row.item_id)
    const card = known.get(row.item_id)
    if (card) put({ is: 'card', at: row.at, ...card }, isTheirs(row.item_id))
  }
  const { rowCount: strangeFacts } = await tx.query("select 1 from bot_facts f join bot_entries e on e.id = f.entry_id where f.account_id = $1 and (e.author <> 'person' or e.origin <> 'own') limit 1", [accountId])
  const { rowCount: ownWords } = await tx.query("select 1 from bot_entries where account_id = $1 and id = any($2) and author = 'person' and origin = 'own'", [accountId, [...answering]])
  const told = recent.flatMap(past => (past.is === 'named' ? past.work.map(work => work.item) : past.is === 'card' ? [past.item] : []))
  return {
    given: [...new Set([...told, ...needs.flatMap(need => need.issue ?? [])])].filter(id => known.has(id)),
    prompt: buildTurnPrompt({ ...turn, now: turn.now && { ...turn.now, needs }, open, recent: recent.toReversed(), found: [], facts: (await factsOf(tx, accountId)).map(fact => fact.text) }, mark),
    ownOnly: answering.size > 0 && ownWords === answering.size && allOwn && needs.every(need => need.hidden || typeof need.issue === 'string' && theirs.has(need.issue)) && !strangeFacts,
  }
}
