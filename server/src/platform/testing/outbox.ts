import type { Platform } from '../index.ts'

export async function holdBack(platform: Pick<Platform, 'db'>, topic: string, keyStart: string): Promise<() => Promise<void>> {
  const waiting = `topic = $1 and starts_with(key, $2)`
  await platform.db.query(`update platform_outbox set delivered_at = created_at where ${waiting} and delivered_at is null`, [topic, keyStart])
  return async () => {
    await platform.db.query(`update platform_outbox set delivered_at = null where ${waiting}`, [topic, keyStart])
  }
}
