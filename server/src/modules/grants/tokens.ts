import type { Context } from 'hono'
import type { Env } from '../../platform/index.ts'
import { bodyOf, refused, serve, type Answer } from './answer.ts'
import type { Lane, Parts } from './parts.ts'
import { ACCESS_MS, type Issued } from './store.ts'

type Form = ReadonlyMap<string, string>

const TOKEN_FIELDS = ['grant_type', 'client_id', 'code', 'code_verifier', 'redirect_uri', 'refresh_token', 'resource']
const REVOKE_FIELDS = ['token']

const formOf = (fields: readonly string[]) => async (c: Context<Env>): Promise<Form | null> => {
  if (c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/x-www-form-urlencoded') return null
  const sent = await bodyOf(c)
  if (sent === null) return null
  const pairs = [...new URLSearchParams(sent)].filter(([name]) => fields.includes(name))
  return new Set(pairs.map(([name]) => name)).size === pairs.length ? new Map(pairs.filter(([, value]) => value)) : null
}

export const isOwn = (given: string | undefined, own: string): boolean => given === undefined || URL.parse(given)?.href === own

async function answerOf({ apps }: Parts, clientId: string, issued: Issued | null): Promise<Answer> {
  if (!issued) return refused((await apps.isKnown(clientId)) ? 'invalid_grant' : 'invalid_client')
  return { status: 200, body: { access_token: issued.access, token_type: 'Bearer', expires_in: ACCESS_MS / 1000, refresh_token: issued.refresh, scope: `legan:${issued.level}` } }
}

async function tokenAnswer(parts: Parts, own: string, form: Form | null): Promise<Answer> {
  const { store } = parts
  const grantType = form?.get('grant_type')
  if (!form || !grantType) return refused('invalid_request')
  if (grantType !== 'authorization_code' && grantType !== 'refresh_token') return refused('unsupported_grant_type')
  const [clientId, code, verifier, redirectUri, token] = ['client_id', 'code', 'code_verifier', 'redirect_uri', 'refresh_token'].map(name => form.get(name))
  if (!clientId) return refused('invalid_request')
  if (grantType === 'refresh_token') {
    if (!token) return refused('invalid_request')
    return isOwn(form.get('resource'), own) ? answerOf(parts, clientId, await store.refresh({ token, clientId }, own)) : refused('invalid_target')
  }
  if (!code || !verifier) return refused('invalid_request')
  return isOwn(form.get('resource'), own) ? answerOf(parts, clientId, await store.exchange({ code, verifier, clientId, redirectUri }, own)) : refused('invalid_target')
}

export const tokens: Lane = (app, parts) => {
  const { address } = parts
  if (!address) return
  app.post('/oauth/token', serve(formOf(TOKEN_FIELDS), form => tokenAnswer(parts, address, form)))
  app.post('/oauth/revoke', serve(formOf(REVOKE_FIELDS), async form => {
    const token = form?.get('token')
    if (!token) return refused('invalid_request')
    await parts.store.revoke(token)
    return { status: 200, body: {} }
  }))
}
