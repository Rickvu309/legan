import childProcess from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import workerThreads, { type Worker, type WorkerOptions } from 'node:worker_threads'

const module = process.getBuiltinModule('node:module')
const LIMIT = 'ERR_DECK_LIMIT'
const refuse = (words: string) =>
  function refused(): never {
    throw Object.assign(new Error(words), { code: LIMIT })
  }
const noNetwork = refuse('The deck engine has no network.')
const noProgram = refuse('The deck engine starts no programs.')
const noSignal = refuse('The deck engine signals no other process.')
const noHooks = refuse('The deck engine keeps the way its modules load.')
const ownOptions = 'A thread of the deck engine starts from a file and has no options of its own.'

export const threads = { refused: (_words: string): void => {} }

net.Socket.prototype.connect = noNetwork
Object.assign(globalThis, { fetch: noNetwork, WebSocket: noNetwork })

Object.assign(childProcess, { exec: noProgram, execFile: noProgram, execFileSync: noProgram, execSync: noProgram, fork: noProgram, spawn: noProgram, spawnSync: noProgram })

const { pid } = process
const { _kill: signal } = process as unknown as { _kill: (to: number, name: number) => number }
Object.assign(process, { _kill: (to: number, name: number) => (to === pid ? signal(pid, name) : noSignal()), _debugProcess: noSignal })
Object.assign(os, { setPriority: noSignal })

const { realpathSync } = fs
Object.assign(fs, {
  realpathSync(path: string) {
    try {
      return realpathSync(path)
    } catch {
      return path
    }
  },
})

const Thread = workerThreads.Worker
const THREAD_MAY = { __proto__: null, workerData: true, transferList: true }
function startThread(file: string | URL, options: WorkerOptions = {}): Worker {
  for (const name in options) {
    if (name in THREAD_MAY) continue
    threads.refused(ownOptions)
    refuse(ownOptions)()
  }
  const thread = new Thread(file, { __proto__: null, workerData: options.workerData as unknown, transferList: options.transferList } as WorkerOptions)
  thread.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === LIMIT) threads.refused(error.message)
  })
  return thread
}
startThread.prototype = Thread.prototype
Object.assign(Thread.prototype, { constructor: startThread })
Object.assign(workerThreads, { Worker: startThread })

const MODULES = {
  __proto__: null,
  'node:async_hooks': true,
  'node:child_process': true,
  'node:crypto': true,
  'node:events': true,
  'node:fs': true,
  'node:fs/promises': true,
  'node:module': true,
  'node:os': true,
  'node:path': true,
  'node:stream': true,
  'node:url': true,
  'node:util': true,
  'node:v8': true,
  'node:vm': true,
  'node:worker_threads': true,
}
const allowModule = (url: string) => url in MODULES || refuse(`The deck engine does not load ${url}.`)()

module.registerHooks({
  resolve(name, context, next) {
    const found = next(name, context)
    if (found.url[0] !== 'f') allowModule(found.url)
    return found
  },
})
const builtin = process.getBuiltinModule
Object.assign(process, {
  getBuiltinModule(name: string) {
    const url = `node:${name}` in MODULES ? `node:${name}` : `${name}`
    allowModule(url)
    return builtin(url)
  },
})
Object.assign(module, { register: noHooks, registerHooks: noHooks })
module.syncBuiltinESMExports()
