import { createHash } from 'node:crypto'
import type { AccountId, Platform } from '../../platform/index.ts'

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const EACH_HOUR = 30
const ALL_DAY = 5000

export type Tries = {
  take(caller: string | null, person: AccountId | null): Promise<'counted' | 'too_many_asks' | 'log_in_first'>
  sweep(): Promise<void>
}

export function createTries({ db, clock }: Pick<Platform, 'db' | 'clock'>): Tries {
  const ago = (ms: number) => new Date(clock.now().getTime() - ms)
  return {
    take(caller, person) {
      const source = caller && createHash('sha256').update(caller).digest()
      return db.tx(async tx => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended('grants:ask', 0))")
        const { rows: [counted] } = await tx.query<{ nobody: number; source: number; person: number }>(
          `select count(*) filter (where person_id is null)::int as nobody,
             count(*) filter (where source_hash = $1 and created_at > $3)::int as source,
             count(*) filter (where person_id = $2 and created_at > $3)::int as person
           from grants_ask_tries where created_at > $4`,
          [source, person, ago(HOUR), ago(DAY)],
        )
        if (!counted || Math.max(counted.source, counted.person) >= EACH_HOUR) return 'too_many_asks'
        if (!person && counted.nobody >= ALL_DAY) return 'log_in_first'
        await tx.query('insert into grants_ask_tries (source_hash, person_id, created_at) values ($1, $2, $3)', [source, person, clock.now()])
        return 'counted'
      })
    },

    async sweep() {
      await db.query('update grants_ask_tries set source_hash = null where person_id is null and source_hash is not null and created_at <= $1', [ago(HOUR)])
      await db.query('delete from grants_ask_tries where created_at <= $1 or (person_id is not null and created_at <= $2)', [ago(DAY), ago(HOUR)])
    },
  }
}
