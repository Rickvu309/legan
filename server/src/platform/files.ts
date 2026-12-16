import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export type StoredFile = { size: number; sha256: string }

// Bytes by key. The disk adapter serves tests and local runs; an S3 adapter will serve the deployed backend.
export type FileStore = {
  put(key: string, body: Uint8Array | Readable): Promise<StoredFile>
  // The stream fails with code ENOENT when no file has this key.
  open(key: string): Readable
  remove(key: string): Promise<void>
}

const KEY = /^[A-Za-z0-9][A-Za-z0-9_.-]*(\/[A-Za-z0-9][A-Za-z0-9_.-]*)*$/

export function diskFileStore(root: string): FileStore {
  const base = resolve(root)
  const path = (key: string) => {
    const full = join(base, key)
    if (!KEY.test(key) || !full.startsWith(base + sep)) throw new Error(`Invalid file key ${JSON.stringify(key)}`)
    return full
  }
  return {
    async put(key, body) {
      const target = path(key)
      await mkdir(dirname(target), { recursive: true })
      const partial = `${target}.partial-${process.pid}-${Date.now()}`
      const hash = createHash('sha256')
      let size = 0
      const count = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          hash.update(chunk)
          size += chunk.length
          done(null, chunk)
        },
      })
      try {
        await pipeline(body instanceof Readable ? body : Readable.from([body]), count, createWriteStream(partial))
        await rename(partial, target)
      } catch (error) {
        await rm(partial, { force: true })
        throw error
      }
      return { size, sha256: hash.digest('hex') }
    },
    open: key => createReadStream(path(key)),
    remove: key => rm(path(key), { force: true }),
  }
}
