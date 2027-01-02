import type { AccountId, Log } from '../../platform/index.ts'
import type { Change, WorkspaceHandle } from './index.ts'
import type { syncRead } from './read.ts'
import { LIMITS } from './limits.ts'

const encoder = new TextEncoder()

export const STREAM_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  'x-accel-buffering': 'no',
}

export function changeStream(
  subscribe: WorkspaceHandle['subscribe'],
  accountId: AccountId,
  after: number | string,
  signals: { shutdown: AbortSignal; request?: AbortSignal; closed?: () => void },
  log: Log,
  changes: ReturnType<typeof syncRead>['stream'],
  shown: <C extends Omit<Change, 'seq'>>(change: C) => C = change => change,
): ReadableStream<Uint8Array> {
  let cursor = after
  let visible = after
  let closed = false
  let reading = false
  let again = false
  let ready = false
  let heartbeat: NodeJS.Timeout | undefined
  let unsubscribe: (() => void) | undefined
  const finish = { close: () => {} }

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => {
        if (!closed) controller.enqueue(encoder.encode(text))
      }
      const close = () => {
        if (closed) return
        closed = true
        clearInterval(heartbeat)
        signals.closed?.()
        unsubscribe?.()
        signals.shutdown.removeEventListener('abort', close)
        signals.request?.removeEventListener('abort', close)
        try {
          controller.close()
        } catch {}
      }
      finish.close = close

      const pump = async (): Promise<void> => {
        if (reading) {
          again = true
          return
        }
        reading = true
        try {
          do {
            again = false
            for (;;) {
              if (closed) return
              const page = await changes(cursor, !ready)
              if (closed) return
              if (page.resync) {
                send('event: resync\ndata: {}\n\n')
                close()
                return
              }
              for (const change of page.changes) send(`id: ${change.seq}\nevent: change\ndata: ${JSON.stringify(shown(change))}\n\n`)
              cursor = page.seq
              visible = page.visibleSeq ?? cursor
              if (!page.more) break
            }
            if (!ready) {
              ready = true
              send(`event: ready\ndata: ${JSON.stringify({ seq: visible, beatMs: LIMITS.heartbeatMs })}\n\n`)
            }
          } while (again)
        } catch (error) {
          log.warn('workspace.stream_failed', { accountId, error })
          close()
        } finally {
          reading = false
        }
      }

      if (signals.shutdown.aborted || signals.request?.aborted) return close()
      signals.shutdown.addEventListener('abort', close, { once: true })
      signals.request?.addEventListener('abort', close, { once: true })
      send(`retry: 1000\n: open\n\n`)
      try {
        const stop = await subscribe(accountId, () => void pump())
        if (closed) stop()
        else unsubscribe = stop
      } catch (error) {
        log.warn('workspace.stream_subscribe_failed', { accountId, error })
        return close()
      }
      heartbeat = setInterval(() => send('event: ping\ndata: {}\n\n'), LIMITS.heartbeatMs)
      heartbeat.unref()
      void pump()
    },
    cancel() {
      finish.close()
    },
  })
}
