const encoder = new TextEncoder()

export const POLL_BEAT_HEADER = 'x-legan-poll-beat'
export const POLL_STREAM_HEADERS = {
  'content-type': 'application/json',
  'cache-control': 'no-cache, no-transform',
  'x-accel-buffering': 'no',
}

export async function within<T>(answer: Promise<T>, ms: number): Promise<{ value: T } | null> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([answer.then(value => ({ value })), new Promise<null>(resolve => (timer = setTimeout(() => resolve(null), ms)))])
  } finally {
    clearTimeout(timer)
  }
}

export function beatUntil(answer: Promise<unknown>, beatMs: number, left: () => void): ReadableStream<Uint8Array> {
  let timer: NodeJS.Timeout | undefined
  let open = true
  const end = () => {
    open = false
    clearInterval(timer)
  }
  const finish = async (controller: ReadableStreamDefaultController<Uint8Array>) => {
    try {
      const value = await answer
      if (!open) return
      end()
      controller.enqueue(encoder.encode(JSON.stringify(value)))
      controller.close()
    } catch (error) {
      if (!open) return
      end()
      controller.error(error)
    }
  }
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const beat = () => controller.enqueue(encoder.encode(' '))
      beat()
      timer = setInterval(beat, beatMs)
      void finish(controller)
    },
    cancel() {
      end()
      left()
    },
  })
}
