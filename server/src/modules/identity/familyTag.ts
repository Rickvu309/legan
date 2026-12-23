import { createHmac } from 'node:crypto'
import type { Context } from 'hono'
import { setCookie } from 'hono/cookie'
import type { Env } from '../../platform/index.ts'
import { asToken, COOKIE_SECONDS, sha256 } from './secrets.ts'

const FAMILY_COOKIE = 'legan_family'
const NOBODY = 'none'

const tagOf = (rootToken: string): string => createHmac('sha256', rootToken).update('legan family tag').digest('base64url')

export const familyMark = (rootToken: string): Buffer => sha256(tagOf(rootToken))

function setTag(c: Context<Env>, signInOrigin: string, value: string): void {
  setCookie(c, FAMILY_COOKIE, value, { prefix: 'secure', domain: new URL(signInOrigin).hostname, httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: COOKIE_SECONDS })
}

export const setFamilyTag = (c: Context<Env>, signInOrigin: string, rootToken: string): void => setTag(c, signInOrigin, tagOf(rootToken))

export const setNobody = (c: Context<Env>, signInOrigin: string): void => setTag(c, signInOrigin, NOBODY)

export function readFamilyMarks(c: Context<Env>): string[] {
  const name = `__Secure-${FAMILY_COOKIE}=`
  return (c.req.header('cookie') ?? '')
    .split(';')
    .map(part => part.trim())
    .filter(part => part.startsWith(name))
    .map(part => asToken(part.slice(name.length)))
    .filter(tag => tag !== null)
    .map(tag => sha256(tag).toString('hex'))
}
