import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { RunId } from '../../../platform/index.ts'
import { waitFor } from '../../../platform/testing/index.ts'
import { endRun } from '../../runs/testing/turns.ts'
import type { Sent } from '../answers.ts'
import { factoryDesk } from '../testing/factoryDesk.ts'
import type { Parts } from '../types.ts'

type Data = Record<string, unknown>
const lines: string[] = []
const say = (...words: unknown[]) => void lines.push(words.map(one => typeof one === 'string' ? one : JSON.stringify(one)).join(' '))
const within = async (ms: number, sent: Promise<Sent>): Promise<string> => {
  const at = performance.now()
  sent.catch(() => {})
  const got = await Promise.race([sent, new Promise<null>(r => setTimeout(r, ms, null))])
  return got ? `${Math.round(performance.now() - at)} ms: ${got.content[0].text}` : `NO ANSWER in ${ms} ms`
}
const issue = (project: string, more: Data = {}) => ({ title: `Issue of ${project}`, team: null, status: 'todo', project, labels: [], ...more })
async function desk(t: TestContext, through?: (parts: Parts) => Parts) {
  const s = await factoryDesk(t, through && { through })
  await s.put(s.place, [['issues', 'A-1', issue('launch')], ['issues', 'A-2', issue('later')]])
  let n = 0
  const poke = () => s.put(s.place, [['issues', `P-${++n}`, issue('later')]])
  const cursorOf = async (id?: string, use = s.full.use) => (await use('wait', id ? { id } : {})).structuredContent?.['cursor']
  return { ...s, poke, cursorOf }
}

for (const during of [false, true]) test(`Q a second question on the same attempt ${during ? 'while a wait rests' : 'between two calls'}`, async t => {
  const s = await desk(t)
  const { order } = await s.plan('launch')
  await s.page(`/work-orders/${order.id}/ready`, {})
  const attempt = await s.build('launch', order, { state: 'waiting_input', shown: null })
  const r1 = await s.chat(`ses-${order.id}`) as RunId
  await endRun(s.c.db, r1, { state: 'waiting_input', question: 'One?' })
  await s.save('patch', 'workAttempts', attempt, { run: r1 })
  const first = await s.full.use('wait', {})
  const [cursor, byOrder] = [first.structuredContent?.['cursor'], await s.cursorOf(order.id)]
  const next = (await s.runs.answer(s.place, r1, { startedBy: s.owner.person, text: 'Yes' })).id
  await endRun(s.c.db, next, { state: 'waiting_input', question: 'Two?' })
  const again = async () => {
    await s.save('patch', 'workAttempts', attempt, { state: 'running', run: next })
    await s.save('patch', 'workOrders', order.id, { stage: 'running' })
    await s.save('patch', 'workAttempts', attempt, { state: 'waiting_input' })
    await s.save('patch', 'workOrders', order.id, { stage: 'needs_input' })
  }
  say('Q', during, 'first', first.content[0].text)
  if (!during) await again()
  const sent = within(8_000, s.full.use('wait', { cursor }))
  if (during) {
    await waitFor('listen', () => s.records.listenerCount() > 0)
    await new Promise(r => setTimeout(r, 100))
    await again()
  }
  say('Q', during, 'no id:', await sent)
  say('Q', during, 'fresh look without a cursor:', (await s.full.use('wait', {})).content[0].text)
  say('Q', during, 'by order (control):', await within(6_000, s.full.use('wait', { id: order.id, cursor: byOrder })))
})

test('Z report', () => assert.fail(`REPORT\n${lines.join('\n')}\nEND`))
