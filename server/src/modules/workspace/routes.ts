import type { Hono } from 'hono'
import { z } from 'zod'
import { HttpError, takesUpTo, type Env, type Platform } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import { dayIn, readHistory } from './history.ts'
import type { Mutation, WorkspaceHandle } from './index.ts'
import { LIMITS } from './limits.ts'
import { WorkspaceError } from './mutate.ts'
import { readLatestSeq } from './read.ts'
import { readSince } from './since.ts'
import { changeStream, STREAM_HEADERS } from './stream.ts'

const MutationBody = z.object({
  mutations: z
    .array(
      z.object({
        mutationId: z.string(),
        collection: z.string(),
        id: z.string(),
        op: z.string(),
        data: z.record(z.string(), z.unknown()).optional(),
        baseRev: z.number().optional(),
        from: z.record(z.string(), z.unknown()).optional(),
        fromLong: z.record(z.string(), z.string()).optional(),
      }),
    )
    .max(LIMITS.mutationsPerBatch, `Send at most ${LIMITS.mutationsPerBatch} mutations at once.`),
})

const WebBody = z.object({ requestId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/), allowed: z.boolean() })

const CURSOR = /^(0|[1-9][0-9]{0,15})$/

function cursor(value: string | undefined): number {
  if (value === undefined || value === '') return 0
  if (!CURSOR.test(value)) throw new HttpError(400, 'invalid_cursor', 'The cursor must be a whole number.')
  return Number(value)
}

const etagOf = (seq: number) => `W/"${seq}"`

function matchesEtag(header: string | undefined, seq: number): boolean {
  if (!header) return false
  const target = `"${seq}"`
  for (const part of header.split(',')) {
    const tag = part.trim()
    if (tag === '*' || tag === target || tag === `W/${target}`) return true
  }
  return false
}

export function workspaceRoutes(app: Hono<Env>, ws: WorkspaceHandle, platform: Platform, { requireAccount, connection }: Pick<IdentityHandle, 'requireAccount' | 'connection'>) {
  app.get('/sync/snapshot', async c => {
    const accountId = await requireAccount(c)
    const ifNoneMatch = c.req.header('if-none-match')
    const afterParam = c.req.query('after')
    const after = afterParam !== undefined && afterParam !== '' ? cursor(afterParam) : null
    const marks = c.req.query('marks')
    if (after !== null && marks !== undefined) {
      const since = await readSince(platform.db, accountId, after, cursor(marks))
      if (since === 'unchanged') return c.body(null, 304, { etag: etagOf(after), 'cache-control': 'no-store' })
      if (since) {
        c.header('cache-control', 'no-store')
        c.header('etag', etagOf(since.seq))
        return c.json(since)
      }
    } else if (ifNoneMatch || after !== null) {
      const latestSeq = await readLatestSeq(platform.db, accountId)
      if ((ifNoneMatch && matchesEtag(ifNoneMatch, latestSeq)) || (after !== null && after === latestSeq)) {
        return c.body(null, 304, { etag: etagOf(latestSeq), 'cache-control': 'no-store' })
      }
    }
    const snapshot = await ws.snapshot(accountId)
    c.header('cache-control', 'no-store')
    c.header('etag', etagOf(snapshot.seq))
    return c.json(snapshot)
  })

  app.get('/sync/project-history', async c => {
    const accountId = await requireAccount(c)
    const dayOf = dayIn(c.req.query('zone') ?? '')
    if (!dayOf) throw new HttpError(400, 'invalid_time_zone', 'The zone must name a time zone, such as Asia/Ho_Chi_Minh.')
    c.header('cache-control', 'no-store')
    return c.json({ projects: await readHistory(platform.db, accountId, dayOf) })
  })

  app.post(
    '/sync/mutations',
    takesUpTo(LIMITS.requestBytes, `Send at most ${LIMITS.requestBytes} bytes at once.`, 'request_too_large'),
    async c => {
      const accountId = await requireAccount(c)
      const raw = (await c.req.json()) as { mutations?: unknown }
      if (Array.isArray(raw?.mutations) && raw.mutations.length > LIMITS.mutationsPerBatch) {
        throw new HttpError(413, 'too_many_mutations', `Send at most ${LIMITS.mutationsPerBatch} mutations at once.`)
      }
      const body = MutationBody.parse(raw)
      try {
        const results = await ws.mutateInParts(accountId, body.mutations as Mutation[])
        if (!results) throw new HttpError(413, 'answer_too_large', `Everything is saved, but the answer is too large. Send at most ${LIMITS.answeredInFull} mutations at once to read it.`)
        return c.json({ results })
      } catch (error) {
        if (error instanceof WorkspaceError) throw new HttpError(400, error.code, error.message)
        throw error
      }
    },
  )

  app.post('/issues/:id/web', async c => {
    const accountId = await requireAccount(c)
    return c.json({ issue: await ws.allowWeb(accountId, c.req.param('id'), WebBody.parse(await c.req.json())) })
  })

  app.get('/sync/stream', async c => {
    const accountId = await requireAccount(c)
    const lastEventId = c.req.header('last-event-id')
    const after = lastEventId !== undefined && lastEventId !== '' ? cursor(lastEventId) : cursor(c.req.query('after'))
    const { ended, close } = await connection(c)
    const body = changeStream(ws, accountId, after, { shutdown: platform.shutdown, request: AbortSignal.any([c.req.raw.signal, ended]), closed: close }, c.get('log'))
    return new Response(body, { status: 200, headers: STREAM_HEADERS })
  })
}
