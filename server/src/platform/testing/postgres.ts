import { existsSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'

export const temporaryPostgresFlags = [
  '-c', 'fsync=off',
  '-c', 'synchronous_commit=off',
  '-c', 'full_page_writes=off',
]

export async function startEmbeddedPostgres(work: string, port: number, { persistent = false }: { persistent?: boolean } = {}): Promise<{ url: string, port: number, stop: () => Promise<void> }> {
  const { default: EmbeddedPostgres } = await import('embedded-postgres')
  const databaseDir = persistent ? join(work, 'pg') : mkdtempSync(join(work, 'pg-'))
  const postgresFlags = persistent ? [] : temporaryPostgresFlags
  const pg = new EmbeddedPostgres({ databaseDir, port, user: 'legan', password: 'legan', persistent, postgresFlags, onLog: () => {}, onError: () => {} })
  const fresh = !persistent || !existsSync(join(databaseDir, 'PG_VERSION'))
  if (fresh) await pg.initialise()
  await pg.start()
  if (fresh) await pg.createDatabase('legan')
  return { url: `postgres://legan:legan@127.0.0.1:${port}/legan`, port, stop: () => pg.stop() }
}
