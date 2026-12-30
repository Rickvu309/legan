import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { SHARED, account, bench } from './testing/router.ts'

const CODEX = `codex/mark/${'d'.repeat(64)}`
const OPENING = 'Ngân sách là 12.400.000 đ.'
const ANSWER = 'Ngân sách đúng là 15.000.000 đ.'
const SECOND = 'Tiền thuê là 9.100.000 đ.'
const DONE = { type: 'done', text: 'Xong.' }

const numberOf = (requestId: string) => Number(requestId.split('_')[1])

async function chat(agreed: readonly number[] = [2]) {
  const s = await bench()
  const desk = await s.computer('Desk', [account('claude', 'c'.repeat(64)), account('codex', 'd'.repeat(64), { fingerprint: 'b'.repeat(64) })])
  await s.set({ machine: desk.machineId })
  const gone = new Set<number>()
  const alone = new Set<number>()
  s.runs.material(async (_tx, { requestId }) => (alone.has(numberOf(requestId)) ? 'alone' : agreed.includes(numberOf(requestId)) ? { text: 'Agreed', given: [] } : null))
  s.runs.standing(async (tx, _account, runs) => {
    const { rows } = await tx.query<{ request_id: string }>('select request_id from runs_runs where id = any($1)', [runs.map(run => run.id)])
    return !rows.some(row => gone.has(numberOf(row.request_id)))
  })
  let programs = 0
  const send = (n: number, who: 'claude' | 'codex') => s.start({ sessionId: 'talk', requestId: `channels:inb_${n}`, message: `Tin ${n}`, pick: { source: who === 'claude' ? SHARED : CODEX } })
  const take = async () => {
    for (let looks = 0; looks < 3; looks += 1) {
      const [spec] = await s.claim(desk)
      if (spec) return spec
    }
    throw new Error('nothing was claimed')
  }
  const end = async (spec: RunSpec, last: object = DONE) => {
    const sessionId = spec.resumeSessionId ?? `program-${programs += 1}`
    assert.equal((await s.report(desk.token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId }, { seq: 2, ...last }])).status, 200)
  }
  const say = async (n: number, who: 'claude' | 'codex', text = 'Xong.') => {
    await send(n, who)
    const spec = await take()
    await end(spec, { type: 'done', text })
    return spec
  }
  return { ...s, desk, gone, alone, send, take, end, say }
}

const has = (spec: RunSpec, text: string) => spec.prompt.includes(text)

test('a conversation that was told an answer on its way back starts anew once the agreement behind the answer is gone, and only once', async () => {
  const s = await chat()
  await s.say(1, 'claude', OPENING)
  await s.say(2, 'codex', ANSWER)
  const back = await s.say(3, 'claude')
  assert.deepEqual([back.resumeSessionId, has(back, ANSWER)], ['program-1', true])
  s.gone.add(2)
  const next = await s.say(4, 'claude')
  assert.deepEqual([next.resumeSessionId, has(next, ANSWER), has(next, OPENING), has(next, 'Tin 4')], [undefined, false, true, true])
  const last = await s.say(5, 'claude')
  assert.deepEqual([last.resumeSessionId, has(last, ANSWER)], ['program-3', false])
})

test('a conversation that was told an answer when it began starts anew once the agreement behind the answer is gone, and only once', async () => {
  const s = await chat([1])
  await s.say(1, 'codex', ANSWER)
  assert.ok(has(await s.say(2, 'claude'), ANSWER))
  s.gone.add(1)
  const next = await s.say(3, 'claude')
  assert.deepEqual([next.resumeSessionId, has(next, ANSWER), has(next, 'Tin 1'), has(next, 'Tin 3')], [undefined, false, true, true])
  assert.equal((await s.say(4, 'claude')).resumeSessionId, 'program-3')
})

