import type { Platform } from '../index.ts'

export async function holdBack(platform: Pick<Platform, 'db'>, topic: string, keyStart: string): Promise<() => Promise<void>> {
  const waiting = `topic = $1 and starts_with(key, $2)`
  await platform.db.query(`update platform_outbox set delivered_at = created_at where ${waiting} and delivered_at is null`, [topic, keyStart])
  return async () => {
    await platform.db.query(`update platform_outbox set delivered_at = null where ${waiting}`, [topic, keyStart])
  }
}

export async function outboxMessages({ db }: Pick<Platform, 'db'>): Promise<Array<{ topic: string; key: string; delivered: boolean; payload: unknown }>> {
  return (await db.query<{ topic: string; key: string; delivered: boolean; payload: unknown }>('select topic, key, delivered_at is not null as delivered, payload from platform_outbox order by id')).rows
}

export const isOutboxClaim = (sql: string): boolean => sql.startsWith("select pg_advisory_xact_lock(hashtextextended('outbox:'") || sql.startsWith('update platform_outbox ')
