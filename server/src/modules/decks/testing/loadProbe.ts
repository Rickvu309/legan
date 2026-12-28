import { once } from 'node:events'
import { isMainThread, parentPort, Worker } from 'node:worker_threads'
import { hear, send } from '../channel.ts'

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? String(error)

const found = async () => ({
  database: await import('node:sqlite').then(() => 'loaded', codeOf),
  programs: process.permission?.has('child') ?? true,
})

async function inThread(): Promise<unknown> {
  try {
    const thread = new Worker(new URL(import.meta.url))
    const result = Promise.race([
      once(thread, 'message', { signal: AbortSignal.timeout(10_000) }).catch(error => {
        throw new Error('Failed while waiting for the probe thread to report its load permissions', { cause: error })
      }),
      once(thread, 'exit').then(([code]) => { throw new Error(`The probe thread exited with ${code} before reporting its load permissions`) }),
    ]).finally(() => { void thread.terminate() })
    return (await result)[0]
  } catch (error) {
    return codeOf(error)
  }
}

if (isMainThread) {
  const both = { process: await found(), thread: await inThread() }
  if (process.send) process.send(both)
  else {
    hear(() => {})
    send(both)
  }
} else parentPort?.postMessage(await found(), [])
