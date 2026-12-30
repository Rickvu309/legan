import { createHash } from 'node:crypto'
import type { AccountId, Platform } from '../../platform/index.ts'

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const EACH_HOUR = 30
const ALL_DAY = 5000

export type Tries = {
  take(caller: string | null, person: AccountId | null): Promise<boolean>
  sweep(): Promise<void>
}

export function createTries({ db, clock }: Pick<Platform, 'db' | 'clock'>): Tries {
  const ago = (ms: number) => new Date(clock.now().getTime() - ms)
  return {
    take(caller, person) {
      const source = caller && createHash('sha256').update(caller).digest()
      return db.tx(async tx => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended('grants:ask', 0))")
        const { rows: [counted] } = await tx.query<{ all: number; source: number; person: number }>(
          `select count(*)::int as all,
             count(*) filter (where source_hash = $1 and created_at > $3)::int as source,
             count(*) filter (where person_id = $2 and created_at > $3)::int as person
           from grants_ask_tries where created_at > $4`,
          [source, person, ago(HOUR), ago(DAY)],
        )
        if (!counted || counted.all >= ALL_DAY || Math.max(counted.source, counted.person) >= EACH_HOUR) return false
        await tx.query('insert into grants_ask_tries (source_hash, person_id, created_at) values ($1, $2, $3)', [source, person, clock.now()])
        return true
      })
    },

    async sweep() {
      await db.query('update grants_ask_tries set source_hash = null, person_id = null where created_at <= $1 and (source_hash is not null or person_id is not null)', [ago(HOUR)])
      await db.query('delete from grants_ask_tries where created_at <= $1', [ago(DAY)])
    },
  }
}
