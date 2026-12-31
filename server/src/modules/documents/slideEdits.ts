import { z } from 'zod'
import { HttpError, whole, type AccountId, type Queryable } from '../../platform/index.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
import type { DecksHandle } from '../decks/index.ts'
import { withoutControls } from './inline.ts'
import { notFound, type DocState, type Store } from './store.ts'

const MAX_TEXT = 5_000
const MAX_SERIES = 30
const MAX_VALUES = 200
const TRIES = 4

const series = z.array(z.object({ name: z.string().max(MAX_TEXT), values: z.array(z.number().nullable()).max(MAX_VALUES) })).max(MAX_SERIES)
const node = z.string().min(1).max(200)

export const slideEditBody = z.object({
  requestId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,100}$/),
  edit: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('text'), node, was: z.string().max(100_000), text: z.string().max(100_000).transform(text => withoutControls(whole(text))) }),
    z.object({ kind: z.literal('chart'), node, categories: z.array(z.string().max(MAX_TEXT)).max(MAX_VALUES), was: series, series }),
  ]),
})

type SlideEditInput = z.infer<typeof slideEditBody>
type DesignedDoc = DocState & { content: { design: Parameters<DecksHandle['edit']>[1] } }

const busy = () => new HttpError(409, 'document_changed', 'The slides are changing right now. Try again in a moment.')

export function createSlideEdits(db: Queryable, store: Store, decks: DecksHandle, records: Pick<WorkspaceHandle, 'replayKey'>) {
  const current = async (accountId: AccountId, documentId: string): Promise<DesignedDoc> => {
    const doc = await store.read(accountId, documentId)
    if (!doc || !('design' in doc.content)) throw notFound()
    return doc as DesignedDoc
  }

  return async (reader: Reader, documentId: string, { requestId, edit }: SlideEditInput): Promise<{ status: 'saved' | 'changed'; doc: DesignedDoc }> => {
    const { workspace: accountId, person: by } = reader
    const key = `slide:${records.replayKey(reader, requestId)}`
    for (let tried = 0; tried < TRIES; tried++) {
      const doc = await current(accountId, documentId)
      if (await store.remembered(db, accountId, key)) return { status: 'saved', doc }
      const outcome = await decks.edit(accountId, doc.content.design, edit)
      if (outcome.status === 'changed') return { status: 'changed', doc }
      if (outcome.status === 'refused') throw new HttpError(422, 'edit_refused', outcome.why)
      const saved = await store.writing(reader, documentId, async (tx): Promise<DesignedDoc | 'before' | null> => {
        if (await store.remembered(tx, accountId, key)) return 'before'
        const now = await store.read(accountId, documentId, { tx })
        if (!now) throw notFound()
        if (now.rev !== doc.rev) return null
        const done = await store.commit(tx, accountId, now, { design: outcome.deck }, { seen: doc, origin: 'browser', by, reason: 'saved' })
        if (done.status === 'conflict') return null
        await store.remember(tx, accountId, key, { rev: done.rev })
        return { ...doc, rev: done.rev, content: { design: outcome.deck } }
      })
      if (saved) return { status: 'saved', doc: saved === 'before' ? await current(accountId, documentId) : saved }
    }
    throw busy()
  }
}
