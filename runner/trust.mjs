import { createPublicKey, verify } from 'node:crypto'
import { isVersion } from './restart.mjs'
import pkg from './package.json' with { type: 'json' }

const pins = pkg.runnerKeys ?? []
export const pinned = pins.length > 0

export function verifyList(bytes, envelope, version, trusted = pins) {
  const message = Buffer.concat([Buffer.from('legan-runner-list-v1\n'), bytes])
  const { signatures } = JSON.parse(envelope)
  if (!Array.isArray(signatures) || !trusted.some(({ key, spki }) => {
    const publicKey = createPublicKey({ key: Buffer.from(spki, 'base64'), format: 'der', type: 'spki' })
    return publicKey.asymmetricKeyType === 'ed25519' && signatures.some(entry =>
      entry?.key === key && typeof entry.signature === 'string' && /^[A-Za-z0-9+/]{86}==$/.test(entry.signature) &&
      verify(null, message, publicKey, Buffer.from(entry.signature, 'base64')))
  })) throw new Error('The release could not be confirmed.')
  const list = JSON.parse(bytes)
  if (list.format !== 1) throw new Error('unsupported format')
  if (!isVersion(version) || list.version !== version || !isVersion(list.node?.version) ||
      !Array.isArray(list.files)) throw new Error('Unexpected release list.')
  const names = new Set()
  for (const { path, size, sha256 } of list.files) {
    if (typeof path !== 'string' || (path !== 'package.json' && !/^[\w-]+\.mjs$/.test(path)) ||
        /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(path) || names.has(path.toLowerCase()) ||
        !Number.isSafeInteger(size) || size < 0 || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) {
      throw new Error('Unexpected release file.')
    }
    names.add(path.toLowerCase())
  }
  if (!names.has('package.json') || !list.files.some(file => file.path === 'cli.mjs')) throw new Error('Incomplete release.')
  const platforms = new Set()
  if (!Array.isArray(list.node.files) || !list.node.files.length) throw new Error('Incomplete runtime list.')
  for (const { platform, path, sha256 } of list.node.files) {
    if (typeof platform !== 'string' || !/^[a-z0-9]+-[a-z0-9]+$/.test(platform) || platforms.has(platform) ||
        typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('Unexpected runtime entry.')
    const expected = platform.startsWith('win-') ? `${platform}/node.exe` : `node-v${list.node.version}-${platform}.tar.gz`
    if (path !== expected) throw new Error('Unexpected runtime file.')
    platforms.add(platform)
  }
  return list
}
