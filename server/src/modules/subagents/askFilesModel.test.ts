import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId } from '../../platform/index.ts'
import { mark, sendWith } from './testing/askFiles.ts'
import { asker, askRun, office, refusal } from './testing/asks.ts'
import { makes } from './testing/makes.ts'
import { TO } from './testing/work.ts'

const HOUR = 3_600_000
const SONNET = 'claude-sonnet-5-6'
const OPUS = 'claude-opus-5-6'

for (const isMarked of [false, true]) for (const [ran, goes] of [[SONNET, true], [OPUS, false]] as const) for (const kind of ['ask', 'review'] as const) {
  test(`nobody named a model and that chat ran on ${ran}: after the weekly limit of Opus ${kind === 'ask' ? 'a question' : 'a review'} with a file${isMarked ? ' from someone else' : ''} ${goes ? 'goes on' : 'is refused, with the time'}`, async () => {
    const s = await office()
    const old = await s.main({ sessionId: TO, message: 'How much is it?' })
    await s.report(old, [{ type: 'started', sessionId: 'agent-own', model: ran }, { type: 'done', text: 'It costs 700.' }])
    s.platform.clock.advance(1)
    const other = await s.main({ pick: { agent: 'claude', model: OPUS, chosen: true } })
    const resetsAt = new Date(s.platform.clock.now().getTime() + 48 * HOUR).toISOString()
    await s.report(other, [{ type: 'failed', error: 'Limit', reason: 'plan_limit', limit: { window: 'seven_day_opus', resetsAt } }])
    s.platform.clock.advance(1)
    const main = await asker(s)
    const fileId = await makes(s, main, 'plan.md', 'The plan: 700.') as FileId
    if (isMarked) await mark(s, { fileId, path: 'plan.md' })
    const sent = sendWith(s, main, ['plan.md'], kind)
    if (!goes) {
      const text = await refusal(sent)
      return assert.ok(text.includes('at its plan limit until 2026-01-03 00:00 UTC'), text)
    }
    const copy = await askRun(s)
    assert.match(copy.prompt, /The plan: 700\./)
    assert.equal(copy.mode, isMarked ? 'outside' : 'work')
    await s.done(copy, { text: 'Agreed' })
    assert.ok(!(await sent.told()).isError)
  })
}
