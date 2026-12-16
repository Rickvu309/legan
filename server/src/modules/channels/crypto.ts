import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'

export function base32Token(): string {
  const bytes = randomBytes(10)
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

export const linkCode = (): string => randomBytes(16).toString('base64url')

export const sha256 = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex')

export function sameSecret(given: string | undefined, want: string): boolean {
  return timingSafeEqual(createHash('sha256').update(given ?? '').digest(), createHash('sha256').update(want).digest())
}
