import { specScope } from './access.ts'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { HttpError, type AccountId, type Queryable, type Tx } from '../../platform/index.ts'
import type { AgentSignature, SpecKind, SpecRestored, SpecTextPlace, SpecVersion, SpecVersionContent, SpecVersionPage, TextAuthor } from '../../../../shared/index.ts'
import type { Policy } from '../workspace/index.ts'
import { storedJson, versionTextOf } from './agentSteps.ts'
import { body as bodySchema, criteria as criteriaSchema, requestId, title } from './content.ts'
import type { Factory, Lane } from './context.ts'
import { markOf } from './revisions.ts'
import { ORIGIN, idIn, notFound } from './store.ts'
import type { SpecText } from './suggestions.ts'

type Row = Omit<SpecVersion, 'openedAt' | 'at' | 'restoredFrom' | 'agent' | 'textBy' | 'acceptedBy'> & { agent: AgentSignature | null; text_by: TextAuthor | null; accepted_by: string | null; opened_at: Date; at: Date; restored_from: SpecTextPlace | null }

const SUMMARY = 'n, title, mark, reason, by, agent, text_by, accepted_by, session, restored_from, revision, opened_at, at'
const PAGE = 50
const SAVED_GROUP_MS = 10 * 60_000

const view = ({ opened_at, at, restored_from, agent, text_by, accepted_by, ...fields }: Row): SpecVersion =>
  ({ ...fields, ...(agent && { agent }), ...(text_by && { textBy: text_by }), ...(accepted_by && { acceptedBy: accepted_by }), openedAt: opened_at.toISOString(), at: at.toISOString(), restoredFrom: restored_from })

type Change = Pick<SpecVersion, 'reason' | 'by' | 'session' | 'restoredFrom' | 'revision'> & {
  id: string
  kind: 'requirement' | 'blueprint'
  before: SpecText
  after: SpecText
  agent?: AgentSignature | undefined
  acceptedBy?: string
  textBefore?: TextAuthor | undefined
  textBy?: TextAuthor | undefined
}

export async function writeVersions({ platform, revisions }: Pick<Factory, 'platform' | 'revisions'>, tx: Tx, accountId: AccountId, change: Change): Promise<SpecVersion | null> {
  const { id, kind, before, after, reason, by, agent, acceptedBy = null, textBefore, textBy, session, restoredFrom, revision } = change
  const beforeMark = markOf(before)
  const { rows: [latest] } = await tx.query<Pick<Row, 'n' | 'title' | 'mark' | 'reason' | 'by' | 'agent' | 'revision' | 'opened_at'>>(
    'select n, title, mark, reason, by, agent, revision, opened_at from factory_versions where account_id = $1 and object_id = $2 order by n desc limit 1',
    [accountId, id],
  )
  let n = latest?.n ?? 0
  const at = platform.clock.now()
  const write = async (text: SpecText, mark: string, how: SpecVersion['reason'], from: SpecTextPlace | null, chat: string | null, replace = false): Promise<SpecVersion> => {
    const { title: heading, body, criteria } = text
    const { rows: [row] } = await tx.query<Row>(
      `insert into factory_versions (account_id, object_id, n, kind, title, body, criteria, mark, bytes, reason, by, agent, text_by, accepted_by, session, restored_from, revision, opened_at, at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $18)
       ${replace ? 'on conflict (account_id, object_id, n) do update set title = excluded.title, body = excluded.body, criteria = excluded.criteria, mark = excluded.mark, bytes = excluded.bytes, text_by = excluded.text_by, at = excluded.at' : ''}
       returning ${SUMMARY}`,
      [accountId, id, replace ? n : ++n, kind, heading, JSON.stringify(body), JSON.stringify(criteria), mark,
        Buffer.byteLength(JSON.stringify(text)), how, ...(how === 'before' ? [accountId, null, storedJson(textBefore), null] : [by, storedJson(agent), storedJson(textBy), acceptedBy]), chat, from, revision, at],
    )
    if (!row) throw new Error('A version was not written.')
    return view(row)
  }
  const alreadySaved = latest?.mark === beforeMark && latest.title === before.title
  if (!alreadySaved) {
    const lastRevision = await revisions.latest(tx, accountId, id)
    if (!lastRevision || !isDeepStrictEqual(before, versionTextOf(lastRevision))) await write(before, beforeMark, 'before', null, null)
  }
  const grouped = alreadySaved && reason === 'saved' && latest.reason === 'saved' && latest.by === by && !latest.agent && !agent &&
    latest.revision === revision && at.getTime() - latest.opened_at.getTime() < SAVED_GROUP_MS
  return isDeepStrictEqual(before, after) ? null : write(after, markOf(after), reason, restoredFrom, session, grouped)
}

export function savedVersions(factory: Pick<Factory, 'platform' | 'revisions'>, kind: SpecKind): NonNullable<Policy['written']> {
  return async (tx, { workspace, person, agent }, records) => {
    for (const { id, before, after } of records) {
      if (!before) continue
      const previous = versionTextOf(before)
      const next = versionTextOf(after)
      if (isDeepStrictEqual(previous, next)) continue
      await writeVersions(factory, tx, workspace, {
        id, kind, before: previous, after: next, reason: 'saved', by: person, agent, session: null, restoredFrom: null,
        textBefore: before['textBy'] as TextAuthor | undefined, textBy: after['textBy'] as TextAuthor | undefined,
        revision: typeof after['revision'] === 'number' ? after['revision'] : null,
      })
    }
  }
}

