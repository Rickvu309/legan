import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { sentFor, type DeleteCase } from '../../../lib/remote/testing/deletes.ts'
import { deleteSnapshot, withoutDocument } from './documentState.ts'

const { now, cases } = JSON.parse(readFileSync(new URL('../../../../../server/src/modules/workspace/lifecycleRules.json', import.meta.url), 'utf8')) as { now: string; cases: DeleteCase[] }

for (const one of cases.filter(({ delete: { collection }, serverOnly }) => collection === 'documents' && !serverOnly)) {
  test(`the page deletes as the shared table says: ${one.name}`, () => {
    const { delete: { id }, gone, changed, bin } = one
    assert.deepEqual(sentFor(one, state => {
      const entry = deleteSnapshot(state, id, Date.parse(now))!
      return { ...(entry.personal && { deletedDocuments: [entry] }), ...withoutDocument(state, id, entry.projects) }
    }), { gone: gone.toSorted(), changed, bin })
  })
}
