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
  const [found] = (await once(thread, 'message')) as [ReturnType<typeof reads>]
  hear(() => {})
  send({ folder: process.cwd(), process: reads(serverFile), thread: found })
} else parentPort?.postMessage(reads(workerData as string), [])
