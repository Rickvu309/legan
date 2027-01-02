import type { Context } from 'hono'
import { DatabaseTimeout, type Env } from '../../platform/index.ts'
import type { Lane, Parts } from './parts.ts'
import { ACCESS_MS, type Issued } from './store.ts'

type Form = ReadonlyMap<string, string>
type Answer = { status: 200 | 400 | 500 | 503; body: Record<string, string | number> }

const refused = (error: string): Answer => ({ status: 400, body: { error } })

const TOKEN_FIELDS = ['grant_type', 'client_id', 'code', 'code_verifier', 'redirect_uri', 'refresh_token', 'resource']
const REVOKE_FIELDS = ['token']

async function formOf(c: Context<Env>, fields: readonly string[]): Promise<Form | null> {
  if (c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/x-www-form-urlencoded') return null
  const sent = await c.req.text().catch(() => null)
  if (sent === null) return null
  const pairs = [...new URLSearchParams(sent)].filter(([name]) => fields.includes(name))
  return new Set(pairs.map(([name]) => name)).size === pairs.length ? new Map(pairs.filter(([, value]) => value)) : null
}

const isOwn = (given: string | undefined, own: string): boolean => given === undefined || URL.parse(given)?.href === own

const answerOf = (issued: Issued | null): Answer =>
  issued
    ? { status: 200, body: { access_token: issued.access, token_type: 'Bearer', expires_in: ACCESS_MS / 1000, refresh_token: issued.refresh, scope: `legan:${issued.level}` } }
    : refused('invalid_grant')

async function tokenAnswer({ store }: Parts, own: string, form: Form | null): Promise<Answer> {
  const grantType = form?.get('grant_type')
  if (!form || !grantType) return refused('invalid_request')
  if (grantType !== 'authorization_code' && grantType !== 'refresh_token') return refused('unsupported_grant_type')
  const [clientId, code, verifier, redirectUri, token] = ['client_id', 'code', 'code_verifier', 'redirect_uri', 'refresh_token'].map(name => form.get(name))
  if (!clientId) return refused('invalid_request')
  if (grantType === 'refresh_token') {
    if (!token) return refused('invalid_request')
    return isOwn(form.get('resource'), own) ? answerOf(await store.refresh({ token, clientId }, own)) : refused('invalid_target')
  }
  if (!code || !verifier) return refused('invalid_request')
  return isOwn(form.get('resource'), own) ? answerOf(await store.exchange({ code, verifier, clientId, redirectUri }, own)) : refused('invalid_target')
}

const serve = (fields: readonly string[], answer: (form: Form | null) => Promise<Answer>) => async (c: Context<Env>) => {
  const form = await formOf(c, fields)
  c.header('cache-control', 'no-store')
  const { status, body } = await answer(form).catch((error: unknown): Answer => {
    const isBusy = error instanceof DatabaseTimeout
    c.get('log')[isBusy ? 'warn' : 'error']('grants.sign_in_failed', { path: c.req.path, error })
    return isBusy ? { status: 503, body: { error: 'temporarily_unavailable' } } : { status: 500, body: { error: 'server_error' } }
  })
  return c.json(body, status)
}

export const tokens: Lane = (app, parts) => {
  const { address } = parts
  if (!address) return
  app.post('/oauth/token', serve(TOKEN_FIELDS, form => tokenAnswer(parts, address, form)))
  app.post('/oauth/revoke', serve(REVOKE_FIELDS, async form => {
    const token = form?.get('token')
    if (!token) return refused('invalid_request')
    await parts.store.revoke(token)
    return { status: 200, body: {} }
  }))
}
