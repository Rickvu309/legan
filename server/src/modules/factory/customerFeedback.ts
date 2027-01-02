import { z } from 'zod'
import type { Feedback, FeedbackTheme } from '../../../../shared/index.ts'
import { HttpError, takesUpTo, type AccountId, type Tx } from '../../platform/index.ts'
import { body, labels, links, oneRecord, priority, recordId, requestId, title as anyTitle } from './content.ts'
import type { Factory, Lane } from './context.ts'
import { blocksOfWords, oneLine, quotedBody } from './customerWords.ts'
import type { Reader } from '../workspace/index.ts'
import { within } from './store.ts'

const MAX_MANY_REQUEST = 20_000_000
const MOST_AT_ONCE = 200
const MAX_WORDS = 20_000

const type = z.enum(['bug', 'request', 'question', 'praise', 'other'])
const status = z.enum(['new', 'planned', 'done', 'dismissed'])
const words = z.string().max(MAX_WORDS, `This is over ${MAX_WORDS.toLocaleString('en-US')} characters. Split it in two.`)
const heading = z.string().transform(oneLine).pipe(anyTitle)
const short = (max: number) => z.string().max(max).transform(oneLine)
const file = z.object({ fileId: recordId, name: z.string().trim().min(1).max(300), size: z.number().int().min(0), text: z.string().max(40), lineCount: z.number().int().min(0).nullable(), truncated: z.boolean(), damaged: z.literal(true).optional() })

const said = {
  title: heading, text: words.optional(), type: type.optional(), source: short(120).optional(), from: short(320).optional(),
  receivedAt: z.iso.datetime().optional(), labels: labels.optional(), files: z.array(file).max(20).optional(),
}
const one = z.object({ requestId, project: recordId, theme: recordId.nullish(), ...said })
const many = z.object({ requestId, project: recordId, theme: recordId.nullish(), items: z.array(z.object(said)).min(1, 'There is nothing to add.').max(MOST_AT_ONCE, `Add at most ${MOST_AT_ONCE} at once.`) })
const theme = z.object({
  requestId, project: recordId, title: heading, body: body.optional(), type: type.optional(), status: status.optional(), priority: priority.optional(), assignee: recordId.nullish(),
  labels: labels.optional(), requirements: links.optional(), workOrders: links.optional(), feedback: links.optional(),
})
const work = z.object({ requestId, project: recordId, from: z.object({ kind: z.enum(['feedback', 'theme']), id: recordId }), make: z.enum(['requirement', 'workOrder']), title: heading })

type Said = z.output<typeof many>['items'][number]
type Links = Partial<Pick<FeedbackTheme, 'status' | 'statusAt' | 'requirements' | 'workOrders'>>

