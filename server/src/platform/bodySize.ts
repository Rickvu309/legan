import type { Context, MiddlewareHandler } from 'hono'
import { matchedRoutes } from 'hono/route'
import type { Env } from './module.ts'

const DEFAULT_BODY_BYTES = 256 * 1024

const WITHOUT_A_LIMIT_YET = /^\/api\/(?:runner\/(?!pair$)|machines\/)/

type Limit = { bytes: number; refusal: () => Error }

const limits = new WeakMap<object, Limit>()

const pass: MiddlewareHandler<Env> = (_c, next) => next()

export function takes(bytes: number, refusal: () => Error): MiddlewareHandler<Env> {
  const named = pass.bind(null)
  limits.set(named, { bytes, refusal })
  return named
}

function limitOf(c: Context<Env>, usual: Limit): Limit | null {
  for (const { handler } of matchedRoutes(c)) {
    const named = limits.get(handler)
    if (named) return named
  }
  return WITHOUT_A_LIMIT_YET.test(c.req.path) ? null : usual
}

export function bodySize(refusal: () => Error): MiddlewareHandler<Env> {
  const usual = { bytes: DEFAULT_BODY_BYTES, refusal }
  return async (c, next) => {
    const limit = limitOf(c, usual)
    if (!limit || c.req.method === 'GET' || c.req.method === 'HEAD') return next()
    const said = c.req.header('transfer-encoding') === undefined ? Number(c.req.header('content-length') ?? NaN) : NaN
    if (said > limit.bytes) throw limit.refusal()
    const { raw } = c.req
    if (Number.isSafeInteger(said) || !raw.body) return next()
    let size = 0
    const counted = raw.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength
        if (size > limit.bytes) throw limit.refusal()
        controller.enqueue(chunk)
      },
    }))
    c.req.raw = new Request(raw, { body: counted, duplex: 'half' } as RequestInit)
    await next()
    if (size > limit.bytes) throw limit.refusal()
  }
}
