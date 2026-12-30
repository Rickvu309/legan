import type { ModuleHandle, Platform, Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import { endGrant, GRANT, grantOf, listed, type Choice, type Grant, type GrantRow, type Reader } from './store.ts'

const USED_EVERY_MS = 60_000
const OF_READER = 'g.account_id = $1 and g.person_id = $2 and g.connected_at is not null'
const ERASED = '(select id from erasing)'

type Connected = Grant & { connectedAt: Date; usedAt: Date | null; endedAt: Date | null }

export type People = {
  list(reader: Reader): Promise<Connected[]>
  change(reader: Reader, id: Grant['id'], choice: Choice): Promise<Grant | null>
  disconnect(reader: Reader, id: Grant['id']): Promise<boolean>
  used(id: Grant['id']): Promise<void>
}

export const createPeople = ({ db, clock }: Pick<Platform, 'db' | 'clock'>): People => ({
  async list({ workspace, person }) {
    const { rows } = await db.query<GrantRow & { connected_at: Date; used_at: Date | null }>(
      `select ${GRANT}, g.connected_at, g.used_at from grants_grants g where ${OF_READER} order by g.connected_at desc, g.id desc`,
      [workspace, person],
    )
    return rows.map(row => ({ ...grantOf(row), connectedAt: row.connected_at, usedAt: row.used_at, endedAt: row.ended_at }))
  },

  async change({ workspace, person }, id, { level, projects, repositories }) {
    const { rows: [row] } = await db.query<GrantRow>(
      `update grants_grants g set level = $4, projects = $5, repositories = $6 where ${OF_READER} and g.id = $3 and g.ended_at is null returning ${GRANT}`,
      [workspace, person, id, level, listed(projects), listed(repositories)],
    )
    return row ? grantOf(row) : null
  },

  disconnect({ workspace, person }, id) {
    return db.tx(async tx => {
      const { rowCount } = await tx.query(`select 1 from grants_grants g where ${OF_READER} and g.id = $3`, [workspace, person, id])
      if (rowCount) await endGrant(tx, id, clock.now())
      return rowCount > 0
    })
  },

  async used(id) {
    const now = clock.now()
    await db.query(
      `update grants_grants set used_at = $2 where id in (
         select id from grants_grants where id = $1 and ended_at is null and (used_at is null or used_at <= $3) for no key update skip locked)`,
      [id, now, new Date(now.getTime() - USED_EVERY_MS)],
    )
  },
})

async function lockOpen(tx: Tx, { workspace, person }: Reader): Promise<Grant['id'][]> {
  const { rows } = await tx.query<{ id: Grant['id'] }>(
    'select id from grants_grants where account_id = $1 and person_id = $2 and ended_at is null order by id for no key update',
    [workspace, person],
  )
  return rows.map(({ id }) => id)
}

export const endAtDeparture = ({ clock }: Pick<Platform, 'clock'>): Parameters<IdentityHandle['departures']>[0] => ({
  async beforeMembers(tx, workspace, person) {
    for (const id of await lockOpen(tx, { workspace, person })) await endGrant(tx, id, clock.now())
  },
  async beforeLeaving(tx, workspace, person) {
    for (const id of await lockOpen(tx, { workspace, person })) await endGrant(tx, id, clock.now())
  },
})

export const eraseConnections = ({ db, clock }: Pick<Platform, 'db' | 'clock'>): NonNullable<ModuleHandle['erase']> => {
  return {
    async close(accountId) {
      await db.query(
        `update grants_grants set ended_at = $2 where id in (
           select id from grants_grants where (account_id = $1 or person_id = $1) and ended_at is null order by id for update)`,
        [accountId, clock.now()],
      )
    },
    lockFirst: [`select 1 from grants_grants where account_id = ${ERASED} or person_id = ${ERASED} order by id for update`],
    rows: {
      grants_asks: `person_id = ${ERASED}`,
      grants_codes: `grant_id in (select id from grants_grants where person_id = ${ERASED})`,
      grants_grants: `person_id = ${ERASED}`,
      grants_tokens: `grant_id in (select id from grants_grants where person_id = ${ERASED})`,
    },
    keeps: { grants_clients: 'the apps that registered themselves, which name no account' },
  }
}
