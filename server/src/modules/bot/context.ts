import type { AccountId, Queryable, Tx } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Origin } from './entries.ts'
import { mark } from './marks.ts'
import type { Need } from './needs.ts'
import { buildTurnPrompt, type Own, type Past } from './prompt.ts'

const RECENT = 100
const CARDS = 20

type Row = { id: string; author: 'person' | 'legan'; origin: Origin; item_id: string | null; text: string | null; at: Date }

const COLUMNS = 'id, author, origin, item_id, text, at'

export async function messagesOf(db: Queryable, turnId: string): Promise<Own[]> {
  const { rows } = await db.query<{ id: string; at: Date; text: string }>(
    `select e.id, e.at, coalesce(e.text, '') as text from bot_turn_entries t join bot_entries e on e.id = t.entry_id where t.turn_id = $1 order by e.at, e.seq`,
    [turnId],
  )
  return rows.map(row => ({ is: 'own', ...row }))
}

export async function writePrompt(tx: Tx, records: Pick<WorkspaceHandle, 'issue'>, accountId: AccountId, turn: { at: Date; zone: string | null; answering: Own[]; now: { at: Date; needs: Need[] } | null; questionPrefix: string }): Promise<string> {
  const answering = new Set(turn.answering.map(said => said.id))
  const { rows } = await tx.query<Row>(`select ${COLUMNS} from bot_entries where account_id = $1 order by at desc, seq desc limit ${RECENT}`, [accountId])
  const cards = new Set<string>()
  const recent: Past[] = []
  for (const row of rows) {
    if (answering.has(row.id)) continue
    if (row.origin !== 'outside') {
      if (row.text) recent.push({ is: row.author === 'person' ? 'own' : 'legan', id: row.id, at: row.at, text: row.text })
      continue
    }
    if (!row.item_id || cards.has(row.item_id) || cards.size === CARDS) continue
    cards.add(row.item_id)
    const issue = await records.issue(accountId, row.item_id, { tx })
    if (issue) recent.push({ is: 'card', at: row.at, item: row.item_id, state: issue.status ?? '', title: issue.title ?? '' })
  }
  return buildTurnPrompt({ ...turn, recent: recent.toReversed(), found: [], facts: [] }, mark)
}
