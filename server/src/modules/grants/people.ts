import type { ModuleHandle, Platform } from '../../platform/index.ts'
import { mayChoose, seenOf, type Places } from './choice.ts'
import { endGrant, GRANT, grantOf, listed, type Choice, type Grant, type GrantRow, type Reader } from './store.ts'

const USED_EVERY_MS = 60_000
const OF_READER = 'g.account_id = $1 and g.person_id = $2 and g.connected_at is not null'
const ERASED = '(select id from erasing)'

type Connected = Grant & { redirectUri: string | null; connectedAt: Date; usedAt: Date | null; endedAt: Date | null }

export type People = {
  list(reader: Reader): Promise<Connected[]>
  change(reader: Reader, id: Grant['id'], choice: Choice, from: { seen: string; places: Places }): Promise<Grant | 'connection_gone' | 'connection_changed' | 'choice_gone'>
  disconnect(reader: Reader, id: Grant['id']): Promise<boolean>
  used(id: Grant['id']): Promise<void>
}

export const createPeople = ({ db, clock }: Pick<Platform, 'db' | 'clock'>): People => ({
  async list({ workspace, person }) {
    const { rows } = await db.query<GrantRow & { redirect_uri: string | null; connected_at: Date; used_at: Date | null }>(
      `select ${GRANT}, c.redirect_uri, g.connected_at, g.used_at from grants_grants g left join grants_codes c on c.grant_id = g.id where ${OF_READER} order by g.connected_at desc, g.id desc`,
      [workspace, person],
    )
    return rows.map(row => ({ ...grantOf(row), redirectUri: row.redirect_uri, connectedAt: row.connected_at, usedAt: row.used_at, endedAt: row.ended_at }))
  },

  change({ workspace, person }, id, choice, { seen, places }) {
    return db.tx(async tx => {
      const { rows: [row] } = await tx.query<GrantRow>(
        `select ${GRANT} from grants_grants g where ${OF_READER} and g.id = $3 and g.ended_at is null for no key update`,
        [workspace, person, id],
      )
      if (!row) return 'connection_gone'
      const now = grantOf(row)
      if (seenOf(now) !== seen) return 'connection_changed'
      if (!mayChoose(choice, places, now)) return 'choice_gone'
      const { level, projects, repositories } = choice
      await tx.query('update grants_grants set level = $2, projects = $3, repositories = $4 where id = $1', [id, level, listed(projects), listed(repositories)])
      return { ...now, level, projects, repositories }
    })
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

export const eraseConnections = ({ db, clock }: Pick<Platform, 'db' | 'clock'>): NonNullable<ModuleHandle['erase']> => {
  const ofPerson = `grant_id in (select id from grants_grants where person_id = ${ERASED})`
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
      grants_ask_tries: `person_id = ${ERASED}`,
      grants_codes: ofPerson,
      grants_grants: `person_id = ${ERASED}`,
      grants_tokens: ofPerson,
    },
    keeps: { grants_clients: 'the apps that registered themselves, which name no account' },
  }
}
