// Run as its own process by server.test.ts: the real runServer with a slow route and a stream route.
import { setTimeout as sleep } from 'node:timers/promises'
import { streamSSE } from 'hono/streaming'
import type { Module } from '../module.ts'
import { runServer } from '../server.ts'

const slow: Module = {
  name: 'slow',
  migrations: new URL('./no-migrations/', import.meta.url),
  start: platform => ({
    routes(app) {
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
    },
  }),
}

await runServer([slow], process.env)