const number = z.number().int().positive().max(2_147_483_647)
const restoreFields = { requestId, mark: z.string().min(1).max(64) }
const restoreBody = z.union([z.strictObject({ ...restoreFields, version: number, versionMark: restoreFields.mark }), z.strictObject({ ...restoreFields, revision: number })])

const restorable = z.object({ title: title.optional(), body: bodySchema, criteria: criteriaSchema })

async function one(q: Queryable, accountId: AccountId, id: string, n: number): Promise<SpecVersionContent | null> {
  const { rows: [row] } = await q.query<Row & Pick<SpecText, 'body' | 'criteria'>>(
    `select ${SUMMARY}, body, criteria from factory_versions where account_id = $1 and object_id = $2 and n = $3`,
    [accountId, id, n],
  )
  if (!row) return null
  const { body, criteria, ...summary } = row
  return { ...view(summary), body, criteria }
}

export function createVersions(factory: Factory): Lane {
  const { platform, requireReader, records, store, revisions } = factory
  const restore = async (tx: Tx, accountId: AccountId, person: AccountId, id: string, mark: string, from: { version: number; versionMark: string } | { revision: number }): Promise<SpecRestored> => {
    await records.mutate(accountId, ORIGIN, [], { tx })
    const requirement = await store.read(accountId, 'requirements', id, tx)
    const collection = requirement ? 'requirements' : 'blueprints'
    const spec = requirement ?? await store.require(accountId, 'blueprints', id, tx)
    if (markOf(spec.data) !== mark) throw new HttpError(409, 'spec_changed', `${spec.data.key} changed since you opened History. Read it again, then restore.`)
    if (spec.data.archivedAt) throw new HttpError(409, 'spec_archived', `${spec.data.key} is archived. Restore it first.`)
    const chosen = 'version' in from ? await one(tx, accountId, id, from.version) : await revisions.one(accountId, id, from.revision, tx)
    if (!chosen) throw notFound()
    if ('version' in from && chosen.mark !== from.versionMark) {
      throw new HttpError(409, 'spec_changed', 'This version changed since you opened it. Read it again, then restore.')
    }
    const before = versionTextOf(spec.data)
    const restoredTitle = chosen.title.trim() ? chosen.title : undefined
    const after = { title: restoredTitle ?? before.title, body: chosen.body, criteria: requirement ? chosen.criteria : [] }
    if (isDeepStrictEqual(before, after)) return { status: 'unchanged', version: null }
    const checked = restorable.safeParse({ ...after, title: restoredTitle })
    if (!checked.success) throw new HttpError(422, 'invalid_spec_text', `This earlier text no longer fits today’s rules. ${checked.error.issues[0]?.message ?? ''}`.trim())
    await store.patch(tx, accountId, collection, id, { title: after.title, body: after.body, ...(requirement && { criteria: after.criteria }), textBy: chosen.textBy, updatedAt: platform.clock.now().toISOString() })
    const version = await writeVersions(factory, tx, accountId, {
      id, kind: requirement ? 'requirement' : 'blueprint', before, after, textBefore: spec.data.textBy, textBy: chosen.textBy, reason: 'restore', by: person, session: null, restoredFrom: 'version' in from ? { version: from.version } : { revision: from.revision }, revision: spec.data.revision ?? null,
    })
    return { status: 'restored', version }
  }

  return {
    routes(app) {
      app.get('/factory/versions/:id', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const id = idIn(c)
        const cursor = c.req.query('before')
        const before = cursor === undefined ? null : number.parse(Number(cursor))
        const { rows } = await store.forAction(reader, specScope(records, accountId, id, true), tx => tx.query<Row>(
          `select ${SUMMARY} from factory_versions v where v.account_id = $1 and v.object_id = $2 and ($3::int is null or v.n < $3)
           and (v.reason not in ('saved', 'before') or not exists (
             select 1 from factory_revisions r where r.account_id = v.account_id and r.object_id = v.object_id
             and r.title = v.title and r.body = v.body and r.criteria = v.criteria
           ))
           order by v.n desc limit $4`,
          [accountId, id, before, PAGE + 1],
        ))
        const versions = rows.slice(0, PAGE).map(view)
        const page: SpecVersionPage = { versions, before: rows.length > PAGE ? versions.at(-1)?.n ?? null : null }
        return c.json(page)
      })

      app.get('/factory/versions/:id/:n', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const id = idIn(c)
        const n = number.safeParse(Number(c.req.param('n')))
        const version = n.success ? await store.forAction(reader, specScope(records, accountId, id, true), tx => one(tx, accountId, id, n.data)) : null
        if (!version) throw notFound()
        return c.json({ version })
      })

      app.post('/factory/specs/:id/restore', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const id = idIn(c)
        const input = restoreBody.parse(await c.req.json())
        const restored = await store.onceFor(reader, specScope(records, accountId, id), `spec-restore:${id}:${records.replayKey(reader, input.requestId)}`, tx => restore(tx, accountId, reader.person, id, input.mark, input))
        return c.json({ restored })
      })
    },
  }
}
