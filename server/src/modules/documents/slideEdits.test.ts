import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId, Queryable, Tx } from '../../platform/index.ts'
import type { DecksHandle } from '../decks/index.ts'
import { createSlideEdits } from './slideEdits.ts'
import type { Store } from './store.ts'

test('a save answers with exactly what it wrote, also when someone saves again right after it', async () => {
  let doc = { id: 'deck-1', rev: 4, content: { design: 'old' } }
  const store = {
    remembered: async () => null,
    remember: async () => {},
    read: async () => doc,
    writing: async (_account: AccountId, _id: string, work: (tx: Tx) => Promise<unknown>) => {
      const result = await work({} as Tx)
      doc = { ...doc, rev: 6, content: { design: 'someone else’s' } }
      return result
    },
    commit: async (_tx: Tx, _account: AccountId, _doc: unknown, next: { design: string }) => {
      doc = { ...doc, rev: 5, content: next }
      return { status: 'applied', rev: 5 }
    },
  } as unknown as Store
  const decks = { edit: async () => ({ status: 'saved', deck: 'mine' }) } as unknown as DecksHandle
  const answer = await createSlideEdits({} as Queryable, store, decks, { replayKey: (_, id) => id })({ workspace: 'acct_1' as AccountId, person: 'acct_1' as AccountId }, 'deck-1', { requestId: 'r1', edit: { kind: 'text', node: 'a', was: 'x', text: 'y' } })
  assert.deepEqual([answer.status, answer.doc.rev, answer.doc.content], ['saved', 5, { design: 'mine' }])
})
