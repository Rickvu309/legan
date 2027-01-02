import { HttpError, type AccountId, type Platform, type Queryable, type Tx } from '../../platform/index.ts'
import type { AgentSignature, Block, Criterion, SpecKind, SpecPin, SpecRevision, SpecRevisionContent, TextAuthor } from '../../../../shared/index.ts'
import { storedJson } from './agentSteps.ts'
import { body as bodySchema, criteria as criteriaSchema, title as titleSchema } from './content.ts'
import { contentMark } from './mark.ts'
import type { FactoryStore } from './store.ts'

const COLLECTION = { requirement: 'requirements', blueprint: 'blueprints' } as const

type Row = {
  object_id: string
  n: number
  kind: SpecKind
  project: string
  key: string
  title: string
  body: Block[]
  criteria: Criterion[]
  requirements: SpecPin[]
  mark: string
  cause: SpecRevision['cause']
  by: string
  agent: AgentSignature | null
  text_by: TextAuthor | null
  approved: SpecRevision['approved'] | null
  outside: boolean
  at: Date
}

const COLUMNS = 'object_id, n, kind, project, key, title, body, criteria, requirements, mark, cause, by, agent, text_by, approved, outside, at'

export const revisionId = (id: string, n: number): string => `${id}:${n}`

const view = (row: Row): SpecRevision => ({
  id: revisionId(row.object_id, row.n),
  kind: row.kind,
  of: row.object_id,
  key: row.key,
  project: row.project,
  n: row.n,
  title: row.title,
  criteria: row.criteria,
  requirements: row.requirements,
  mark: row.mark,
  at: row.at.toISOString(),
  by: row.by,
  ...(row.agent && { agent: row.agent }),
  ...(row.text_by && { textBy: row.text_by }),
  ...(row.approved && { approved: row.approved }),
  ...(row.outside && { outside: true }),
  cause: row.cause,
})

type Freeze = { cause: SpecRevision['cause']; requirements?: SpecPin[]; by?: AccountId; agent?: AgentSignature | undefined }

export type Revisions = {
  freeze(tx: Tx, accountId: AccountId, kind: SpecKind, id: string, how: Freeze): Promise<SpecRevision>
  one(accountId: AccountId, id: string, n: number, q?: Queryable): Promise<SpecRevisionContent | null>
  several(accountId: AccountId, pins: readonly SpecPin[], q?: Queryable): Promise<ReadonlyMap<string, SpecRevisionContent>>
  marks(q: Queryable, accountId: AccountId, project: string): Promise<ReadonlyMap<string, string>>
  latest(q: Queryable, accountId: AccountId, id: string): Promise<SpecRevisionContent | null>
}

const content = (row: Row): SpecRevisionContent => ({ ...view(row), body: row.body })

const samePins = (a: readonly SpecPin[], b: readonly SpecPin[]) => a.length === b.length && a.every((pin, i) => pin.id === b[i]?.id && pin.revision === b[i]?.revision)

const latestRow = async (q: Queryable, accountId: AccountId, id: string) =>
  (await q.query<Row>(`select ${COLUMNS} from factory_revisions where account_id = $1 and object_id = $2 order by n desc limit 1`, [accountId, id])).rows[0] ?? null

export function createRevisions(platform: Platform, store: FactoryStore): Revisions {
  const { db, clock } = platform

  return {
    async freeze(tx, accountId, kind, id, how) {
      const draft = await store.require(accountId, COLLECTION[kind], id, tx)
      const title = titleSchema.safeParse(draft.data.title)
      if (!title.success) throw new HttpError(422, 'title_required', `Give ${draft.data.key} a title first.`)
      const body = bodySchema.safeParse(draft.data.body ?? [])
      if (!body.success) throw new HttpError(422, 'invalid_body', `The text of ${draft.data.key} can't be read. Open it and save it again.`)
      const listed = criteriaSchema.safeParse('criteria' in draft.data ? draft.data.criteria : [])
      if (!listed.success) throw new HttpError(422, 'invalid_criteria', `The criteria of ${draft.data.key} can't be read. Open it and save it again.`)
      const criteria = listed.data
      const requirements = how.requirements ?? []
      const mark = markOf(draft.data)
      const last = await latestRow(tx, accountId, id)
      if (last && last.mark === mark && samePins(last.requirements, requirements)) {
        const isApproval = how.cause === 'approved' && last.cause !== 'approved' && 'approved' in draft.data && draft.data.approved?.revision !== last.n
        if (!isApproval || isApproval) return view(last)
        const approved = { at: clock.now().toISOString(), by: how.by ?? accountId, ...(how.agent && { agent: how.agent }) }
        await tx.query('update factory_revisions set approved = $4 where account_id = $1 and object_id = $2 and n = $3', [accountId, id, last.n, JSON.stringify(approved)])
        const revision = view({ ...last, approved })
        await store.put(tx, accountId, 'factoryRevisions', revision.id, revision)
        return revision
      }
      const { rows } = await tx.query<Row>(
        `insert into factory_revisions (account_id, object_id, n, kind, project, key, title, body, criteria, requirements, mark, cause, by, agent, text_by, outside, at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) returning ${COLUMNS}`,
        [accountId, id, (last?.n ?? 0) + 1, kind, draft.data.project, draft.data.key, title.data, JSON.stringify(body.data), JSON.stringify(criteria), JSON.stringify(requirements), mark, how.cause, how.by ?? accountId, storedJson(how.agent), storedJson(draft.data.textBy), draft.data.outside === true, clock.now()],
      )
      const row = rows[0]
      if (!row) throw new Error('A revision was not written.')
      const revision = view(row)
      await store.put(tx, accountId, 'factoryRevisions', revision.id, revision)
      await store.patch(tx, accountId, COLLECTION[kind], id, { revision: revision.n, revisionMark: mark })
      return revision
    },

    async one(accountId, id, n, q = db) {
      const { rows } = await q.query<Row>(`select ${COLUMNS} from factory_revisions where account_id = $1 and object_id = $2 and n = $3`, [accountId, id, n])
      return rows[0] ? content(rows[0]) : null
    },

    async several(accountId, pins, q = db) {
      const { rows } = await q.query<Row>(
        `select ${COLUMNS} from factory_revisions where account_id = $1 and (object_id, n) in (select * from unnest($2::text[], $3::int[]))`,
        [accountId, pins.map(pin => pin.id), pins.map(pin => pin.revision)],
      )
      return new Map(rows.map(row => [revisionId(row.object_id, row.n), content(row)]))
    },

    async marks(q, accountId, project) {
      const { rows } = await q.query<{ object_id: string; n: number; mark: string }>('select object_id, n, mark from factory_revisions where account_id = $1 and project = $2', [accountId, project])
      return new Map(rows.map(({ object_id, n, mark }) => [revisionId(object_id, n), mark]))
    },

    async latest(q, accountId, id) {
      const row = await latestRow(q, accountId, id)
      return row ? content(row) : null
    },
  }
}

export const markOf = (data: { title?: string | undefined; body?: unknown; criteria?: unknown; requirements?: unknown }): string =>
  contentMark({ title: (data.title ?? '').trim(), body: data.body ?? [], criteria: data.criteria ?? [], requirements: data.requirements ?? [] })
