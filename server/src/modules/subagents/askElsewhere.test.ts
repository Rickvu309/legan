import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { RunSpec } from '../machines/index.ts'
import { asker, askRun, asksOf, office, oldChat, question } from './testing/asks.ts'
import { messagesOf } from './requestUsage.ts'
import { PROGRAMS, type Bench } from './testing/bench.ts'

const PRICES = 'chat-prices00'
const NOT_TAKEN = 5000
type At = Bench['desk']

async function two(second = true) {
  const s = await office()
  await oldChat(s, 'ses-prices00')
  const main = await asker(s)
  const laptop = second ? await s.pair('Laptop') : null
  if (laptop) await s.poll(laptop, { agents: PROGRAMS })
  const began = performance.now()
  const sent = question(s, main, PRICES, 'What does it cost?')
  return { s, main, laptop: laptop!, told: sent.told(), waited: () => performance.now() - began }
}

const asksAt = async (s: Bench, at: At) => (await s.poll(at)).filter(({ sessionId }) => sessionId.startsWith('ask-'))

async function askAt(s: Bench, at: At): Promise<RunSpec> {
  for (let i = 0; i < 400; i++) {
    const [spec] = await asksAt(s, at)
    if (spec) return spec
    await sleep(25)
  }
  throw new Error('No question came to that computer.')
}

async function says(s: Bench, at: At, spec: RunSpec, text: string) {
  const res = await s.call(`/api/runner/runs/${spec.id}/events`, at.token, { leaseToken: spec.leaseToken, events: [{ seq: 1, type: 'started', sessionId: `agent-${spec.id.replace('_', '-')}` }, { seq: 2, type: 'done', text }] })
  assert.equal(res.status, 200, await res.text())
}

test('a question that its computer doesn’t take is answered from the saved messages on another computer, and never twice', async () => {
  const { s, main, laptop, told, waited } = await two()
  const saved = await askAt(s, laptop)
  assert.ok(waited() >= NOT_TAKEN - 100 && waited() < NOT_TAKEN + 4000, `${waited()}`)
  assert.deepEqual([saved.ask ?? null, saved.mode], [null, 'chat'])
  await says(s, laptop, saved, 'It says 700.')
  assert.match((await told).text, /It could read only the messages of that chat, not its files\.[\s\S]*It says 700\./)
  assert.deepEqual(await asksAt(s, s.desk), [], 'the first computer comes back and gets nothing')
  assert.deepEqual((await asksOf(s, main)).map(({ tries }) => tries), [2])
  assert.equal(await messagesOf(s.platform.db, s.runs.line, s.me, main.id), 1)
})

test('a computer that takes the question in the last moment is the one that answers', async () => {
  const { s, main, laptop, told } = await two()
  const { asks } = s.runs
  const { plan } = asks
  const taken: RunSpec[] = []
  asks.plan = async (accountId, person, where) => {
    const made = await plan(accountId, person, where)
    if (where.notOn) taken.push(await askRun(s))
    return made
  }
  while (!taken.length) await sleep(25)
  await sleep(300)
  assert.deepEqual(await asksAt(s, laptop), [])
  await s.done(taken[0]!, { text: 'It costs 700.' })
  const { text } = await told
  assert.match(text, /It costs 700\./)
  assert.doesNotMatch(text, /only the messages/)
  assert.deepEqual((await asksOf(s, main)).map(({ tries }) => tries), [1])
})

test('without another computer the question waits for the one it went to', async () => {
  const { s, main, told, waited } = await two(false)
  await sleep(NOT_TAKEN + 500)
  assert.ok(waited() > NOT_TAKEN)
  const copy = await askRun(s)
  assert.equal(copy.ask, 'fork')
  await s.done(copy, { text: 'It costs 700.' })
  assert.match((await told).text, /It costs 700\./)
  assert.deepEqual((await asksOf(s, main)).map(({ tries }) => tries), [1])
})
