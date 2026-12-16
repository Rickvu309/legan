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
