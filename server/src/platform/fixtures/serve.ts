import { setTimeout as sleep } from 'node:timers/promises'
import { streamSSE } from 'hono/streaming'
import type { Module } from '../module.ts'
import { runServer } from '../server.ts'

const slow: Module = {
  name: 'slow',
  migrations: new URL('./no-migrations/', import.meta.url),
  start: platform => {
    platform.outbox.on('slow.message', async ({ key }) => {
      platform.log.info('message.started', { key })
      await sleep(400)
      platform.log.info('message.sent', { key })
    })
    return { routes(app) {
      app.post('/messages', async c => {
        await platform.db.tx(async tx => {
          for (const key of ['a', 'b']) await platform.outbox.add(tx, 'slow.message', key, { accountId: 'acct_1' })
        })
        return c.json({})
      })
      app.get('/slow', async c => {
        platform.log.info('slow.started')
        await sleep(800)
        return c.json({ finished: true })
      })
      app.get('/stream', c =>
        streamSSE(c, async stream => {
          await stream.writeSSE({ data: 'hello' })
          if (!platform.shutdown.aborted) await new Promise(resolve => platform.shutdown.addEventListener('abort', resolve))
        }),
      )
    } }
  },
}

const ticker: Module = {
  name: 'ticker',
  migrations: new URL('./no-migrations/', import.meta.url),
  start: platform => {
    let n = 0
    platform.every(50, () => platform.log.info('ticker.tick', { n: ++n }))
    platform.every(50, () => {
      throw new Error('ticker job failed')
    })
    return {}
  },
}

await runServer([slow, ticker], process.env)
