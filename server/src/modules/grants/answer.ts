import type { Context } from 'hono'
import { DatabaseTimeout, type Env } from '../../platform/index.ts'

export type Answer = { status: 200 | 201 | 400 | 429 | 500 | 503; body: Record<string, string | number | readonly string[]> }

export const refused = (error: string): Answer => ({ status: 400, body: { error } })

export const bodyOf = (c: Context<Env>): Promise<string | null> => c.req.text().catch(() => null)

export const serve = <T>(read: (c: Context<Env>) => Promise<T>, answer: (given: T) => Promise<Answer>) => async (c: Context<Env>): Promise<Response> => {
  const given = await read(c)
  c.header('cache-control', 'no-store')
  const { status, body } = await answer(given).catch((error: unknown): Answer => {
    const isBusy = error instanceof DatabaseTimeout
    c.get('log')[isBusy ? 'warn' : 'error']('grants.sign_in_failed', { path: c.req.path, error })
    return isBusy ? { status: 503, body: { error: 'temporarily_unavailable' } } : { status: 500, body: { error: 'server_error' } }
  })
  return c.json(body, status)
}
