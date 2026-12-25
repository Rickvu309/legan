import { ApiError } from '../../../lib/remote/index.ts'

type Sending = {
  newId: () => string
  signal: AbortSignal
  onLost: () => void
  wait?: (tries: number, signal: AbortSignal) => Promise<void>
}

const FIRST_MS = 2000
const LONGEST_MS = 15_000

const untilOnlineOrLater = (tries: number, signal: AbortSignal): Promise<void> => new Promise(resolve => {
  const done = () => {
    clearTimeout(timer)
    window.removeEventListener('online', done)
    signal.removeEventListener('abort', done)
    resolve()
  }
  const timer = setTimeout(done, Math.min(FIRST_MS * 2 ** tries, LONGEST_MS))
  window.addEventListener('online', done)
  signal.addEventListener('abort', done)
})

export async function sendUntilAnswered<T>(call: (requestId: string) => Promise<T>, { newId, signal, onLost, wait = untilOnlineOrLater }: Sending): Promise<T> {
  const requestId = newId()
  for (let tries = 0; ; tries++) {
    try {
      return await call(requestId)
    } catch (error) {
      if (!(error instanceof ApiError) || !error.forNow) throw error
      signal.throwIfAborted()
      onLost()
      await wait(tries, signal)
      signal.throwIfAborted()
    }
  }
}
