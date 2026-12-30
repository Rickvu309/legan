import assert from 'node:assert/strict'
import { test } from 'node:test'
import { writers } from './testing/writers.ts'

test('times', async t => {
  const s = await writers(t, { together: false })
  const said: string[] = []
  for (const [count, hasIds] of [[16000, true], [8000, false]] as const) {
    const items = (text: string) => Array.from({ length: count }, (_, i) => ({ ...(hasIds && { id: `r-${i}` }), who: 'mv', text: `${text} ${i}` }))
    for (let round = 0; round < 3; round++) {
      const id = `c-${count}-${round}`
      await s.records.mutate(s.owner, 'browser', s.mutations([['put', 'activity', id, { kind: 'comment', who: 'mv', text: 'x', replies: items('a') }]]))
      const start = performance.now()
      const [answer] = await s.records.mutate(s.owner, 'browser', s.mutations([['patch', 'activity', id, { replies: items('b') }]]))
      said.push(`${count} ${hasIds ? 'with ids' : 'without ids'}: ${Math.round(performance.now() - start)} ms ${answer?.status}`)
    }
  }
  assert.fail(said.join(' | '))
})
