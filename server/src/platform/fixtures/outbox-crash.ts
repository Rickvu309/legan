// Run as its own process by outbox.test.ts: node outbox-crash.ts <database url> <clock time>
// Adds one message, then dies inside its handler, as a process killed mid-delivery would.
import { fixedClock } from '../clock.ts'
import { Secret } from '../config.ts'
import { createDb } from '../db.ts'
import { createLog } from '../log.ts'
import { createOutbox } from '../outbox.ts'

const [url = '', time = ''] = process.argv.slice(2)
const log = createLog({ write: () => {} })
const db = createDb(new Secret(url), log)
const outbox = createOutbox({ db, clock: fixedClock(new Date(time)), log })
outbox.on('crash.test', async () => {
  process.exit(3)
})
await db.tx(tx => outbox.add(tx, 'crash.test', 'only', { n: 1 }))
await outbox.drain()
