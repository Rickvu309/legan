import { fork, type ChildProcess } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = import.meta.dirname
const PACKAGE = realpathSync(resolve(dirname(fileURLToPath(import.meta.resolve('legan-deck-engine'))), '../..'))
const MODULES = PACKAGE.slice(0, PACKAGE.lastIndexOf(`${sep}node_modules${sep}`) + `${sep}node_modules`.length)
const READABLE = [HERE, PACKAGE, join(MODULES, '@napi-rs'), join(dirname(MODULES), 'package.json')]
const V8_THREADS = 2
const IO_THREADS = 2

export type Allowed = { heapMb: number; programs: boolean }

const sandboxFlags = ({ heapMb, programs }: Allowed): string[] => [
  `--max-old-space-size=${heapMb}`,
  `--v8-pool-size=${V8_THREADS}`,
  '--permission',
  ...READABLE.map(path => `--allow-fs-read=${path}`),
  ...(programs ? ['--allow-child-process'] : []),
  '--allow-worker',
  '--allow-addons',
  '--no-experimental-sqlite',
]

export const startConfined = (file: string, args: readonly string[], allowed: Allowed): ChildProcess =>
  fork(file, args, { cwd: HERE, detached: true, env: { UV_THREADPOOL_SIZE: String(IO_THREADS) }, execArgv: sandboxFlags(allowed), serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })

const childrenOf = async (pid: number): Promise<number[]> => {
  const listed = await readFile(`/proc/${pid}/task/${pid}/children`, 'utf8').catch(() => '')
  const own = listed.trim().split(' ').filter(Boolean).map(Number)
  return [...own, ...(await Promise.all(own.map(childrenOf))).flat()]
}

async function memoryOf(pid: number): Promise<number> {
  const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(() => '')
  const kb = (name: string) => Number(new RegExp(`${name}:\\s+(\\d+)`).exec(status)?.[1] ?? 0)
  return kb('RssAnon') + kb('RssShmem')
}

export async function groupMemoryMb(pid: number): Promise<number> {
  const each = await Promise.all([pid, ...(await childrenOf(pid))].map(memoryOf))
  return Math.round(each.reduce((sum, kb) => sum + kb, 0) / 1024)
}

export function killGroup(pid: number | undefined): void {
  if (!pid) return
  try {
    process.kill(-pid, 'SIGKILL')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
  }
}
