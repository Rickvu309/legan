import { createHmac } from 'node:crypto'
import type { Hono } from 'hono'
import { z } from 'zod'
import { HttpError, takesUpTo, type Env, type Platform } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import { WorkspaceError } from './grammar.ts'
import { dayIn, readHistory } from './history.ts'
import type { Mutation, MutationResult, Outcome, Reader, WorkspaceHandle } from './index.ts'
import { LIMITS } from './limits.ts'
import type { WhenRead } from './policy.ts'
import { syncRead } from './read.ts'
import { changeStream, STREAM_HEADERS } from './stream.ts'

const MutationBody = z.object({
  mutations: z
    .array(
      z.object({
        mutationId: z.string().refine(id => !/^(?:runs|channels|factory|machines|workspace|documents):/.test(id)),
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

function etagOf(key: string, workspace: string, person: string, seq: number) {
  const input = JSON.stringify(['legan.workspace.snapshot', 1, workspace, person, seq])
  const tag = createHmac('sha256', key).update(input).digest().subarray(0, 16).toString('base64url')
  return `W/"${seq}-${tag}"`
}

function matchesEtag(header: string, target: string, legacy: number | null): boolean {
  return header.split(',').some(part => {
    const tag = part.trim().replace(/^W\//, '')
    return tag === target.slice(2) || (legacy !== null && (tag === '*' || tag === `"${legacy}"`))
  })
}

function answer(result: MutationResult | Outcome): object {
  if (result.status === 'duplicate') return { ...result, first: answer(result.first) }
  if (result.status !== 'applied' || result.seq !== 0) return result
  const { seq: _seq, ...shown } = result
  return shown
}

export function workspaceRoutes(app: Hono<Env>, ws: WorkspaceHandle, platform: Platform, { requireReader, connection, membershipIn }: Pick<IdentityHandle, 'requireReader' | 'connection' | 'membershipIn'>, whenRead: ReadonlyMap<string, WhenRead>) {
  const sync = (reader: Reader) => syncRead(platform.db, { membershipIn }, reader, undefined, whenRead, platform.config.edgeSecret?.reveal())
  app.get('/sync/snapshot', async c => {
    const reader = await requireReader(c)
    const key = platform.config.edgeSecret?.reveal()
    const ifNoneMatch = c.req.header('if-none-match')
    const afterParam = c.req.query('after')
    c.header('cache-control', 'no-store')
    const result = await sync(reader).page(afterParam || ifNoneMatch ? seq => {
      const after = afterParam ? cursor(afterParam) : null
      if (!key) return false
      const etag = etagOf(key, reader.workspace, reader.person, seq)
      if (after !== seq && (!ifNoneMatch || !matchesEtag(ifNoneMatch, etag, seq))) return false
      c.header('etag', etag)
      return true
    } : undefined)
    if (!result) throw new HttpError(403, 'forbidden', 'You can’t read this workspace.')
    if (result.unchanged) return c.body(null, 304)
    if (key && typeof result.body.seq === 'number') c.header('etag', etagOf(key, reader.workspace, reader.person, result.body.seq))
    return c.json(result.body)
  })

  app.get('/sync/project-history', async c => {
    const reader = await requireReader(c)
    const dayOf = dayIn(c.req.query('zone') ?? '')
    if (!dayOf) throw new HttpError(400, 'invalid_time_zone', 'The zone must name a time zone, such as Asia/Ho_Chi_Minh.')
    c.header('cache-control', 'no-store')
    return c.json({ projects: await readHistory(platform.db, reader, membershipIn, dayOf) })
  })

  app.post(
    '/sync/mutations',
    takesUpTo(LIMITS.requestBytes, `Send at most ${LIMITS.requestBytes} bytes at once.`, 'request_too_large'),
    async c => {
      const writer = await requireReader(c)
      const raw = (await c.req.json()) as { mutations?: unknown }
      if (Array.isArray(raw?.mutations) && raw.mutations.length > LIMITS.mutationsPerBatch) {
        throw new HttpError(413, 'too_many_mutations', `Send at most ${LIMITS.mutationsPerBatch} mutations at once.`)
      }
      const body = MutationBody.parse(raw)
      try {
        const results = await ws.mutateInParts(writer, body.mutations as Mutation[])
        if (!results) throw new HttpError(413, 'answer_too_large', `Everything is saved, but the answer is too large. Send at most ${LIMITS.answeredInFull} mutations at once to read it.`)
        return c.json({ results: results.map(answer) })
      } catch (error) {
        if (error instanceof WorkspaceError) throw new HttpError(400, error.code, error.message)
        throw error
      }
    },
  )

  app.post('/issues/:id/web', async c => {
    const reader = await requireReader(c)
    return c.json({ issue: await ws.allowWeb(reader, c.req.param('id'), WebBody.parse(await c.req.json())) })
  })

  app.get('/sync/stream', async c => {
    const reader = await requireReader(c)
    const raw = c.req.header('last-event-id') || c.req.query('after')
    const after = !raw || CURSOR.test(raw) ? cursor(raw) : raw
    const reads = sync(reader)
    if (typeof after === 'string' && await reads.invalidNumber(after)) cursor(after)
    const { ended, close } = await connection(c)
    const body = changeStream(ws.subscribe, reader.workspace, after, { shutdown: platform.shutdown, request: AbortSignal.any([c.req.raw.signal, ended]), closed: close }, c.get('log'), reads.stream)
    return new Response(body, { status: 200, headers: STREAM_HEADERS })
  })
}
