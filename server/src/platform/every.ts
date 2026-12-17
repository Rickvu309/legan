export type Every = (ms: number, job: () => void) => void

export function intervals(shutdown: AbortSignal): Every {
  return (ms, job) => {
    const timer = setInterval(job, ms)
    timer.unref()
    shutdown.addEventListener('abort', () => clearInterval(timer), { once: true })
  }
}
