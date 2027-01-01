import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CLOUDFLARE } from './budget.mjs'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')

export function releaseStore(env, component, send = fetch) {
  const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account, LEGAN_RELEASES: folder } = env
  if (!token || !account || !folder) throw new Error('Missing Cloudflare credentials or release directory')
  const base = `${CLOUDFLARE}/accounts/${account}/r2/buckets/legan-production-releases/objects/${component}`
  const archive = join(folder, '..', component + '.tgz')
  async function request(key, body) {
    const method = body ? 'PUT' : 'GET'
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/octet-stream' }
    const result = await send(base + '-' + key, { method, headers, body, signal: AbortSignal.timeout(120_000) })
    if (result.status === 404 && method === 'GET' && key === 'state') return null
    if (!result.ok) throw new Error(`R2 ${method} ${key} failed with ${result.status}`)
    return result
  }
  return {
    async state() {
      const result = await request('state')
      if (!result) return { paused: true }
      const state = await result.json()
      if (typeof state.paused !== 'boolean') throw new Error('Invalid production state')
      return state
    },
    write: state => request('state', JSON.stringify(state)),
    async restore(hash, slot) {
      mkdirSync(folder, { recursive: true })
      if (!hash) return
      const result = await request('assets-' + slot)
      const bytes = Buffer.from(await result.arrayBuffer())
      if (digest(bytes) !== hash) throw new Error('Release archive checksum mismatch')
      writeFileSync(archive, bytes)
      execFileSync('tar', ['-xzf', archive, '--no-same-owner', '-C', folder])
    },
    async save(slot) {
      execFileSync('tar', ['-czf', archive, '-C', folder, '.'])
      const bytes = readFileSync(archive)
      await request('assets-' + slot, bytes)
      return digest(bytes)
    },
  }
}
