import { once } from 'node:events'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { hear, send } from '../channel.ts'

const tried = (work: () => unknown): string => {
  try {
    work()
    return 'allowed'
  } catch (error) {
    return (error as NodeJS.ErrnoException).code ?? String(error)
  }
}

const reads = (serverFile: string) => ({
  ownCode: tried(() => readFileSync('look.ts')),
  engine: tried(() => readFileSync(fileURLToPath(import.meta.resolve('legan-deck-engine')))),
  server: tried(() => readFileSync(serverFile)),
  fromTheServersFolder: tried(() => readFileSync('src/main.ts')),
  upFromItsOwn: tried(() => readFileSync('../../main.ts')),
  listed: tried(() => readdirSync('../..')),
})

if (isMainThread) {
  const serverFile = process.argv[2] ?? ''
  const thread = new Worker(new URL(import.meta.url), { workerData: serverFile })
  const result = Promise.race([
    once(thread, 'message', { signal: AbortSignal.timeout(10_000) }).catch(error => {
      throw new Error('Failed while waiting for the probe thread to report its file reads', { cause: error })
    }),
    once(thread, 'exit').then(([code]) => { throw new Error(`The probe thread exited with ${code} before reporting its file reads`) }),
  ]).finally(() => { void thread.terminate() })
  const [found] = await result
  hear(() => {})
  send({ folder: process.cwd(), process: reads(serverFile), thread: found })
} else parentPort?.postMessage(reads(workerData as string), [])
