import { ApiError } from '../../../lib/remote/index.ts'

type Sending = {
  newId: () => string
  signal: AbortSignal
  onWaiting: (step: 'saving' | 'asking') => void
  save?: (() => Promise<unknown>) | undefined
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

const unlessForNow = (error: unknown): void => {
  if (!(error instanceof ApiError) || !error.forNow) throw error
}

const unlessRefused = (error: unknown): void => {
  if (error instanceof ApiError && !error.forNow) throw error
}

export async function sendUntilAnswered<T extends object>(call: (requestId: string) => Promise<T>, { newId, signal, onWaiting, save, wait = untilOnlineOrLater }: Sending): Promise<T> {
  const requestId = newId()
  let step: 'saving' | 'asking' = save ? 'saving' : 'asking'
  for (let tries = 0; ; tries++) {
    try {
      if (step === 'saving') {
        await save?.()
        signal.throwIfAborted()
      }
      step = 'asking'
      const answer: T | null | undefined = await call(requestId)
      if (answer) return answer
    } catch (error) {
      if (step === 'saving') unlessForNow(error)
      else unlessRefused(error)
    }
    onWaiting(step)
    signal.throwIfAborted()
    await wait(tries, signal)
    signal.throwIfAborted()
  }
}
