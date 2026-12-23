import { createHash, randomBytes } from 'node:crypto'

const TOKEN = /^[A-Za-z0-9_-]{43}$/

export const COOKIE_SECONDS: number = 400 * 24 * 60 * 60
export const sha256 = (value: string): Buffer => createHash('sha256').update(value).digest()
export const newToken = (): string => randomBytes(32).toString('base64url')
export const asToken = (value: string | undefined): string | null => (value && TOKEN.test(value) ? value : null)
