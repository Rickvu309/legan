import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const LOCK_TRIES = 100
const TAKEN = new Set(['EEXIST', 'EPERM'])

export const linesOf = async file => (await readFile(file, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error })).split('\n').filter(Boolean)

async function locked(file, signal) {
  for (let left = LOCK_TRIES; ; left--) {
    try {
      return await open(file, 'wx')
    } catch (error) {
      if (!TAKEN.has(error.code) || !left) throw error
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

export async function keepFiles(from, { objects, shallow, start = null, signal }) {
  const into = join(objects, 'pack')
  const ready = []
  const moved = []
  try {
    await mkdir(into, { recursive: true })
    const names = (await readdir(from)).sort((a, b) => a.endsWith('.idx') - b.endsWith('.idx'))
    for (const name of names.filter(name => !existsSync(join(into, name)))) {
      const part = join(into, `tmp_legan_${randomUUID()}`)
      const file = await open(part, 'wx', 0o444)
      ready.push([part, join(into, name)])
      await write(file, createReadStream(join(from, name), { signal }))
    }
    if (start) {
      const lock = `${shallow}.lock`
      const file = await locked(lock, signal)
      ready.push([lock, shallow])
      await write(file, [...new Set([...await linesOf(shallow), start])].map(line => `${line}\n`).join(''))
    }
    signal?.throwIfAborted()
    while (ready.length) {
      const [part, to] = ready[0]
      await rename(part, to)
      if (to !== shallow) moved.unshift(to)
      ready.shift()
    }
  } catch (error) {
    for (const file of [...moved, ...ready.map(([part]) => part)]) await rm(file, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
    throw error
  }
}
