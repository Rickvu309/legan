// Applies every pending migration and exits: 0 when the database is current, 1 when a migration failed.
// Railway runs it before each deploy (node src/migrate.ts). main.ts migrates on start too; the advisory lock makes both safe.
import { modules } from './modules.ts'
import { createDb, createLog, loadConfig, migrate } from './platform/index.ts'

const config = loadConfig(process.env)
const log = createLog({ level: config.logLevel })
const db = createDb(config.databaseUrl, log)
try {
  log.info('migrate.done', { applied: await migrate(db, modules) })
} catch (error) {
  log.error('migrate.failed', { error })
  process.exitCode = 1
} finally {
  await db.close()
}
