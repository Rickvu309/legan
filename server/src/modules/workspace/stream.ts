import type { AccountId, Log } from '../../platform/index.ts'
import type { Change, WorkspaceHandle } from './index.ts'
import { LIMITS } from './limits.ts'

const encoder = new TextEncoder()
const REPLAY_CHANGES = 100
const REPLAY_BYTES = 64 * 1024

function sendReplay(changes: readonly Change[], send: (text: string) => void) {
  const batch: string[] = []
  let bytes = 2
  let seq = 0
  const flush = () => {
    if (batch.length === 1) send(`id: ${seq}\nevent: change\ndata: ${batch[0]}\n\n`)
    else if (batch.length) send(`id: ${seq}\nevent: replay\ndata: [${batch.join(',')}]\n\n`)
    batch.length = 0
    bytes = 2
  }
  for (const change of changes) {
    const text = JSON.stringify(change)
    const size = Buffer.byteLength(text)
    if (batch.length === REPLAY_CHANGES || bytes + size + 1 > REPLAY_BYTES) flush()
    bytes += size + (batch.length ? 1 : 0)
    batch.push(text)
    seq = change.seq
  }
  flush()
}

export const STREAM_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  'x-accel-buffering': 'no',
}

export function changeStream(
  ws: Pick<WorkspaceHandle, 'changesSince' | 'subscribe'>,
  accountId: AccountId,
  after: number,
  signals: { shutdown: AbortSignal; request?: AbortSignal; closed?: () => void },
  log: Log,
  batchReplay = false,
): ReadableStream<Uint8Array> {
  let cursor = after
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
              const page = await ws.changesSince(accountId, cursor)
              if (closed) return
              if (page.resync) {
                send('event: resync\ndata: {}\n\n')
                close()
                return
              }
              if (batchReplay && !ready && page.changes.length > 1) sendReplay(page.changes, send)
              else for (const change of page.changes) send(`id: ${change.seq}\nevent: change\ndata: ${JSON.stringify(change)}\n\n`)
              cursor = page.seq
              if (!page.more) break
            }
            if (!ready) {
              ready = true
              send(`event: ready\ndata: ${JSON.stringify({ seq: cursor })}\n\n`)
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
        const stop = await ws.subscribe(accountId, () => void pump())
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
