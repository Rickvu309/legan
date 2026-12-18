import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { chmod, lstat, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'

export const CHANNEL_FILE = /^channels\/[a-z]+\/([0-9a-f]{64})\.[a-z]+$/

export async function sha256(file) {
  const hash = createHash('sha256')
  let size = 0
  await pipeline(createReadStream(file), async function* (chunks) {
    for await (const chunk of chunks) {
      hash.update(chunk)
      size += chunk.length
    }
  })
  return { sha256: hash.digest('hex'), size }
}

export async function walk(root, prefix = '') {
  const found = []
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const key = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) found.push(...await walk(root, key))
    else if (entry.isFile()) found.push(key)
  }
  return found.sort()
}

export async function sizeOf(path) {
  const stat = await lstat(path)
  if (!stat.isDirectory()) return stat.isFile() ? stat.size : 0
  let total = 0
  for (const entry of await readdir(path)) total += await sizeOf(join(path, entry))
  return total
}

export async function ownerOnly(path) {
  const stat = await lstat(path)
  if (stat.isSymbolicLink()) return
  if (!stat.isDirectory()) return chmod(path, 0o600)
  await chmod(path, 0o700)
  for (const entry of await readdir(path)) await ownerOnly(join(path, entry))
}

export function bytes(n) {
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB']
  let value = n
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit++
  }
  return unit === 0 ? `${n} bytes` : `${value.toFixed(1)} ${units[unit]}`
}

export const stamp = (date = new Date()) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')

export const manifestPath = folder => `${folder.replace(/\/+$/, '')}.manifest.json`

export async function writeManifest(folder, manifest) {
  await writeFile(manifestPath(folder), `${JSON.stringify(manifest, null, 1)}\n`, { mode: 0o600 })
}

export async function readManifest(folder) {
  const manifest = JSON.parse(await readFile(manifestPath(folder), 'utf8'))
  if (manifest.version !== 1 || !Array.isArray(manifest.entries)) throw new Error('unknown manifest version')
  return manifest
}

export async function checkCopy(root, entries) {
  const present = new Set(await walk(root))
  const result = { checked: 0, matched: 0, missing: 0, wrong: 0, unlisted: 0 }
  for (const entry of entries) {
    result.checked++
    if (!present.has(entry.key)) {
      result.missing++
      continue
    }
    present.delete(entry.key)
    const got = await sha256(join(root, entry.key))
    if (got.sha256 === entry.sha256 && got.size === entry.size) result.matched++
    else result.wrong++
  }
  result.unlisted = present.size
  return result
}

export function copyRoot(folder, manifest) {
  return manifest.root === '.' ? folder : join(folder, manifest.root)
}