export function createCustomerFeedback({ platform, records, requireReader, store }: Factory): Lane {
  const inProject = within(store)
  const now = () => platform.clock.now().toISOString()

  const add = async (tx: Tx, reader: Reader, project: string, themeId: string | null, item: Said): Promise<Feedback> =>
    (await store.create(tx, reader.workspace, 'feedback', {
      project, title: item.title, body: blocksOfWords(item.text ?? ''), type: item.type ?? 'other', status: 'new', source: item.source ?? '', from: item.from ?? '',
      receivedAt: item.receivedAt ?? now(), theme: themeId, quote: null, labels: item.labels ?? [], files: item.files ?? [], requirements: [], workOrders: [],
    }, reader)).data as Feedback

  return {
    routes(app) {
      app.post('/factory/feedback', oneRecord, async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const { requestId: request, project, theme: themeId, ...item } = one.parse(await c.req.json())
        const feedback = await store.onceFor(reader, { projects: [project], records: [['feedbackThemes', themeId]] }, `feedback:${records.replayKey(reader, request)}`, async tx => {
          await inProject(tx, accountId, 'feedbackThemes', project, [themeId], 'The theme')
          return add(tx, reader, project, themeId ?? null, item)
        })
        return c.json({ feedback })
      })

      app.post('/factory/feedback/many', takesUpTo(MAX_MANY_REQUEST, 'This is too much feedback for one request. Add it in smaller parts.'), async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const { requestId: request, project, theme: themeId, items } = many.parse(await c.req.json())
        const feedback = await store.onceFor(reader, { projects: [project], records: [['feedbackThemes', themeId]] }, `feedback-many:${records.replayKey(reader, request)}`, async tx => {
          await inProject(tx, accountId, 'feedbackThemes', project, [themeId], 'The theme')
          const made: Pick<Feedback, 'id' | 'key'>[] = []
          for (const item of items) {
            const { id, key } = await add(tx, reader, project, themeId ?? null, item)
            made.push({ id, key })
          }
          return made
        })
        return c.json({ feedback })
      })

      app.post('/factory/themes', oneRecord, async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const { requestId: request, feedback = [], ...input } = theme.parse(await c.req.json())
        const made = await store.onceFor(reader, { projects: [input.project], records: [...(input.requirements ?? []).map(id => ['requirements', id] as const), ...(input.workOrders ?? []).map(id => ['workOrders', id] as const), ...feedback.map(id => ['feedback', id] as const)] }, `theme:${records.replayKey(reader, request)}`, async tx => {
          await inProject(tx, accountId, 'requirements', input.project, input.requirements ?? [], 'One of the requirements')
          await inProject(tx, accountId, 'workOrders', input.project, input.workOrders ?? [], 'One of the work orders')
          const members = await inProject(tx, accountId, 'feedback', input.project, feedback, 'Part of the feedback')
          const { data } = await store.create(tx, accountId, 'theme', {
            project: input.project, title: input.title, body: input.body ?? [], type: input.type ?? 'other', status: input.status ?? 'new', statusAt: now(), priority: input.priority ?? 'none',
            assignee: input.assignee ?? null, labels: input.labels ?? [], requirements: input.requirements ?? [], workOrders: input.workOrders ?? [],
          })
          for (const { id } of members) await store.patch(tx, accountId, 'feedback', id, { theme: data.id as string, updatedAt: now() })
          return data
        })
        return c.json({ theme: made })
      })

      app.post('/factory/feedback/work', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const { requestId: request, project, from, make, title } = work.parse(await c.req.json())
        const collection = from.kind === 'theme' ? 'feedbackThemes' : 'feedback'
        const made = await store.onceFor(reader, { projects: [project], records: [[collection, from.id]] }, `feedback-work:${records.replayKey(reader, request)}`, async tx => {
          const [source] = (await inProject(tx, accountId, collection, project, [from.id], from.kind === 'theme' ? 'The theme' : 'The feedback')) as { data: Feedback | FeedbackTheme }[]
          if (!source) throw new HttpError(422, 'link_not_found', 'It is not in this project. Choose another one.')
          const { data } = source
          const quoted = from.kind === 'theme' ? await membersOf(tx, accountId, project, from.id) : [data as Feedback]
          const text = { project, title, body: quotedBody(from.kind === 'theme' ? data.body : [], quoted, data.key), criteria: [] }
          const { data: record } = make === 'requirement'
            ? await store.create(tx, accountId, 'requirement', { ...text, revision: null, revisionMark: null, section: 'features', parent: null })
            : await store.create(tx, accountId, 'workOrder', {
              ...text, type: data.type === 'bug' ? 'fix' : 'build', outOfScope: '', ready: false, repository: null, target: null, pins: null, stage: 'draft', attempts: 0, latestAttempt: null, acceptedAttempt: null, latestDelivery: null,
            })
          const field = make === 'requirement' ? 'requirements' : 'workOrders'
          const linked: Links = { [field]: [...(data[field] ?? []), record.id as string], ...(data.status === 'new' && { status: 'planned', ...(from.kind === 'theme' && { statusAt: now() }) }) }
          await store.patch(tx, accountId, collection, from.id, { ...linked, updatedAt: now() })
          return { [make]: record }
        })
        return c.json(made)
      })
    },
  }

  async function membersOf(tx: Tx, accountId: AccountId, project: string, themeId: string): Promise<Feedback[]> {
    const all = await records.list(accountId, 'feedback', { tx })
    return all.flatMap(({ data, deleted }) => (data && !deleted ? [data as Feedback] : [])).filter(item => item.project === project && item.theme === themeId && item.status !== 'dismissed' && !item.archivedAt)
      .toSorted((a, b) => b.receivedAt.localeCompare(a.receivedAt))
  }
}
