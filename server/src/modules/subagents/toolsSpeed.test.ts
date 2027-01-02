import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bench } from './testing/bench.ts'
import { toolsOf } from './testing/tools.ts'

const ONCE = 15
const FOR_EACH = 2

test('a check of ten sub-agents asks the database a fixed number of times for each', async () => {
  const s = await bench()
  const main = await s.main()
  const { begin, says } = await toolsOf(s, main.id)
  for (let i = 0; i < 9; i++) {
    await begin({ key: `k${i}` })
    const spec = await s.works((await s.subagents.list(s.me, main.id as Parameters<typeof s.subagents.list>[1])).at(-1)!.run)
    await s.done(spec)
  }
  await begin({ key: 'last' })
  const { query } = s.platform.db
  let asked = 0
  s.platform.db.query = ((...given: Parameters<typeof query>) => { asked++; return query.apply(s.platform.db, given) }) as typeof query
  await says('check_subagents')
  s.platform.db.query = query
  assert.ok(asked <= ONCE + FOR_EACH * 10, String(asked))
})
