import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'

export function base32Token(size = 10): string {
  const bytes = randomBytes(size)
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  return out
}

export const sha256 = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex')

export function sameSecret(given: string | undefined, want: string): boolean {
  return timingSafeEqual(createHash('sha256').update(given ?? '').digest(), createHash('sha256').update(want).digest())
}

export function matchesHash(given: string | undefined, wantHex: string): boolean {
  const want = Buffer.from(wantHex, 'hex')
  const got = createHash('sha256').update(given ?? '').digest()
  return want.byteLength === got.byteLength && timingSafeEqual(got, want)
}

export const randomSecret = (bytes: number): string => randomBytes(bytes).toString('base64url')

export const TOKEN_KEY_VERSION = 1
const IV_BYTES = 12
const TAG_BYTES = 16

export function seal(key: Uint8Array, plain: string, context: string): Buffer {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(context, 'utf8'))
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body])
}

export function unseal(key: Uint8Array, sealed: Uint8Array, context: string): string {
  const all = Buffer.from(sealed)
  const decipher = createDecipheriv('aes-256-gcm', key, all.subarray(0, IV_BYTES))
  decipher.setAAD(Buffer.from(context, 'utf8'))
  decipher.setAuthTag(all.subarray(IV_BYTES, IV_BYTES + TAG_BYTES))
  return Buffer.concat([decipher.update(all.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8')
}

export const hookSecret = (key: Uint8Array, hookId: string): string => createHmac('sha256', key).update(`telegram-hook:${hookId}`).digest('base64url')

export function startCode(key: Uint8Array, hookId: string): string {
  return createHmac('sha256', key).update(`telegram-start:${hookId}`).digest().subarray(0, 16).toString('base64url')
}
