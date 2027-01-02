import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { sentFor, type DeleteCase } from '../../lib/remote/testing/deletes.ts'
import { detachIssue } from './lifecycle.ts'

const { cases } = JSON.parse(readFileSync(new URL('../../../../server/src/modules/workspace/lifecycleRules.json', import.meta.url), 'utf8')) as { cases: DeleteCase[] }

for (const one of cases.filter(({ delete: { collection } }) => collection === 'issues')) {
  test(`the page deletes as the shared table says: ${one.name}`, () => {
    const { delete: { id }, gone, changed, bin } = one
    assert.deepEqual(sentFor(one, state => detachIssue(state, state.issues.find(issue => issue.id === id)!).changes), { gone: gone.toSorted(), changed, bin })
  })
}
