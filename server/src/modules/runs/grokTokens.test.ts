import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TokenCounts } from '../../../../shared/index.ts'
import { asGrok, GROK, grokBench } from './testing/grok.ts'
import { ownTokens, type JobBefore } from './tokens.ts'

const FIRST: TokenCounts = { fresh: 60, cached: 40, written: 0, output: 20 }
const LESS: TokenCounts = { fresh: 10, cached: 5, written: 0, output: 3 }
const MORE: TokenCounts = { fresh: 600, cached: 400, written: 0, output: 200 }
const MODEL = 'grok-build-1'
const total = (counts: TokenCounts) => ({ [MODEL]: counts })
const before = (counts: TokenCounts | null, finished = true): JobBefore[] => [{ began: true, finished, cost: 0.5, total: counts && total(counts) }]

test('Grok Build counts each run by itself, so a run that goes on with a conversation keeps its whole count', () => {
  for (const [what, counts, earlier] of [
    ['the same count as before', FIRST, before(FIRST)],
    ['more than before', MORE, before(FIRST)],
    ['less than before', LESS, before(FIRST)],
    ['after a run that was cut', FIRST, before(LESS, false)],
    ['after a run without a count', FIRST, before(null)],
    ['with no earlier run known', FIRST, []],
  ] as const) {
    assert.deepEqual(ownTokens({ total: total(counts) }, { agent: GROK, resumed: true, before: earlier }), total(counts), what)
  }
  assert.deepEqual(ownTokens({ total: total(FIRST) }, { agent: GROK, resumed: false, before: [] }), total(FIRST))
})

async function talk(endings: object[]) {
  const s = await grokBench()
  const desk = await s.computer('Desk')
  const seen: { tokens: unknown; costUsd: number | null }[] = []
  for (const ending of endings) {
    const { id } = await s.start({ sessionId: 'talk' })
    const spec = (await s.claim(desk)).find(one => one.id === id)
    assert.ok(spec)
    await asGrok(s.platform.db, id)
    await s.finish(desk, id, spec.leaseToken, { type: 'done', text: 'Done.', ...ending })
    const { tokens, costUsd } = await s.run(id)
    seen.push({ tokens, costUsd })
    await s.platform.db.query("update runs_runs set agent = 'claude' where id = $1", [id])
  }
  return seen
}

test('each run of Grok Build in a conversation stores its own count and its own cost', async () => {
  const ending = { tokens: { total: total(FIRST), turn: FIRST }, costUsd: 0.02 }
  const mine = { tokens: [{ model: MODEL, ...FIRST }], costUsd: 0.02 }
  assert.deepEqual(await talk([ending, ending]), [mine, mine])
})

test('a run of Grok Build that names no cost has none, also after one that did', async () => {
  const counted = { tokens: { total: total(FIRST) } }
  assert.deepEqual((await talk([counted, { ...counted, costUsd: 0.02 }, counted])).map(({ costUsd }) => costUsd), [null, 0.02, null])
})
