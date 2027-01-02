import { HttpError, type AccountId, type Platform, type Tx } from '../../../platform/index.ts'
import type { About, AgentBuilder, Builder, Touched } from '../actor.ts'

export const ENDED = { status: 403, code: 'connection_ended' }
export const NOT_ALLOWED = { status: 403, code: 'not_in_scope' }

export const LOCKS = {
  connection: (tx: Tx) => tx.query('select open from connection for update'),
  factory: (tx: Tx, id: string) => tx.query(`select pg_advisory_xact_lock(hashtextextended('factory:' || $1, 0))`, [id]),
  workspace: (tx: Tx, id: string) => tx.query(`select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))`, [id]),
}

export async function connect({ db }: Pick<Platform, 'db'>, workspace: AccountId) {
  await db.query('create table connection (open boolean not null)')
  await db.query('insert into connection values (true)')
  const looks = { count: 0 }
  const told: (readonly Touched[] | null)[] = []
  const abouts: (About | undefined)[] = []
  const barred = new Set<string | null>()
  const still = async (tx: Tx, about?: About) => {
    looks.count++
    abouts.push(about)
    const { rows } = await tx.query<{ open: boolean }>('select open from connection for share')
    if (!rows[0]?.open) throw new HttpError(403, 'connection_ended', 'This connection has ended.')
  }
  const mayBuild: AgentBuilder['mayBuild'] = async (_tx, { order }) => {
    if (barred.has(order)) throw new HttpError(403, 'not_in_scope', 'For the agent only.')
  }
  const agentOf = (id = 'one', person: AccountId = workspace): AgentBuilder => ({ workspace, person, agent: { id, name: 'Claude Code' }, still, mayBuild, done: async (_tx, touched) => void told.push(touched) })
  const page: Builder = { workspace, person: workspace }
  const end = (tx: Pick<Tx, 'query'> = db) => tx.query('update connection set open = false')
  return { agentOf, page, end, looks, told, abouts, barred }
}
