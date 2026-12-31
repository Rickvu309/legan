import { HttpError, type AccountId, type Platform, type Tx } from '../../../platform/index.ts'
import type { Touched } from '../actor.ts'
import type { Actor } from '../index.ts'

export const ENDED = { status: 403, code: 'connection_ended' }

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
  const still = async (tx: Tx) => {
    looks.count++
    const { rows } = await tx.query<{ open: boolean }>('select open from connection for share')
    if (!rows[0]?.open) throw new HttpError(403, 'connection_ended', 'This connection has ended.')
  }
  const agentOf = (id = 'one', person: AccountId = workspace): Actor => ({ workspace, person, agent: { id, name: 'Claude Code' }, still, done: async (_tx, touched) => void told.push(touched) })
  const page: Actor = { workspace, person: workspace }
  const end = (tx: Pick<Tx, 'query'> = db) => tx.query('update connection set open = false')
  return { agentOf, page, end, looks, told }
}
