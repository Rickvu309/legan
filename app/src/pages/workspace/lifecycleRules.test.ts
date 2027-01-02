import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { sentFor, type DeleteCase } from '../../lib/remote/testing/deletes.ts'
import { detachProject } from './projectDelete.ts'

const { cases } = JSON.parse(readFileSync(new URL('../../../../server/src/modules/workspace/lifecycleRules.json', import.meta.url), 'utf8')) as { cases: DeleteCase[] }

for (const one of cases.filter(({ delete: { collection } }) => collection === 'projects')) {
  test(`the page deletes as the shared table says: ${one.name}`, () => {
    const { delete: { id }, gone, changed, bin } = one
    assert.deepEqual(sentFor(one, state => detachProject(state, id)!.changes), { gone: gone.toSorted(), changed, bin })
  })
}
