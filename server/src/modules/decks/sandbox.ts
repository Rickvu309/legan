import { fork, type ChildProcess } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = import.meta.dirname
const PACKAGE = realpathSync(resolve(dirname(fileURLToPath(import.meta.resolve('legan-deck-engine'))), '../..'))
const MODULES = PACKAGE.slice(0, PACKAGE.lastIndexOf(`${sep}node_modules${sep}`) + `${sep}node_modules`.length)
const READABLE = [HERE, PACKAGE, join(MODULES, '@napi-rs'), join(dirname(MODULES), 'package.json')]
export const PAINTER = join(PACKAGE, 'dist/server/picture-child.js')
const CONFINED = new URL('./confined.ts', import.meta.url).href
const V8_THREADS = 2
const IO_THREADS = 2

export type Allowed = { heapMb: number; threads: boolean; first?: string }

const sandboxFlags = ({ heapMb, threads, first }: Allowed): string[] => [
  `--max-old-space-size=${heapMb}`,
  `--v8-pool-size=${V8_THREADS}`,
  '--permission',
  ...READABLE.map(path => `--allow-fs-read=${path}`),
  ...(threads ? ['--allow-worker'] : []),
  '--allow-addons',
  '--no-experimental-sqlite',
  `--import=${CONFINED}`,
  ...(first ? [`--import=${first}`] : []),
]

export const startConfined = (file: string, args: readonly string[], allowed: Allowed): ChildProcess =>
  fork(file, args, { cwd: HERE, detached: true, env: { UV_THREADPOOL_SIZE: String(IO_THREADS) }, execArgv: sandboxFlags(allowed), serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })

async function memoryOf(pid: number): Promise<number> {
  const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(() => '')
  const kb = (name: string) => Number(new RegExp(`${name}:\\s+(\\d+)`).exec(status)?.[1] ?? 0)
  return kb('RssAnon') + kb('RssShmem')
}

export async function memoryMb(pids: readonly (number | undefined)[]): Promise<number> {
  const each = await Promise.all(pids.map(pid => (pid ? memoryOf(pid) : 0)))
  return Math.round(each.reduce((sum, kb) => sum + kb, 0) / 1024)
}

export const stopped = (child: ChildProcess): Promise<void> =>
  new Promise(done => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return done()
    child.once('exit', () => done())
    child.kill('SIGKILL')
  })
