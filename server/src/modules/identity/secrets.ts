import { createHash, createHmac, randomBytes } from 'node:crypto'

const TOKEN = /^[A-Za-z0-9_-]{43}$/

export const PAGE_REPEATS_MS: number = 60_000
export const PAGE_FORGET_EVERY_MS: number = 30_000
export const COOKIE_SECONDS: number = 400 * 24 * 60 * 60
export const sha256 = (value: string): Buffer => createHash('sha256').update(value).digest()
export const newToken = (): string => randomBytes(32).toString('base64url')
export const asToken = (value: string | undefined): string | null => (value && TOKEN.test(value) ? value : null)
export const sessionKey = (seed: Buffer, pageSecret: string): string => createHmac('sha256', seed).update(pageSecret).digest('base64url')