test('an answer that came while the message was being written is known too', async () => {
  const s = await chat()
  await s.say(1, 'claude', OPENING)
  await s.send(2, 'codex')
  let between = false
  s.runs.promptRules(async (_account, { requestId }) => {
    if (requestId === 'channels:inb_3' && !between) {
      between = true
      await s.end(await s.take(), { type: 'done', text: ANSWER })
    }
    return null
  })
  const back = await s.say(3, 'claude')
  assert.deepEqual([between, back.resumeSessionId, has(back, ANSWER)], [true, 'program-1', true])
  s.gone.add(2)
  const next = await s.say(4, 'claude')
  assert.deepEqual([next.resumeSessionId, has(next, ANSWER)], [undefined, false])
})

test('no message is taken while another one of its chat waits or runs', async () => {
  const s = await chat()
  await s.say(1, 'claude', OPENING)
  await s.send(2, 'codex')
  await assert.rejects(s.send(3, 'claude'), { code: 'session_busy' })
  const spec = await s.take()
  await assert.rejects(s.send(3, 'claude'), { code: 'session_busy' })
  await s.end(spec)
  await s.send(3, 'claude')
})

for (const [where, told] of [['the conversation did not hear it yet', false], ['the conversation heard it before', true], ['the message begins a conversation', null]] as const) test(`a message that waits goes out without an answer whose agreement is gone since: ${where}`, async () => {
  const s = await chat()
  if (told !== null) await s.say(1, 'claude', OPENING)
  await s.say(2, 'codex', ANSWER)
  if (told) await s.say(3, 'claude')
  const { id } = await s.send(4, 'claude')
  const { rows: [kept] } = await s.platform.db.query<{ text: string }>("select concat(prompt, fresh_prompt) as text from runs_runs where id = $1", [id])
  assert.ok(kept?.text.includes(ANSWER))
  s.gone.add(2)
  const spec = await s.take()
  assert.deepEqual([spec.id, spec.resumeSessionId, has(spec, ANSWER), has(spec, 'Tin 4')], [id, told === false ? 'program-1' : undefined, false, true])
})

test('of two agreements only the one that is gone takes its answer along', async () => {
  const s = await chat([2, 3])
  await s.say(1, 'claude', OPENING)
  await s.say(2, 'codex', ANSWER)
  await s.say(3, 'codex', SECOND)
  const back = await s.say(4, 'claude')
  assert.deepEqual([has(back, ANSWER), has(back, SECOND)], [true, true])
  s.gone.add(3)
  const next = await s.say(5, 'claude')
  assert.deepEqual([next.resumeSessionId, has(next, ANSWER), has(next, SECOND)], [undefined, true, false])
  assert.equal((await s.say(6, 'claude')).resumeSessionId, 'program-3')
})

test('an agreement that stands changes neither the text nor the conversation', async () => {
  const seen = await Promise.all([[2], []].map(async agreed => {
    const s = await chat(agreed)
    await s.say(1, 'claude', OPENING)
    await s.say(2, 'codex', ANSWER)
    return [await s.say(3, 'claude'), await s.say(4, 'claude')].map(({ prompt, resumeSessionId }) => [prompt, resumeSessionId])
  }))
  assert.deepEqual(seen[0], seen[1])
  assert.deepEqual(seen[0]?.map(([, program]) => program), ['program-1', 'program-1'])
})

test('a message that stands alone goes on in a conversation that only heard of an agreement', async () => {
  const s = await chat()
  await s.say(1, 'claude', OPENING)
  await s.say(2, 'codex', ANSWER)
  await s.say(3, 'claude')
  s.alone.add(4)
  assert.equal((await s.say(4, 'claude')).resumeSessionId, 'program-1')
})

test('what a run was given names no agreement', async () => {
  const s = await chat()
  await s.say(1, 'claude', OPENING)
  await s.say(2, 'codex', ANSWER)
  const { id } = await s.say(3, 'claude')
  for (const options of [{}, { currentOnly: true }]) assert.deepEqual(await s.runs.givenTo(s.person.accountId, id as RunId, options), [])
})
