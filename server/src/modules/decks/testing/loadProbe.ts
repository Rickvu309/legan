import '../confined.ts'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { isMainThread, parentPort, Worker } from 'node:worker_threads'

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? String(error)

const database = () => import('node:sqlite').then(() => 'loaded', codeOf)

async function painter(): Promise<unknown> {
  try {
    const child = fork(fileURLToPath(import.meta.url), ['painter'], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
    const [found] = await Promise.race([once(child, 'message'), once(child, 'exit')])
    child.kill()
    return found
  } catch (error) {
    return codeOf(error)
  }
}

if (process.argv[2] === 'painter') process.send?.(await database())
else if (isMainThread) {
  const thread = new Worker(new URL(import.meta.url))
  const [found] = await once(thread, 'message')
  process.send?.({ process: { database: await database(), painter: await painter() }, thread: found })
} else parentPort?.postMessage({ database: await database(), painter: await painter() }, [])
