import { createHash } from 'node:crypto'
import type { Context, MiddlewareHandler } from 'hono'
import type { Platform, Env, ModuleHandle } from './module.ts'

const COUNT_EVERY_MS = 60_000
const LOOKUPS = 3
const WAITING = 500
const WAIT_MS = 1000
const REMEMBERED = 10_000

const OPEN = [
  'POST /runner/poll',
  'GET /runner/me',
  'DELETE /runner/me',
  'POST /runner/checks',
  'GET /runner/accounts',
  'DELETE /runner/accounts/:agent',
  'GET /runner/hub',
  'POST /runner/hub/offer',
  'POST /runner/hub/answer',
  'POST /runner/hub/moved',
  'POST /runner/hub/usage',
  'POST /runner/hub/used',
  'POST /runner/hub/requests/start',
  'POST /runner/hub/requests/answer',
  'POST /runner/hub/tailscale',
  'POST /runner/connections/start',
  'POST /runner/connections/redeem',
  'POST /runner/connections/answer',
  'POST /runner/code/open',
  'POST /runner/code/redeem',
  'POST /runner/grants/open',
  'POST /runner/grants/redeem',
  'POST /runner/grants/beat',
  'POST /runner/grants/handover',
  'POST /runner/grants/finish',
  'POST /runner/runs/:id/names',
  'POST /runner/runs/:id/code',
  'POST /runner/runs/:id/factory-access',
  'POST /runner/runs/:id/unfinished',
  'POST /runner/runs/:id/events',
  'POST /runner/runs/:id/artifacts',
  'GET /runner/runs/:id/inputs/:fileId',
]

const KEPT = new Set(['accept', 'accept-encoding', 'authorization', 'connection', 'content-length', 'content-type', 'host', 'transfer-encoding', 'user-agent'])

type Answers = { nothing(c: Context<Env>): Response }

export const hostOf = (value: string | undefined) => value?.toLowerCase().replace(/:\d{1,5}$/, '').replace(/\.$/, '')

function createPlaces() {
  let free = LOOKUPS
  const waiting = new Set<(got: boolean) => void>()
  const take = async () => {
    if (free > 0) return Boolean(free--)
    if (waiting.size >= WAITING) return false
    const { promise, resolve } = Promise.withResolvers<boolean>()
    waiting.add(resolve)
    const limit = setTimeout(() => { if (waiting.delete(resolve)) resolve(false) }, WAIT_MS)
    return promise.finally(() => clearTimeout(limit))
  }
  const leave = () => {
    const [next] = waiting
    if (!next) return void free++
    waiting.delete(next)
    next(true)
  }
  return { take, leave }
}

export function runnerHostGuard({ config, log, every }: Platform, modules: readonly ModuleHandle[], { nothing }: Answers): MiddlewareHandler<Env> {
  const name = config.runnerHost?.name
  if (!name) return (_c, next) => next()
  const open = OPEN.map(route => {
    const [method = '', path = ''] = route.split(' ')
    return { method, path: new RegExp(`^/api${path.replaceAll(/:\w+/g, '[A-Za-z0-9_-]{1,64}')}$`) }
  })
  let refused = 0
  let crowded = 0
  every(COUNT_EVERY_MS, () => {
    if (refused) log.info('http.refused', { host: name, count: refused, crowded })
    refused = crowded = 0
  })
  const known = async (token: string) => {
    for (const { deviceKnown } of modules) if (await deviceKnown?.(token)) return true
    return false
  }
  const places = createPlaces()
  const lately = new Set<string>()
  const admitted = async (token: string) => {
    const hash = createHash('sha256').update(token).digest('base64')
    const waits = !lately.has(hash)
    if (waits && !(await places.take())) {
      crowded++
      return false
    }
    try {
      const found = await known(token)
      lately.delete(hash)
      if (found) lately.add(hash)
      if (lately.size > REMEMBERED) lately.delete(lately.values().next().value ?? '')
      return found
    } finally {
      if (waits) places.leave()
    }
  }
  return async (c, next) => {
    if (hostOf(c.req.header('host')) !== name) return next()
    const route = open.find(one => one.method === c.req.method && one.path.test(c.req.path))
    const token = /^Bearer (\S+)$/i.exec(c.req.header('authorization') ?? '')?.[1]
    const asPage = c.req.header('origin') !== undefined || c.req.header('cookie') !== undefined
    if (!route || !token || asPage || !(await admitted(token))) {
      refused++
      c.set('atRunnerHost', 'refused')
      return nothing(c)
    }
    const { headers } = c.req.raw
    const dropped = [...headers.keys()].filter(header => !KEPT.has(header))
    for (const header of dropped) headers.delete(header)
    c.set('atRunnerHost', 'open')
    return next()
  }
}
