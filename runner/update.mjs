import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkServer } from './api.mjs'

const VERSION = /^\d+\.\d+\.\d+$/
const FILE = /^[\w-]+\.(mjs|json)$/
const TIMEOUT = 60000

export function newer(a, b) {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

export function installed(home) {
  const current = join(home.home, 'runner', 'current')
  try {
    return lstatSync(current).isSymbolicLink()
  } catch {
    return false
  }
}

export function downloadsOf(home, config) {
  const file = join(home.home, 'downloads')
  const saved = existsSync(file) ? readFileSync(file, 'utf8').trim() : ''
  return checkServer(saved || config.server)
}

async function get(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT), redirect: 'error' })
  if (!res.ok) throw new Error(`${url} answered ${res.status}.`)
  return Buffer.from(await res.arrayBuffer())
}

export async function stageUpdate({ home, origin, version, nodeVersion = process.versions.node }) {
  const manifest = JSON.parse((await get(`${origin}/runner/manifest.json`)).toString('utf8'))
  if (!VERSION.test(manifest?.version ?? '') || !newer(manifest.version, version)) return { state: 'current' }
  if (manifest.node?.version !== nodeVersion) return { state: 'needs-installer', version: manifest.version }
  const files = Array.isArray(manifest.files) ? manifest.files : []
  if (!files.length || !files.every(f => FILE.test(f?.path ?? '') && /^[0-9a-f]{64}$/.test(f?.sha256 ?? ''))) throw new Error('The runner manifest lists files Legan does not expect.')
  const root = join(home.home, 'runner')
  const target = join(root, manifest.version)
  const part = `${target}.part`
  rmSync(part, { recursive: true, force: true })
  mkdirSync(part, { recursive: true, mode: 0o700 })
  for (const { path, sha256 } of files) {
    const bytes = await get(`${origin}/runner/${manifest.version}/${path}`)
    if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
      rmSync(part, { recursive: true, force: true })
      throw new Error(`The download of ${path} did not match the runner manifest.`)
    }
    writeFileSync(join(part, path), bytes, { mode: 0o600 })
  }
  rmSync(target, { recursive: true, force: true })
  renameSync(part, target)
  return { state: 'staged', version: manifest.version, dir: target }
}

export function switchTo(home, dir) {
  const current = join(home.home, 'runner', 'current')
  const next = `${current}.${process.pid}.tmp`
  rmSync(next, { force: true })
  symlinkSync(dir, next, 'junction')
  if (process.platform === 'win32') rmdirSync(current)
  renameSync(next, current)
}
