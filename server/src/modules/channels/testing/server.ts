import { once } from 'node:events'
import { Secret } from '../../../platform/index.ts'
import { testApp } from '../../../platform/testing/index.ts'
import { MODULES, TOKEN_KEY } from './support.ts'

const [database, telegramApiUrl = '', start = '', stopsAt = ''] = process.argv.slice(2)
if (!database || !/^http:\/\/127\.0\.0\.1:\d+$/.test(telegramApiUrl)) throw new Error('This server needs a database and a Telegram on this computer.')

process.once('disconnect', () => process.exit(1))

const { platform } = await testApp(MODULES, { database, start: new Date(start), channels: { telegramApiUrl, tokenKey: new Secret(new Uint8Array(TOKEN_KEY)) } })
if (stopsAt) {
  const { db } = platform
  const { query } = db
  db.query = (async (sql: string, params?: unknown[]) => {
    if (sql.includes(stopsAt)) {
      const told = once(process, 'message')
      process.send?.('stopped')
      await told
    }
    return query.call(db, sql, params)
  }) as typeof db.query
}
await platform.outbox.drain()
process.send?.('done')
