import type { AccountId, Queryable, Tx } from '../../platform/index.ts'
import type { DocumentsHandle } from '../documents/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { repliedTo, type Origin } from './entries.ts'
import { factsOf, noteIn, SAID_NOW } from './facts.ts'
import { hiddenAmong } from './hidden.ts'
import { mark } from './marks.ts'
import type { Need } from './needs.ts'
import { buildTurnPrompt, type Card, type Own, type Past, type RepliedTo } from './prompt.ts'
import { idsIn } from './words.ts'

const RECENT = 100
const CARDS = 20

type Row = { id: string; author: 'person' | 'legan'; origin: Origin; item_id: string | null; items: string[] | null; given: string[] | null; text: string | null; at: Date; own_only: boolean | null }

const COLUMNS = `id, author, origin, item_id, content->'items' as items, content->'given' as given, ${SAID_NOW} as text, at, own_only`

export async function messagesOf(db: Queryable, turnId: string): Promise<Own[]> {
  const { rows } = await db.query<{ id: string; at: Date; text: string }>(
    `select e.id, e.at, coalesce(${SAID_NOW}, '') as text from bot_turn_entries t join bot_entries e on e.id = t.entry_id where t.turn_id = $1 order by e.at, e.seq`,
    [turnId],
  )
  return rows.map(row => ({ is: 'own', ...row }))
}

export async function writePrompt(tx: Tx, { records, documents }: { records: Pick<WorkspaceHandle, 'list' | 'isOutside' | 'leganMayRead' | 'closedIssues' | 'closedDocuments'>; documents: Pick<DocumentsHandle, 'unjudged'> }, accountId: AccountId, turn: { at: Date; zone: string | null; answering: Own[]; carried: string[]; mayRead: boolean; now: { at: Date; needs: Need[] } | null; questionPrefix: string }): Promise<{ prompt: string; ownOnly: boolean; given: string[] }> {
  const answering = new Set([...turn.answering.map(said => said.id), ...turn.carried])
  const { rows: open } = await tx.query<Own>(`select 'own' as is, id, at, ${SAID_NOW} as text from bot_entries e where account_id = $1 and id = any($2) order by at, seq`, [accountId, turn.carried])
  const { rows } = await tx.query<Row>(`select ${COLUMNS} from bot_entries e where account_id = $1 and not apart order by at desc, seq desc limit ${RECENT}`, [accountId])
  const { rows: replying } = await tx.query<{ id: string; to: string }>(`select id, "to" from (select id, ${repliedTo('e', 'belongs_to')} as "to" from bot_entries e where account_id = $1 and id = any($2)) r where "to" is not null`, [accountId, [...answering]])
  const targets = new Set(replying.map(reply => reply.to).filter(id => !answering.has(id)))
  const { rows: older } = await tx.query<Row>(`select ${COLUMNS} from bot_entries e where account_id = $1 and not apart and id = any($2)`, [accountId, [...targets].filter(id => !rows.some(row => row.id === id))])
  const all = [...rows, ...older]
  const cards = new Set<string>()
  const listed = turn.now?.needs ?? []
  const wanted = [...new Set([...all.flatMap(row => (row.origin === 'own' ? [] : [row.item_id, ...(row.items ?? [])])), ...listed.map(need => need.issue)].filter(id => typeof id === 'string'))]
  const known = new Map<string, Card>()
  const theirs = new Set<string>()
  const about = new Map(all.filter(row => row.author === 'legan' && row.text).map(row => [row, [...(row.given ?? []), ...idsIn(row.text ?? '')]]))
  const hidden = await hiddenAmong(records, accountId, [...wanted, ...[...about.values()].flat()], tx)
  const unjudged = new Set(wanted.length ? await documents.unjudged(tx, accountId, wanted) : [])
  for (const collection of wanted.length ? ['issues', 'documents', 'projects'] : []) {
    for (const { id, data } of await records.list(accountId, collection, { ids: wanted, fields: ['title', 'name', 'status', 'source', 'outside'], tx })) {
      if (!data || hidden.has(id)) continue
      known.set(id, { item: id, state: String(data['status'] ?? 'document'), title: String(data['title'] ?? data['name'] ?? '') })
      if (!records.isOutside(data) && !(collection === 'documents' && unjudged.has(id))) theirs.add(id)
    }
  }
  const namesHidden = (row: Row) => [row.item_id, ...(row.items ?? []), ...(about.get(row) ?? [])].some(id => id !== null && hidden.has(id))
  const needs = listed.map(need => (typeof need.issue === 'string' && !known.has(need.issue) ? { ...need, title: '', key: null, step: '', issue: null, hidden: true as const } : need))
  const isTheirs = (id: string) => theirs.has(id) || !known.has(id)
  const judged = (row: Row): { past: Past | null; own: boolean } => {
    if (row.origin !== 'outside') {
      if (!row.text || (row.author === 'legan' && namesHidden(row))) return { past: null, own: true }
      return { past: { is: row.author === 'person' ? 'own' : 'legan', id: row.id, at: row.at, text: row.text }, own: row.origin === 'own' || (row.own_only ?? (row.item_id !== null && theirs.has(row.item_id))) }
    }
    if (row.items) return { past: { is: 'named', at: row.at, work: row.items.filter(id => !hidden.has(id)).map(id => known.get(id) ?? { item: id, gone: true }) }, own: row.items.every(isTheirs) }
    if (!row.item_id) return { past: null, own: row.author !== 'person' }
    const card = known.get(row.item_id)
    return card ? { past: { is: 'card', at: row.at, ...card }, own: isTheirs(row.item_id) } : { past: null, own: true }
  }
  const recent: Past[] = []
  const shown = new Map<string, Past>()
  let allOwn = true
  for (const row of all) {
    if (answering.has(row.id)) continue
    const isRepliedTo = targets.has(row.id)
    if (!isRepliedTo && row.origin === 'outside' && !row.items && row.item_id) {
      if (cards.has(row.item_id) || cards.size === CARDS) continue
      cards.add(row.item_id)
    }
    const { past, own } = judged(row)
    allOwn &&= own
    if (!past) continue
    if (isRepliedTo) shown.set(row.id, past)
    else recent.push(past)
  }
  const replies = new Map(replying.map(({ id, to }): [string, RepliedTo] => [id, answering.has(to) ? { is: 'message', id: to } : shown.get(to) ?? { is: 'left out' }]))
  const { rowCount: strangeFacts } = await tx.query("select 1 from bot_facts f join bot_entries e on e.id = f.entry_id where f.account_id = $1 and (e.author <> 'person' or e.origin <> 'own') limit 1", [accountId])
  const { rowCount: ownWords } = await tx.query("select 1 from bot_entries where account_id = $1 and id = any($2) and author = 'person' and origin = 'own'", [accountId, [...answering]])
  const told = [...recent, ...shown.values()].flatMap(past => (past.is === 'named' ? past.work.map(work => work.item) : past.is === 'card' ? [past.item] : []))
  return {
    given: [...new Set([...told, ...needs.flatMap(need => need.issue ?? [])])].filter(id => known.has(id)),
    prompt: buildTurnPrompt({ ...turn, now: turn.now && { ...turn.now, needs }, open, replies, recent: recent.toReversed(), found: [], facts: (await factsOf(tx, accountId)).map(fact => noteIn(fact.text)) }, mark),
    ownOnly: answering.size > 0 && ownWords === answering.size && allOwn && needs.every(need => need.hidden || typeof need.issue === 'string' && theirs.has(need.issue)) && !strangeFacts,
  }
}
