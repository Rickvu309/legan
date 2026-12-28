import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { isVersion } from '../../runner/restart.mjs'
import { verifyList } from '../../runner/trust.mjs'
import { storeOf } from './carry.mjs'

async function asset(version, name, limit) {
  const url = 'https://github.com/Rickvu309/legan/releases/download/runner-' + version + '/' + name
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw new Error(response.status === 404 ? 'not found' : 'download failed')
  const chunks = []
  for await (const chunk of response.body) {
    limit -= chunk.length
    if (limit < 0) throw new Error('file too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export async function siteList(directory, version, pins, env, args) {
  if (args.length !== 1 || args[0] !== '--preview') await provideList(directory, version, pins, env)
}

export async function provideList(directory, version, pins, env, dryRun = false, prepare) {
  if (!pins?.length) return
  const store = storeOf(env)
  if (!isAbsolute(store) || !isVersion(version)) throw new Error('Use an absolute release store and a numbered runner.')
  const cache = join(store, 'runner', version)
  const list = join(cache, 'list.json')
  const signature = join(cache, 'signature.json')
  let reason = 'download failed'
  let checked
  const confirm = (bytes, envelope) => ({ bytes, envelope, format: verifyList(bytes, envelope, version, pins).format })
  if (existsSync(list) && existsSync(signature)) {
    try { checked = confirm(readFileSync(list), readFileSync(signature)) } catch {}
  }
  try {
    const cached = Boolean(checked)
    if (!cached) {
      const data = await asset(version, 'list.json', 1048576)
      const proof = await asset(version, 'signature.json', 16384)
      reason = 'invalid signature or list'
      checked = confirm(data, proof)
    }
    const { bytes, envelope, format } = checked
    reason = 'could not build the target'
    prepare?.(format)
    reason = 'different build'
    if (!bytes.equals(readFileSync(join(directory, 'list.json')))) throw new Error('Different build')
    if (dryRun) return
    reason = 'could not save files'
    if (!cached) {
      mkdirSync(cache, { recursive: true })
      for (const [file, data] of [[list, bytes], [signature, envelope]]) {
        const half = file + '.' + process.pid + '.half'
        writeFileSync(half, data)
        renameSync(half, file)
      }
    }
    writeFileSync(join(directory, 'signature.json'), envelope)
  } catch (error) {
    if (['not found', 'file too large', 'unsupported format'].includes(error.message)) reason = error.message
    throw new Error(`Couldn’t verify runner ${version} (${reason}). Put the matching list.json and signature.json from the GitHub release in ${cache} and try again.`, { cause: error })
  }
}
