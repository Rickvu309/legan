import '../confined.ts'
import { once } from 'node:events'
import { isMainThread, parentPort, Worker } from 'node:worker_threads'

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? String(error)

const found = async () => ({
  database: await import('node:sqlite').then(() => 'loaded', codeOf),
  programs: process.permission?.has('child') ?? true,
})

async function inThread(): Promise<unknown> {
  try {
    return (await once(new Worker(new URL(import.meta.url)), 'message'))[0]
  } catch (error) {
    return codeOf(error)
  }
}

if (isMainThread) process.send?.({ process: await found(), thread: await inThread() })
else parentPort?.postMessage(await found(), [])
