import type { Context } from 'hono'
import { createTurns, DatabaseTimeout, HttpError, type Env } from '../../platform/index.ts'

const WAIT_MS = 3000
const AT_ONCE = { ofNetwork: 4, all: 8 }
const AGAIN_SECONDS = 5

export type Answer = { status: 200 | 201 | 400 | 429 | 500 | 503; body: Record<string, string | number | readonly string[]> }

const BUSY: Answer = { status: 503, body: { error: 'temporarily_unavailable' } }

export const refused = (error: string): Answer => ({ status: 400, body: { error } })

export const bodyOf = (c: Context<Env>): Promise<string | null> => c.req.text().catch((error: unknown) => {
  if (error instanceof HttpError && error.status === BUSY.status) throw error
  return null
})

export type Serve = <T>(read: (c: Context<Env>) => Promise<T>, answer: (given: T) => Promise<Answer>) => (c: Context<Env>) => Promise<Response>

export function createServe(): Serve {
  const enter = createTurns(WAIT_MS)
  return (read, answer) => async c => {
    const given = await read(c)
    c.header('cache-control', 'no-store')
    const network = `sign-ins of ${c.req.header('x-real-ip')}`
    const leave = await enter(network, [[network, AT_ONCE.ofNetwork], ['sign-ins', AT_ONCE.all]], c.req.raw.signal)
    const { status, body } = leave
      ? await answer(given).catch((error: unknown): Answer => {
        const isBusy = error instanceof DatabaseTimeout
        c.get('log')[isBusy ? 'warn' : 'error']('grants.sign_in_failed', { path: c.req.path, error })
        return isBusy ? BUSY : { status: 500, body: { error: 'server_error' } }
      }).finally(leave)
      : BUSY
    if (status === BUSY.status) c.header('retry-after', String(AGAIN_SECONDS))
    return c.json(body, status)
  }
}
