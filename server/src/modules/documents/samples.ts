import type { AccountId, Clock, Tx } from '../../platform/index.ts'
import type { DeckFile } from '../decks/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { DocumentBody } from './model.ts'
import deck from './sampleDeck.json' with { type: 'json' }
import { AGENT, DOCUMENTS_COLLECTION, type Store } from './store.ts'
import type { DocumentKind, VersionContent } from './versions.ts'

const MEMO: DocumentBody = [
  { id: 'sample-m1', type: 'h', text: 'Recommendation' },
  { id: 'sample-m2', type: 'p', text: 'Open the second kitchen. It costs $48,000 to set up and adds about $2,500 a month after costs, so it pays for itself in about 19 months.' },
  { id: 'sample-m3', type: 'h', text: 'Why now' },
  { id: 'sample-m4', type: 'p', text: 'The ovens are full from Thursday to Saturday. Two cafés asked for daily deliveries last month, and the bakery had to turn both down.' },
  { id: 'sample-m5', type: 'h', text: 'What changes each month' },
  { id: 'sample-m6', type: 'table', rows: [['Item', 'Amount'], ['Added sales', '$14,000'], ['Rent', '$2,200'], ['Wages', '$5,400'], ['Ingredients', '$3,900'], ['Left after costs', '$2,500']] },
  { id: 'sample-m7', type: 'h', text: 'Risks' },
  { id: 'sample-m8', type: 'li', text: 'If added sales are a fifth lower, only about $480 a month is left. Agree on orders with both cafés before you sign the lease.' },
  { id: 'sample-m9', type: 'li', text: 'The rent is fixed for three years. Ask for the right to leave after the first year.' },
  { id: 'sample-m10', type: 'h', text: 'Next steps' },
  { id: 'sample-m11', type: 'ol', text: 'Get written orders from the two cafés.' },
  { id: 'sample-m12', type: 'ol', text: 'Ask the landlord about leaving after one year.' },
  { id: 'sample-m13', type: 'ol', text: 'Decide at the next board meeting.' },
]

type Sample = { id: string; kind: DocumentKind; title: string; content: VersionContent }

const SAMPLES: readonly Sample[] = [
  { id: 'sample-memo', kind: 'document', title: 'Second kitchen: client memo', content: { body: MEMO } },
  { id: 'sample-deck', kind: 'deck', title: 'Second kitchen: board deck', content: { design: deck as DeckFile } },
]

export const createSamples = (records: WorkspaceHandle, store: Store, clock: Clock) => async (tx: Tx, accountId: AccountId): Promise<void> => {
  const at = clock.now().toISOString()
  for (const { id, kind, title, content } of SAMPLES) {
    const [created] = await records.mutate(accountId, 'server:documents', [{
      mutationId: `documents:${id}`,
      collection: DOCUMENTS_COLLECTION,
      id,
      op: 'put',
      baseRev: 0,
      data: { ...(kind === 'deck' ? { kind, autoTitle: false, body: [] } : {}), title, owner: null, pinned: false, ...content, visibility: 'Restricted', draft: false, sample: true, createdBy: AGENT, updatedAt: at, updatedBy: AGENT },
    }], { tx })
    if (created?.status !== 'applied') throw new Error(`The sample ${id} was not created: ${created?.status}`)
    await store.versions.add(tx, accountId, id, { kind, reason: 'agent', by: AGENT, rev: created.record.rev, title, content, outside: false })
  }
}
