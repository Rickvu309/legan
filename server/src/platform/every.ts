import type { Log } from './log.ts'

export type Every = (ms: number, job: () => unknown, options?: { atOnce?: boolean }) => void

export function intervals(shutdown: AbortSignal, log: Log): Every {
  return (ms, job, { atOnce = false } = {}) => {
    if (shutdown.aborted) return
    const failed = (error: unknown) => log.error('every.job_failed', { everyMs: ms, error })
    const run = () => {
      if (shutdown.aborted) return
      try {
        const result = job()
        if (result instanceof Promise) result.catch(failed)
      } catch (error) {
        failed(error)
      }
    }
    if (atOnce) setImmediate(run)
    const timer = setInterval(run, ms)
    timer.unref()
    shutdown.addEventListener('abort', () => clearInterval(timer), { once: true })
  }
}
