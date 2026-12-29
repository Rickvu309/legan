import type { AccountId, Log } from '../../platform/index.ts'
import type { Change, WorkspaceHandle } from './index.ts'
import { LIMITS } from './limits.ts'

const encoder = new TextEncoder()

export const STREAM_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  'x-accel-buffering': 'no',
}

export function changeStream(
  ws: Pick<WorkspaceHandle, 'changesSince' | 'missedSince' | 'subscribe'>,
  accountId: AccountId,
  after: number,
  signals: { shutdown: AbortSignal; request?: AbortSignal; closed?: () => void },
  log: Log,
  person?: AccountId,
): ReadableStream<Uint8Array> {
  let cursor = after
  let closed = false
  let reading = false
  let again = false
  let ready = false
  let heartbeat: NodeJS.Timeout | undefined
  let unsubscribe: (() => void) | undefined
  const finish = { close: () => {}, pull: () => {} }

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
        finish.pull()
        try {
          controller.close()
        } catch {}
      }
      finish.close = close
      const sendAll = async (changes: readonly Change[]) => {
        for (const change of changes) send(`id: ${change.seq}\nevent: change\ndata: ${JSON.stringify(change)}\n\n`)
        if (closed || !changes.length || (controller.desiredSize ?? 1) > 0) return
        await new Promise<void>(resolve => {
          finish.pull = resolve
        })
      }
      const resync = () => {
        send('event: resync\ndata: {}\n\n')
        close()
      }

      const pump = async (): Promise<void> => {
        if (reading) {
          again = true
          return
        }
        reading = true
        try {
          do {
            again = false
            if (closed) return
            if (ready) {
              for (;;) {
                const page = await ws.changesSince(accountId, cursor, { person })
                if (closed) return
                if (page.resync) return resync()
                await sendAll(page.changes)
                if (closed) return
                cursor = page.seq
                if (!page.more) break
              }
            } else {
              const missed = await ws.missedSince(accountId, cursor, { person })
              if (closed) return
              if (missed.resync) return resync()
              for (const read of missed.pages) {
                const changes = await read()
                if (closed) return
                await sendAll(changes)
                if (closed) return
                cursor = changes.at(-1)?.seq ?? cursor
              }
              cursor = missed.seq
              ready = true
              send(`event: ready\ndata: ${JSON.stringify({ seq: missed.visibleSeq })}\n\n`)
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
    pull() {
      finish.pull()
    },
    cancel() {
      finish.close()
    },
  }, new ByteLengthQueuingStrategy({ highWaterMark: LIMITS.streamBytesAhead }))
}
