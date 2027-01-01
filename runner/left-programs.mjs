const left = new Map()

export function leave(command, ended) {
  const some = left.get(command) ?? new Set()
  left.set(command, some.add(ended))
  void ended.finally(() => some.delete(ended))
}

export const leftEnded = command => Promise.all(left.get(command) ?? [])

const STOPPED = { failed: true, stdout: '', stderr: '' }

export async function untilStopped(command, signal, start) {
  if (signal?.aborted) return STOPPED
  const ended = start()
  if (!signal) return ended
  const stop = Promise.withResolvers()
  const tell = () => stop.resolve(STOPPED)
  signal.addEventListener('abort', tell, { once: true })
  const first = await Promise.race([ended, stop.promise])
  signal.removeEventListener('abort', tell)
  if (first === STOPPED) leave(command, ended)
  return first
}
