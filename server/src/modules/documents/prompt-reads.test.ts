import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import type { WorkspaceHandle, WorkspaceRecord } from '../workspace/index.ts'
import listed from './promptReads.json' with { type: 'json' }
import { docState } from './store.ts'
import { templateChoices, templateFacts, toolTemplateRules } from './templates.ts'

const FULL: Record<string, Record<string, Record<string, unknown>>> = {
  documents: { d1: { title: 'Plan', kind: 'document', body: [], template: 't1', fields: { client: 'Acme' } }, d2: { title: 'Deck', kind: 'deck', slides: [] } },
  documentTemplates: { t1: { name: 'Letter', standard: 'ISO', summary: 'Short', fields: [{ id: 'client', label: 'Client' }], guidelines: ['g1'] } },
  documentGuidelines: { g1: { name: 'Tone', text: 'Be brief' } },
}
const FIX = 'A run’s instructions read other fields than promptReads.json lists. List them there and in app/src/lib/remote/runReads.ts, or Send can start a run before they are saved.'

test('a run’s document instructions read the fields promptReads.json lists, which Send in the app waits for', async () => {
  const reads: Record<string, Set<string>> = {}
  const account = 'acct_1' as AccountId
  for (const empty of [false, true]) {
    const records = Object.entries(FULL).flatMap(([collection, rows]) => Object.entries(rows).map(([id, row]) => ({
      collection, id, rev: 1, deleted: false,
      data: new Proxy(empty ? (collection === 'documents' ? { template: 't1' } : {}) : row, {
        get(target, field, self) {
          if (typeof field === 'string') (reads[collection] ??= new Set()).add(field)
          return Reflect.get(target, field, self)
        },
      }),
    }) as unknown as WorkspaceRecord))
    const handle = {
      get: async (_account: AccountId, collection: string, id: string) => records.find(r => r.collection === collection && r.id === id) ?? null,
      list: async (_account: AccountId, collection: string) => records.filter(r => r.collection === collection),
    } as unknown as WorkspaceHandle
    for (const record of records.filter(r => r.collection === 'documents')) await templateFacts(handle, account, docState(record)!)
    await templateChoices(handle, account)
    await toolTemplateRules(handle, account, 't1')
  }
  assert.deepEqual(Object.fromEntries(Object.entries(reads).map(([collection, fields]) => [collection, [...fields].toSorted()])), listed, FIX)
})
