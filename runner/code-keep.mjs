import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { ProxyFailure } from './proxy-wire.mjs'

const LOCK_TRIES = 100
export const TAKEN_PARTS = 'tmp_legan_'
const TAKEN = new Set(['EEXIST', 'EPERM'])

export const linesOf = async file => (await readFile(file, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error })).split('\n').filter(Boolean)

async function locked(file, signal) {
  for (let left = LOCK_TRIES; ; left--) {
    try {
      return await open(file, 'wx')
    } catch (error) {
      if (!TAKEN.has(error.code)) throw error
      if (!left) throw new ProxyFailure('shallow_locked', 'The file .git/shallow.lock blocks the repository, so the code of the earlier build couldn’t be kept. Another Git command is using it, or one was stopped and left it behind.', { cause: error })
      await sleep(100, undefined, { signal })
    }
  }
}

async function write(file, content) {
  try {
    await file.writeFile(content)
    await file.sync()
  } finally {
    await file.close()
  }
}

async function addLine(shallow, start, signal) {
  const lock = `${shallow}.lock`
  const file = await locked(lock, signal)
  try {
    await write(file, [...new Set([...await linesOf(shallow), start])].map(line => `${line}\n`).join(''))
    await rename(lock, shallow)
  } catch (error) {
    await rm(lock, { force: true }).catch(() => {})
    throw error
  }
}

export async function keepFiles(from, { objects, shallow, start = null, signal }) {
  const into = join(objects, 'pack')
  const ready = []
  const moved = []
  try {
    await mkdir(into, { recursive: true })
    const names = (await readdir(from)).sort((a, b) => a.endsWith('.idx') - b.endsWith('.idx'))
    for (const name of names.filter(name => !existsSync(join(into, name)))) {
      const part = join(into, `${TAKEN_PARTS}${randomUUID()}`)
      const file = await open(part, 'wx', 0o444)
      ready.push([part, join(into, name)])
      await write(file, createReadStream(join(from, name), { signal }))
    }
    signal?.throwIfAborted()
    while (ready.length) {
      const [part, to] = ready[0]
      await rename(part, to)
      moved.unshift(to)
      ready.shift()
    }
    if (start) await addLine(shallow, start, signal)
  } catch (error) {
    for (const file of [...moved, ...ready.map(([part]) => part)]) await rm(file, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
    throw error
  }
}
