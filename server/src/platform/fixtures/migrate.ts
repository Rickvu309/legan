// Run as its own process by migrate.test.ts: node migrate.ts <database url> <migrations folder url>
import { Secret } from '../config.ts'
import { createDb } from '../db.ts'
import { createLog } from '../log.ts'
import { migrate } from '../migrate.ts'

const [url = '', folder = ''] = process.argv.slice(2)
const db = createDb(new Secret(url), createLog({ write: () => {} }))
const applied = await migrate(db, [{ name: 'race', migrations: new URL(folder) }])
process.stdout.write(JSON.stringify(applied))
await db.close()
