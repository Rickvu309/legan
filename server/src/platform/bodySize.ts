import type { Context, MiddlewareHandler } from 'hono'
import { matchedRoutes } from 'hono/route'
import type { Env } from './module.ts'

const DEFAULT_BODY_BYTES = 256 * 1024

const TOLD_EVERY_MS = 60_000

type Limit = { bytes: number; refusal: () => Error }

const limits = new WeakMap<object, Limit>()

const pass: MiddlewareHandler<Env> = (_c, next) => next()

export function takes(bytes: number, refusal: () => Error): MiddlewareHandler<Env> {
  const named = pass.bind(null)
  limits.set(named, { bytes, refusal })
  return named
}

function limitOf(c: Context<Env>, usual: Limit): Limit {
  for (const { handler } of matchedRoutes(c)) {
    const named = limits.get(handler)
    if (named) return named
  }
  return usual
}

export function bodySize(refusal: () => Error, now: () => number): MiddlewareHandler<Env> {
  const usual = { bytes: DEFAULT_BODY_BYTES, refusal }
  const told = new Map<string, { at: number; leftOut: number }>()
  const refuse = (c: Context<Env>, limit: Limit, size: number | null): Error => {
    const route = `${c.req.method} ${matchedRoutes(c).at(-1)?.path ?? ''}`
    const last = told.get(route)
    if (last && now() - last.at < TOLD_EVERY_MS) last.leftOut++
    else {
      told.set(route, { at: now(), leftOut: 0 })
      c.get('log').warn('http.too_large', { route, size: size ?? `over ${limit.bytes}`, limit: limit.bytes, leftOut: last?.leftOut ?? 0 })
    }
    return limit.refusal()
  }
  return async (c, next) => {
    const limit = limitOf(c, usual)
    if (c.req.method === 'GET' || c.req.method === 'HEAD') return next()
    const said = c.req.header('transfer-encoding') === undefined ? Number(c.req.header('content-length') ?? NaN) : NaN
    if (said > limit.bytes) throw refuse(c, limit, said)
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
    if (size <= limit.bytes) return
    c.res = undefined
    throw refuse(c, limit, null)
  }
}
