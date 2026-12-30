import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { setPollHold } from '../machines/index.ts'
import { PROMPT_BREAK } from './prompt.ts'
import { CLAUDE, setup } from './testing/setup.ts'

const BESIDE = { text: 'Beside the request', given: ['SAID-1'] }

test('material is asked for each time a run is sent to its computer or tried again, and the run keeps no copy', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  await s.poll(token)
  let material = BESIDE
  const asked: (string | null)[] = []
  s.runs.material(async (_tx, run) => {
    asked.push(run.requestId)
    return material
  })
  const { id } = await s.start(accountId, { requestId: 'channels:inb_1' })
  const [first] = await s.claim(token)
  assert.match(first?.prompt ?? '', /Tóm tắt hợp đồng\n\nBeside the request$/)
  assert.ok((await s.runs.givenTo(accountId, id)).includes('SAID-1'), 'what stands behind the material counts as given')
  assert.deepEqual((await s.platform.db.query("select 1 from runs_runs where strpos(to_jsonb(runs_runs)::text, 'Beside the request') > 0")).rows, [])
  material = { ...BESIDE, text: 'Changed since' }
  s.platform.clock.advance(20_000)
  const [again] = await s.claim(token)
  assert.equal(again?.id, id)
  assert.match(again?.prompt ?? '', /Tóm tắt hợp đồng\n\nChanged since$/)
  assert.deepEqual(asked, ['channels:inb_1', 'channels:inb_1'])
  let spec: typeof again | undefined = again
  for (const requestId of ['again-1', 'again-2']) {
    assert.ok(spec)
    assert.equal((await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'failed', error: 'Out of credit' }])).status, 200)
    assert.notEqual((await s.runs.rerun(accountId, spec.id, { startedBy: accountId, requestId })).id, id)
    spec = (await s.claim(token))[0]
  }
  assert.deepEqual(asked.slice(2), ['channels:inb_1', 'channels:inb_1'], 'work that is tried again is known by the first try')
})

test('work is given what stands behind a document that its material was made from', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  await s.poll(token)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'm-1', collection: 'issues', id: 'ISS-1', op: 'put', data: { title: 'Pay' } as never }, { mutationId: 'm-0', collection: 'issues', id: 'PAY-1', op: 'put', data: { title: 'Pay', importedPrivate: true } as never }, { mutationId: 'm-2', collection: 'documents', id: 'doc-1', op: 'put', data: { title: 'Memo', issue: 'ISS-1', copiedFor: ['ISS-2', 'unknown'], body: [] } as never }])
  s.runs.material(async () => ({ text: 'Beside the request', given: ['doc-1'] }))
  const { id } = await s.start(accountId, { requestId: 'channels:inb_1' })
  await s.claim(token)
  assert.deepEqual((await s.runs.givenTo(accountId, id)).toSorted(), ['ISS-1', 'ISS-2', 'doc-1', 'unknown'])
  assert.equal((await s.runs.closedRuns(accountId, [id])).has(id), true, 'a list that is not whole')
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'm-3', collection: 'issues', id: 'ISS-3', op: 'put', data: { title: 'Lunch' } as never }, { mutationId: 'm-4', collection: 'documents', id: 'doc-1', op: 'put', data: { title: 'Memo', issue: 'ISS-3', body: [] } as never }])
  assert.equal((await s.runs.closedRuns(accountId, [id])).has(id), true, 'also after the document was moved')
})

test('a lookup that fails holds back only its own work, and that work starts once the lookup answers', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  await s.poll(token)
  let fails = true
  s.runs.material(async (tx, run) => {
    if (run.requestId !== 'channels:inb_1') return null
    if (fails) await tx.query('select 1 / 0')
    return BESIDE
  })
  const { id } = await s.start(accountId, { requestId: 'channels:inb_1', sessionId: 'ses_1' })
  const other = await s.start(accountId, { requestId: 'other', sessionId: 'ses_2' })
  assert.deepEqual((await s.claim(token)).map(run => run.id), [other.id])
  assert.equal((await s.runs.get(accountId, id))?.state, 'queued')
  fails = false
  const [first] = await s.claim(token)
  assert.equal(first?.id, id)
  fails = true
  s.platform.clock.advance(20_000)
  assert.ok(!(await s.claim(token)).some(run => run.id === id), 'it is not sent again without its text')
  assert.equal((await s.runs.get(accountId, id))?.state, 'running')
  fails = false
  const again = (await s.claim(token)).find(run => run.id === id)
  assert.match(again?.prompt ?? '', /Beside the request$/)
  assert.notEqual(again?.leaseToken, first?.leaseToken)
})

test('work that somebody else tries again goes without the material', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  await s.poll(token)
  s.runs.material(async () => BESIDE)
  await s.start(accountId, { requestId: 'channels:inb_1' })
  const [first] = await s.claim(token)
  assert.ok(first)
  await s.report(token, first.id, first.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'failed', error: 'Out of credit' }])
  await s.runs.rerun(accountId, first.id, { startedBy: accountId, requestId: 'again-1' })
  await s.platform.db.query("update runs_runs set started_by = 'acc_other' where id = $1", [first.id])
  const [again] = await s.claim(token)
  assert.match(again?.prompt ?? '', /Tóm tắt hợp đồng$/)
})

test('a request that is held looks once more for the text of work it sends again, and only once while the lookup fails', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  await s.poll(token)
  let looks = 0
  let fails = 0
  s.runs.material(async () => {
    looks += 1
    if (looks <= fails) throw new Error('The lookup failed')
    return BESIDE
  })
  const { id } = await s.start(accountId, { requestId: 'channels:inb_1' })
  const claimHeld = async (failing: number) => {
    s.platform.clock.advance(20_000)
    looks = 0
    fails = failing
    return [(await s.claim(token)).map(run => run.id), looks]
  }
  assert.deepEqual((await s.claim(token)).map(run => run.id), [id])
  setPollHold(s.platform, 3500)
  assert.deepEqual(await claimHeld(1), [[id], 2])
  assert.deepEqual(await claimHeld(Infinity), [[], 2])
  assert.equal((await s.runs.get(accountId, id))?.state, 'running')
})

test('ten minutes after its lookup first failed, work ends and says what to do; how long it waited before does not count', async () => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  await s.poll(token)
  let fails = true
  s.runs.material(async () => {
    if (fails) throw new Error('The lookup failed')
    return BESIDE
  })
  const stateOf = async (id: RunId) => (await s.runs.get(accountId, id))?.state
  const { id } = await s.start(accountId, { requestId: 'channels:inb_1' })
  s.platform.clock.advance(60 * 60_000)
  assert.deepEqual(await s.claim(token), [])
  assert.equal(await stateOf(id), 'queued')
  fails = false
  const [first] = await s.claim(token)
  assert.equal(first?.id, id)
  fails = true
  s.platform.clock.advance(20 * 60_000)
  assert.deepEqual(await s.claim(token), [])
  assert.equal(await stateOf(id), 'running', 'the count begins again after a lookup that answered')
  s.platform.clock.advance(9 * 60_000)
  assert.deepEqual(await s.claim(token), [])
  assert.equal(await stateOf(id), 'running')
  s.platform.clock.advance(2 * 60_000)
  assert.deepEqual(await s.claim(token), [])
  const ended = await s.runs.get(accountId, id)
  assert.deepEqual([ended?.state, ended?.error], ['failed', 'Legan couldn’t read what you agreed to, so this did not start. Send it again.'])
})

const SESSION = '0b9f5a52-7c55-4f0e-9d0e-2f8a4f1f6a11'
const OTHER_SESSION = '0b9f5a52-7c55-4f0e-9d0e-2f8a4f1f6a12'
const FAILED = { type: 'failed', error: 'Out of credit' }
const QUESTION = 'I’m not sure what we agreed for this. Please write the whole request in one sentence.'
const AGENTS = [CLAUDE, { id: 'codex', name: 'Codex', version: '0.177.3' }]
const times = (prompt: string) => prompt.split('Agreed').length - 1

async function followed() {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token, machineId } = await s.pair(accountId)
  const claim = async (from: string) => (await s.poll(from, [], AGENTS)).flatMap(command => command.type === 'run' ? [command.run] : [])
  await claim(token)
  const answers: Record<string, string | null> = { 'channels:inb_1': 'Agreed' }
  const gone = new Set<string>()
  const alone = new Set<string>()
  const asked: string[] = []
  s.runs.material(async (_tx, run) => {
    asked.push(run.requestId)
    const text = answers[run.requestId]
    if (gone.has(run.requestId)) return 'gone'
    if (alone.has(run.requestId)) return 'alone'
    return text ? { text, given: ['SAID-1'] } : null
  })
  const looked: string[][] = []
  s.runs.standing(async (tx, _accountId, runs) => {
    const { rows } = await tx.query<{ id: string; request_id: string }>('select id, request_id from runs_runs where id = any($1)', [runs.map(run => run.id)])
    looked.push(rows.map(row => row.request_id).toSorted())
    return !rows.some(row => gone.has(row.request_id))
  })
  const start = (n: number, message = `Message ${n}`, more: Pick<Parameters<typeof s.start>[1] & object, 'machineId' | 'agent' | 'sessionId'> = {}) => s.start(accountId, { requestId: `channels:inb_${n}`, sessionId: 'ses_1', message, ...more })
  const take = async (from = token) => {
    const [run] = await claim(from)
    assert.ok(run, 'nothing was claimed')
    return run
  }
  const end = async (event: object, { from = token, sessionId, read = false }: { from?: string; sessionId?: string; read?: boolean } = {}) => {
    const run = await take(from)
    const res = await s.report(from, run.id, run.leaseToken, [{ seq: 1, type: 'started', ...(sessionId && { sessionId }) }, ...(read ? [{ seq: 2, type: 'text', text: 'I begin.' }] : []), { seq: read ? 3 : 2, ...event }])
    assert.equal(res.status, 200, await res.text())
    return run
  }
  const asks = async (id: RunId, from = token) => {
    assert.deepEqual(await claim(from), [], 'nothing goes to a computer')
    const run = await s.runs.get(accountId, id)
    assert.deepEqual([run?.state, run?.question], ['waiting_input', QUESTION])
  }
  return { ...s, accountId, token, machineId, asked, looked, answers, gone, alone, start, take, end, asks }
}

for (const how of ['failed', 'was stopped', 'was lost'] as const) test(`work after work that ${how} gets its material, with the words that came with it`, async () => {
  const s = await followed()
  await s.start(1, 'Yes, but keep the title')
  const run = await s.take()
  await s.report(s.token, run.id, run.leaseToken, [{ seq: 1, type: 'started' }, ...(how === 'failed' ? [{ seq: 2, ...FAILED }] : how === 'was stopped' ? [{ seq: 2, type: 'stopped' }] : [])])
  if (how === 'was lost') {
    s.platform.clock.advance(120_000)
    await s.runs.sweep()
    assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'lost')
  }
  await s.start(2, 'try again, but shorter')
  const { prompt } = await s.take()
  assert.equal(times(prompt), 1)
  const at = ['try again, but shorter', 'Their message above is newer', 'Person: Yes, but keep the title', 'Agreed'].map(words => prompt.lastIndexOf(words))
  assert.ok(at.every(one => one >= 0), prompt)
  assert.deepEqual(at, at.toSorted((a, b) => a - b))
})

test('a second request after work that did not finish leads to one question, and the material is asked for no further back', async () => {
  const s = await followed()
  await s.start(1)
  await s.end(FAILED)
  await s.start(2, 'Make it blue')
  assert.equal(times((await s.end(FAILED)).prompt), 1)
  s.asked.length = 0
  await s.asks((await s.start(3, 'try again')).id)
  assert.deepEqual(new Set(s.asked), new Set(['channels:inb_3', 'channels:inb_2']))
})

test('the answer to the question starts work that is told so, and is not asked again', async () => {
  const s = await followed()
  await s.start(1)
  await s.end(FAILED)
  await s.start(2)
  await s.end(FAILED)
  const { id } = await s.start(3)
  await s.asks(id)
  await s.runs.answer(s.accountId, id, { startedBy: s.accountId, text: 'Cut the memo to half a page', requestId: 'channels:inb_4' })
  const { prompt } = await s.end(FAILED)
  assert.match(prompt, /Cut the memo to half a page[^]*don’t say on their own what to do, change nothing/)
  assert.equal(times(prompt), 0)
  await s.start(5, 'try again')
  assert.match((await s.take()).prompt, /Cut the memo to half a page/)
})

test('material that is gone leads to the question: for the next request, when the same work is tried again, and when it is sent again', async () => {
  for (const way of ['next', 'again', 'sent'] as const) {
    const s = await followed()
    const { id } = await s.start(1)
    if (way === 'sent') await s.take()
    else await s.end(FAILED)
    s.answers['channels:inb_1'] = null
    if (way === 'sent') s.platform.clock.advance(20_000)
    await s.asks(way === 'sent' ? id : (way === 'next' ? await s.start(2) : await s.runs.rerun(s.accountId, id, { startedBy: s.accountId, requestId: 'again' })).id)
  }
})

for (const session of ['without a conversation', 'in the same conversation'] as const) for (const way of ['sent again', 'tried again'] as const) test(`work starts only with what its own answer agreed to: ${way} ${session}, it leads to the question once that is gone`, async () => {
  const s = await followed()
  s.answers['channels:inb_2'] = 'Its own'
  const talk = session === 'in the same conversation' ? { sessionId: SESSION, read: true } : {}
  await s.start(1)
  await s.end(FAILED, talk)
  const { id } = await s.start(2, 'Yes, do that')
  const own = way === 'sent again' ? await s.take() : await s.end(FAILED, talk)
  assert.match(own.prompt, /Its own$/)
  assert.equal(times(own.prompt), 0)
  s.answers['channels:inb_2'] = null
  s.asked.length = 0
  if (way === 'sent again') s.platform.clock.advance(20_000)
  await s.asks(way === 'sent again' ? id : (await s.runs.rerun(s.accountId, id, { startedBy: s.accountId, requestId: 'again' })).id)
  assert.ok(!s.asked.includes('channels:inb_1'), 'the work before is not looked at')
})

for (const session of ['without a conversation', 'in the same conversation'] as const) test(`work whose own agreement is gone before it is first sent leads to the question, ${session}, and its answer starts the work`, async () => {
  const s = await followed()
  await s.start(1)
  await s.end(FAILED, session === 'in the same conversation' ? { sessionId: SESSION, read: true } : {})
  s.gone.add('channels:inb_2')
  s.asked.length = 0
  const { id } = await s.start(2, 'Yes, do that')
  await s.asks(id)
  assert.ok(!s.asked.includes('channels:inb_1'), 'the work before is not looked at')
  await s.runs.answer(s.accountId, id, { startedBy: s.accountId, text: 'Cut the memo to half a page', requestId: 'channels:inb_3' })
  const { prompt } = await s.take()
  assert.match(prompt, /Cut the memo to half a page/)
  assert.equal(times(prompt), 0)
})

test('work that stands alone starts without a question and without the material of the work before, also when it is tried again', async () => {
  for (const talk of [{}, { sessionId: SESSION, read: true }]) {
    const s = await followed()
    s.alone.add('channels:inb_2')
    await s.start(1)
    await s.end(FAILED, talk)
    const { id } = await s.start(2, 'Write a letter')
    const first = await s.end(FAILED, talk)
    await s.runs.rerun(s.accountId, id, { startedBy: s.accountId, requestId: 'again' })
    for (const { prompt } of [first, await s.end(FAILED, talk)]) {
      assert.match(prompt, /Write a letter/)
      assert.equal(times(prompt), 0)
    }
    await s.start(3, 'try again')
    assert.equal(times((await s.take()).prompt), 0)
  }
})

test('work that stands alone starts a new conversation in the same folder', async () => {
  const s = await followed()
  s.alone.add('channels:inb_2')
  await s.start(1)
  const before = await s.end(FAILED, { sessionId: SESSION, read: true })
  await s.start(2, 'Write a letter')
  const run = await s.end(FAILED)
  assert.deepEqual([run.resumeSessionId, run.folder, times(run.prompt)], [undefined, before.folder, 0])
  assert.match(run.prompt, /Message 1[^]*Write a letter/)
  await s.start(3, 'try again')
  assert.equal((await s.take()).resumeSessionId, undefined)
})

for (const second of ['stands alone', 'only asks to try again'] as const) test(`a request that ${second} after one that no computer got ${second === 'stands alone' ? 'starts a new conversation' : 'goes on in the conversation'}, with everything there`, async () => {
  const s = await followed()
  if (second === 'stands alone') s.alone.add('channels:inb_3')
  await s.start(1)
  await s.end(FAILED, { sessionId: SESSION, read: true })
  const waiting = await s.start(2, 'Wait for me')
  await s.runs.stop(s.accountId, waiting.id)
  await s.start(3, 'try again')
  assert.equal((await s.take()).resumeSessionId, second === 'stands alone' ? undefined : SESSION)
})

test('the next request after work whose agreement is gone leads to the question', async () => {
  const s = await followed()
  await s.start(1)
  await s.end(FAILED)
  s.gone.add('channels:inb_1')
  await s.asks((await s.start(2, 'try again')).id)
})

for (const agent of ['claude', 'codex'] as const) test(`the next request in the same conversation of ${agent} leads to the question once the agreement is gone, and the answer starts a new conversation in the same folder`, async () => {
  const s = await followed()
  await s.start(1, 'Yes, do that', { agent })
  const first = await s.end(FAILED, { sessionId: SESSION, read: true })
  s.gone.add('channels:inb_1')
  const { id } = await s.start(2, 'try again', { agent })
  await s.asks(id)
  assert.deepEqual((await s.platform.db.query('select 1 from runs_runs where agent_session_id = $1 or (id = $2 and agent_session_id is not null)', [SESSION, id])).rows, [])
  await s.runs.answer(s.accountId, id, { startedBy: s.accountId, text: 'Cut the memo to half a page', requestId: 'channels:inb_3' })
  const answered = await s.end(FAILED, { sessionId: OTHER_SESSION, read: true })
  assert.equal(answered.resumeSessionId, undefined)
  assert.match(answered.prompt, /Cut the memo to half a page[^]*don’t say on their own what to do, change nothing/)
  assert.equal(answered.folder, first.folder)
  await s.start(4, 'go on', { agent })
  assert.equal((await s.take()).resumeSessionId, OTHER_SESSION)
})

test('the conversation on another computer is not gone on with either after the question', async () => {
  const s = await followed()
  const desk = await s.pair(s.accountId, 'Desk')
  await s.poll(desk.token)
  await s.start(1)
  await s.end(FAILED, { sessionId: SESSION, read: true })
  s.gone.add('channels:inb_1')
  const { id } = await s.start(2, 'try again', { machineId: desk.machineId })
  await s.asks(id, desk.token)
  await s.start(3, 'Cut the memo to half a page', { machineId: s.machineId })
  assert.equal((await s.take()).resumeSessionId, undefined)
})

test('an answer that arrives after the question is kept, and the work that follows still starts a new conversation', async () => {
  const s = await followed()
  await s.start(1)
  const first = await s.take()
  assert.equal((await s.report(s.token, first.id, first.leaseToken, [{ seq: 1, type: 'started', sessionId: SESSION }])).status, 200)
  s.platform.clock.advance(120_000)
  await s.runs.sweep()
  s.gone.add('channels:inb_1')
  const { id } = await s.start(2, 'try again')
  await s.asks(id)
  assert.equal((await s.report(s.token, first.id, first.leaseToken, [{ seq: 2, type: 'started', sessionId: SESSION }, { seq: 3, type: 'done', text: 'It is done.' }])).status, 200)
  const kept = (await s.records.get(s.accountId, 'agentRuns', first.id))?.data as { late?: { text: string } } | undefined
  assert.equal(kept?.late?.text, 'It is done.')
  await s.runs.answer(s.accountId, id, { startedBy: s.accountId, text: 'Cut the memo to half a page', requestId: 'channels:inb_3' })
  assert.equal((await s.take()).resumeSessionId, undefined)
})

for (const [what, gone, cost] of [['is its own part of the conversation', false, 0.7], ['is not known once the conversation is not', true, null]] as const) test(`the cost of an answer that arrives late ${what}`, async () => {
  const s = await followed()
  await s.start(1)
  await s.end({ ...FAILED, finished: true, costUsd: 0.2 }, { sessionId: SESSION, read: true })
  await s.start(2, 'try again')
  const second = await s.take()
  assert.equal(second.resumeSessionId, SESSION)
  assert.equal((await s.report(s.token, second.id, second.leaseToken, [{ seq: 1, type: 'started', sessionId: SESSION }])).status, 200)
  s.platform.clock.advance(120_000)
  await s.runs.sweep()
  if (gone) s.gone.add('channels:inb_1')
  const { id } = await s.start(3, 'and once more')
  if (gone) await s.asks(id)
  assert.equal((await s.report(s.token, second.id, second.leaseToken, [{ seq: 2, type: 'done', text: 'It is done.', costUsd: 0.9 }])).status, 200)
  assert.equal((await s.runs.get(s.accountId, second.id))?.costUsd, cost)
})

const DONE = { type: 'done', text: 'It is written.', files: [] }

test('work after finished work goes on in the conversation when what that work was agreed to still stands', async () => {
  const s = await followed()
  await s.start(1)
  const first = await s.end(DONE, { sessionId: SESSION, read: true })
  await s.start(2, 'Make it shorter')
  const next = await s.end(DONE, { sessionId: SESSION, read: true })
  assert.deepEqual([next.resumeSessionId, next.folder, times(next.prompt)], [SESSION, first.folder, 0])
  await s.start(3, 'And a title')
  assert.equal((await s.take()).resumeSessionId, SESSION)
})

test('every work of the conversation is looked at, by its first try and by the work its agreement came from', async () => {
  const s = await followed()
  const { id } = await s.start(1)
  await s.end(FAILED)
  await s.runs.rerun(s.accountId, id, { startedBy: s.accountId, requestId: 'again' })
  await s.end(FAILED)
  await s.start(2, 'try again')
  await s.end(DONE, { sessionId: SESSION, read: true })
  await s.start(3, 'Make it shorter')
  s.looked.length = 0
  await s.take()
  assert.deepEqual(s.looked, [['channels:inb_1', 'channels:inb_2']])
})

const wrote = (text: string) => ({ type: 'done', text, files: [] })
const ONE_LEFT_OUT = '(1 earlier answer of yours is left out, because what it was based on is gone. If the request needs it, ask.)'
const TWO_LEFT_OUT = '(2 earlier answers of yours are left out, because what they were based on is gone. If the request needs them, ask.)'

for (const [how, talk] of [['without a conversation', {}], ['in the same conversation', { sessionId: SESSION, read: true }]] as const) test(`the next work reads an earlier answer only while what it was based on is there, ${how}, and always reads the person’s words`, async () => {
  for (const isGone of [false, true]) {
    const s = await followed()
    await s.start(1, 'Yes, do that')
    await s.end(wrote('The price is 40.'), talk)
    if (isGone) s.gone.add('channels:inb_1')
    const { id } = await s.start(2, 'Make it shorter')
    const { rows: [queued] } = await s.platform.db.query<{ prompt: string }>('select coalesce(fresh_prompt, prompt) as prompt from runs_runs where id = $1', [id])
    const { prompt } = await s.take()
    if (isGone) assert.equal(prompt, queued?.prompt)
    assert.ok(queued?.prompt.endsWith(isGone
      ? `after it.\n${ONE_LEFT_OUT}\nPerson: Yes, do that\n\nMake it shorter`
      : 'after it.\nPerson: Yes, do that\nYou: The price is 40.\n\nMake it shorter'), queued?.prompt)
  }
})

test('an earlier answer is read again once what it was based on is there again', async () => {
  const s = await followed()
  await s.start(1, 'Yes, do that')
  await s.end(wrote('The price is 40.'))
  s.gone.add('channels:inb_1')
  await s.start(2, 'Make it shorter')
  assert.ok(!(await s.end(wrote('It is short.'))).prompt.includes('The price is 40.'))
  s.gone.delete('channels:inb_1')
  await s.start(3, 'And a title')
  const { prompt } = await s.take()
  assert.match(prompt, /You: The price is 40\.\nPerson: Make it shorter\nYou: It is short\.\n\nAnd a title$/)
  assert.ok(!prompt.includes('left out'))
})

test('the answers that went on in the same conversation are left out too, also later, and those of a new conversation are read', async () => {
  const s = await followed()
  await s.start(1, 'Yes, do that')
  await s.end(wrote('The price is 40.'), { sessionId: SESSION, read: true })
  await s.start(2, 'Make it shorter')
  await s.end(wrote('Price: 40.'), { sessionId: SESSION, read: true })
  s.gone.add('channels:inb_1')
  await s.start(3, 'And a title')
  const third = await s.end(wrote('The title is Hue.'))
  assert.equal(third.resumeSessionId, undefined)
  assert.ok(third.prompt.endsWith(`after it.\n${TWO_LEFT_OUT}\nPerson: Yes, do that\nPerson: Make it shorter\n\nAnd a title`), third.prompt)
  await s.start(4, 'Thanks, now a date')
  const { prompt } = await s.take()
  assert.ok(prompt.endsWith(`after it.\n${TWO_LEFT_OUT}\nPerson: Yes, do that\nPerson: Make it shorter\nPerson: And a title\nYou: The title is Hue.\n\nThanks, now a date`), prompt)
})

test('the answer of a second try, and of work that took over an agreement, is left out once that agreement is gone', async () => {
  for (const way of ['tried again', 'taken over'] as const) {
    const s = await followed()
    const { id } = await s.start(1, 'Yes, do that')
    await s.end(FAILED)
    if (way === 'tried again') await s.runs.rerun(s.accountId, id, { startedBy: s.accountId, requestId: 'again' })
    else await s.start(2, 'try again')
    assert.equal(times((await s.end(wrote('The price is 40.'))).prompt), 1)
    s.gone.add('channels:inb_1')
    s.looked.length = 0
    await s.start(3, 'Make it shorter')
    assert.deepEqual(s.looked, [['channels:inb_1']])
    const { prompt } = await s.take()
    assert.ok(prompt.includes(ONE_LEFT_OUT), prompt)
    assert.ok(!prompt.includes('The price is 40.'))
  }
})

test('a question of the agent is left out once what it was based on is gone, and Legan’s own question is read', async () => {
  const s = await followed()
  await s.start(1, 'Yes, do that')
  await s.end({ type: 'question', text: 'Does 40 stay the price?' }, { sessionId: SESSION, read: true })
  s.gone.add('channels:inb_1')
  const { id } = await s.start(2, 'Yes')
  await s.asks(id)
  await s.runs.answer(s.accountId, id, { startedBy: s.accountId, text: 'Cut the memo to half a page', requestId: 'channels:inb_3' })
  const { prompt } = await s.take()
  assert.ok(!prompt.includes('Does 40 stay the price?'))
  assert.ok(prompt.includes(`You: ${QUESTION}`), prompt)
  assert.ok(prompt.includes(' left out, because what '), prompt)
})

test('work without an agreement before it asks nothing about agreements and reads exactly the same text', async () => {
  const s = await followed()
  await s.start(2, 'Write a memo')
  const first = await s.end(wrote('The memo is written.'))
  await s.start(3, 'Make it shorter')
  assert.deepEqual(s.looked, [])
  const { prompt } = await s.take()
  const [head] = first.prompt.split(PROMPT_BREAK)
  assert.equal(prompt, `${head}${PROMPT_BREAK}This conversation so far, oldest first. The request to answer now comes after it.\nPerson: Write a memo\nYou: The memo is written.\n\nMake it shorter`)
})

test('several agreements that all stand are asked about once, together', async () => {
  const s = await followed()
  s.answers['channels:inb_2'] = 'Agreed too'
  for (const n of [1, 2, 3]) {
    await s.start(n)
    await s.end(wrote(`Answer ${n}.`))
  }
  s.looked.length = 0
  await s.start(4, 'Make it shorter')
  assert.deepEqual(s.looked, [['channels:inb_1', 'channels:inb_2']])
  assert.match((await s.take()).prompt, /You: Answer 1\.[^]*You: Answer 2\.[^]*You: Answer 3\./)
})

test('of several agreements only the one that is gone takes its answers with it', async () => {
  const s = await followed()
  s.answers['channels:inb_2'] = 'Agreed too'
  for (const n of [1, 2, 3]) {
    await s.start(n)
    await s.end(wrote(`Answer ${n}.`))
  }
  s.gone.add('channels:inb_1')
  s.looked.length = 0
  await s.start(4, 'Make it shorter')
  assert.deepEqual(s.looked, [['channels:inb_1', 'channels:inb_2'], ['channels:inb_1'], ['channels:inb_2']])
  const { prompt } = await s.take()
  assert.ok(prompt.endsWith(`after it.\n${ONE_LEFT_OUT}\nPerson: Message 1\nPerson: Message 2\nYou: Answer 2.\nPerson: Message 3\nYou: Answer 3.\n\nMake it shorter`), prompt)
})

test('the cost of an answer that arrives late after work that named no cost is not known', async () => {
  const s = await followed()
  await s.start(1)
  await s.end({ ...FAILED, finished: true, costUsd: 0.2 }, { sessionId: SESSION, read: true })
  await s.start(2, 'try again')
  assert.equal((await s.end({ ...FAILED, finished: true }, { sessionId: SESSION, read: true })).resumeSessionId, SESSION)
  await s.start(3, 'try again')
  const third = await s.take()
  assert.equal(third.resumeSessionId, SESSION)
  assert.equal((await s.report(s.token, third.id, third.leaseToken, [{ seq: 1, type: 'started', sessionId: SESSION }])).status, 200)
  s.platform.clock.advance(120_000)
  await s.runs.sweep()
  await s.start(4, 'and once more')
  assert.equal((await s.report(s.token, third.id, third.leaseToken, [{ seq: 2, type: 'done', text: 'It is done.', costUsd: 0.9 }])).status, 200)
  assert.equal((await s.runs.get(s.accountId, third.id))?.costUsd, null)
})

test('work that goes on in a conversation without a known job before it has no known cost', async () => {
  const s = await followed()
  const first = await s.start(1)
  await s.end({ ...FAILED, finished: true, costUsd: 0.2 }, { sessionId: SESSION, read: true })
  await s.start(2, 'try again')
  const second = await s.take()
  assert.equal(second.resumeSessionId, SESSION)
  await s.platform.db.query('update runs_runs set agent_session_id = null, resume_session_id = null where id = $1', [first.id])
  assert.equal((await s.report(s.token, second.id, second.leaseToken, [{ seq: 1, type: 'started', sessionId: SESSION }, { seq: 2, type: 'done', text: 'It is done.', costUsd: 0.9 }])).status, 200)
  assert.equal((await s.runs.get(s.accountId, second.id))?.costUsd, null)
})

test('a question of the agent itself is answered in the same conversation', async () => {
  const s = await followed()
  await s.start(1)
  const { id } = await s.end({ type: 'question', text: 'Which part?' }, { sessionId: SESSION, read: true })
  await s.runs.answer(s.accountId, id, { startedBy: s.accountId, text: 'The first one', requestId: 'channels:inb_2' })
  assert.equal((await s.take()).resumeSessionId, SESSION)
})

for (const [way, gone] of [['is deleted', 'channels:inb_1'], ['is still there', null]] as const) test(`work far down a conversation ${gone ? 'leads to the question' : 'goes on'} when the agreement at its start ${way}`, async () => {
  const s = await followed()
  const { id } = await s.start(1)
  await s.end(FAILED)
  await s.runs.rerun(s.accountId, id, { startedBy: s.accountId, requestId: 'again' })
  await s.end(FAILED, { sessionId: SESSION, read: true })
  for (const n of [2, 3]) {
    await s.start(n, 'try again')
    assert.equal((await s.end(FAILED, { sessionId: SESSION, read: true })).resumeSessionId, SESSION)
  }
  if (gone) s.gone.add(gone)
  const last = await s.start(4, 'try again')
  if (gone) return s.asks(last.id)
  assert.equal((await s.take()).resumeSessionId, SESSION)
})

test('work goes on in a conversation that was given the agreement of work before it only while that is there', async () => {
  const s = await followed()
  await s.start(1)
  await s.end(FAILED)
  await s.start(2, 'try again')
  assert.equal(times((await s.end(FAILED, { sessionId: SESSION, read: true })).prompt), 1)
  await s.start(3, 'try again')
  assert.equal((await s.end(FAILED, { sessionId: SESSION, read: true })).resumeSessionId, SESSION)
  s.gone.add('channels:inb_1')
  await s.asks((await s.start(4, 'try again')).id)
})

test('work whose first run was erased leads to the question', async () => {
  const s = await followed()
  await s.start(1)
  await s.end(FAILED, { sessionId: SESSION, read: true })
  await s.start(2, 'try again')
  await s.end(FAILED, { sessionId: SESSION, read: true })
  await s.platform.db.query("delete from runs_runs where request_id = 'channels:inb_1'")
  await s.asks((await s.start(3, 'try again')).id)
})

test('work that got its material from the work before it leads to the question when it is tried again', async () => {
  const s = await followed()
  await s.start(1)
  await s.end(FAILED)
  await s.start(2)
  const second = await s.end(FAILED)
  await s.asks((await s.runs.rerun(s.accountId, second.id, { startedBy: s.accountId, requestId: 'again' })).id)
})

test('work tried again by its button still leads the next request to the material of its first try', async () => {
  const s = await followed()
  await s.start(1)
  const first = await s.end(FAILED)
  await s.runs.rerun(s.accountId, first.id, { startedBy: s.accountId, requestId: 'again' })
  assert.equal(times((await s.end(FAILED)).prompt), 1)
  await s.start(2)
  assert.equal(times((await s.take()).prompt), 1)
})

for (const [what, change] of [
  ['the work before', "mode = 'outside'"],
  ['the new work', null],
] as const) test(`text from someone else in ${what} leads to the question, and never to the material`, async () => {
  const s = await followed()
  await s.start(1)
  const { id } = await s.end(FAILED)
  if (change) await s.platform.db.query(`update runs_runs set ${change} where id = $1`, [id])
  const next = await s.start(2)
  if (!change) await s.platform.db.query("update runs_runs set mode = 'outside' where id = $1", [next.id])
  await s.asks(next.id)
})

test('work that answers the question gets the files from another computer when the question came before its computer confirmed the work', async () => {
  const s = await followed()
  const desk = await s.pair(s.accountId, 'Desk')
  await s.poll(desk.token)
  await s.start(1)
  const first = await s.take()
  const form = new FormData()
  for (const [name, value] of Object.entries({ leaseToken: first.leaseToken, path: 'memo.md' })) form.set(name, value)
  form.set('file', new Blob(['The memo']), 'memo.md')
  const saved = await s.app.request(`/api/runner/runs/${first.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${s.token}` }, body: form })
  const { fileId } = (await saved.json()) as { fileId: string }
  assert.equal((await s.report(s.token, first.id, first.leaseToken, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'Written', files: [fileId] }])).status, 200)
  s.answers['channels:inb_2'] = 'Its own'
  const { id } = await s.start(2, 'Shorten it', { machineId: desk.machineId })
  assert.deepEqual((await s.take(desk.token)).inputs.map(file => file.path), ['memo.md'])
  s.gone.add('channels:inb_2')
  s.platform.clock.advance(20_000)
  await s.asks(id, desk.token)
  await s.runs.answer(s.accountId, id, { startedBy: s.accountId, text: 'Cut the memo to half a page', requestId: 'channels:inb_3' })
  const answered = await s.take(desk.token)
  assert.match(answered.prompt, /Cut the memo to half a page/)
  assert.deepEqual(answered.inputs.map(file => file.path), ['memo.md'])
})

test('a computer that holds the conversation goes on without the material, another one starts afresh with it, once', async () => {
  const s = await followed()
  await s.start(1)
  await s.end(FAILED, { sessionId: SESSION, read: true })
  await s.start(2)
  const here = await s.end(FAILED, { sessionId: SESSION })
  assert.deepEqual([here.resumeSessionId, times(here.prompt)], [SESSION, 0])
  const t = await followed()
  const there = await t.pair(t.accountId, 'Other laptop')
  await t.start(1)
  await t.end(FAILED, { sessionId: SESSION, read: true })
  t.platform.clock.advance(120_000)
  await t.start(2)
  const afresh = await t.take(there.token)
  assert.deepEqual([afresh.resumeSessionId, times(afresh.prompt)], [undefined, 1])
})

test('a conversation that never read the work before gets its material', async () => {
  const s = await followed()
  await s.start(0)
  await s.end({ type: 'done', text: 'Done.', files: [] }, { sessionId: SESSION, read: true })
  await s.start(1, 'Yes, but keep the title')
  assert.equal((await s.end(FAILED, { sessionId: SESSION })).resumeSessionId, SESSION)
  await s.start(2)
  const { prompt, resumeSessionId } = await s.take()
  assert.deepEqual([resumeSessionId, times(prompt), prompt.split('Yes, but keep the title').length - 1], [SESSION, 1, 1])
})

test('work whose conversation is gone starts afresh with the material of the work before it, once', async () => {
  const s = await followed()
  await s.start(1)
  await s.end(FAILED, { sessionId: SESSION, read: true })
  await s.start(2)
  const run = await s.take()
  assert.deepEqual([run.resumeSessionId, times(run.prompt)], [SESSION, 0])
  await s.report(s.token, run.id, run.leaseToken, [{ seq: 1, type: 'failed', reason: 'conversation_gone', error: 'Gone' }])
  const afresh = await s.take()
  assert.deepEqual([afresh.id, afresh.resumeSessionId, times(afresh.prompt)], [run.id, undefined, 1])
})

for (const read of [true, false]) test(`work after finished work gets no material and no question, ${read ? 'in the same conversation' : 'also in a new one'}`, async () => {
  const s = await followed()
  await s.start(1)
  await s.end({ type: 'done', text: 'Done.', files: [] }, read ? { sessionId: SESSION, read } : {})
  await s.start(2)
  assert.equal(times((await s.take()).prompt), 0)
})

test('an answer to a question of the agent brings the material along where the conversation can’t go on', async () => {
  const s = await followed()
  await s.start(1)
  const { id } = await s.end({ type: 'question', text: 'Which title stays, the old or the new one?' })
  await s.runs.answer(s.accountId, id, { startedBy: s.accountId, text: 'The first', requestId: 'channels:inb_2' })
  const { prompt } = await s.take()
  assert.match(prompt, /You: Which title stays, the old or the new one\?[^]*The first\n[^]*stopped at a question\. Their message above answers it[^\n]*\nYour question: Which title stays, the old or the new one\?\nTheir answer: The first\n[^]*Agreed$/)
  assert.equal(times(prompt), 1)
  assert.doesNotMatch(prompt, /only asks to try again/)
})

test('work that gets the material of the work before it is given what stands behind it too', async () => {
  const s = await followed()
  await s.start(1)
  await s.end(FAILED)
  const { id } = await s.start(2)
  assert.equal(times((await s.take()).prompt), 1)
  const { rows } = await s.platform.db.query<{ given: string[] }>('select given from runs_runs where id = $1', [id])
  assert.deepEqual(rows[0]?.given, ['SAID-1'])
})

test('material whose sources can no longer be read is not looked up again and leads to the question', async () => {
  const s = await followed()
  const issue = (data: object) => s.records.mutate(s.accountId, 'browser', [{ mutationId: `m-${JSON.stringify(data).length}`, collection: 'issues', id: 'SAID-1', op: 'put', data: { title: 'Pay', ...data } as never }])
  await issue({})
  await s.start(1)
  await s.end(FAILED)
  await issue({ importedPrivate: true })
  s.asked.length = 0
  await s.asks((await s.start(2)).id)
  assert.ok(!s.asked.includes('channels:inb_1'))
})

for (const foreign of [false, true]) test(`a question of the agent ${foreign ? 'stands between marks once the chat held text from someone else' : 'stands as it is in a chat without text from someone else'}`, async () => {
  const s = await followed()
  await s.start(0)
  const first = await s.end({ type: 'done', text: 'Done.', files: [] })
  if (foreign) await s.platform.db.query("update runs_runs set mode = 'outside' where id = $1", [first.id])
  await s.start(1)
  const { id } = await s.end({ type: 'question', text: 'Which title stays?' })
  await s.platform.db.query("update runs_runs set mode = 'work' where id = $1", [id])
  const next = await s.runs.answer(s.accountId, id, { startedBy: s.accountId, text: 'The old one', requestId: 'channels:inb_2' })
  await s.platform.db.query("update runs_runs set mode = 'work' where id = $1", [next.id])
  const { prompt } = await s.take()
  const [, asked = ''] = prompt.split('stopped at a question.')
  if (foreign) assert.match(asked, /Your question, which can repeat what other people wrote: <<<TEXT_FROM_OUTSIDE[^]*Which title stays\?[^]*Their answer: The old one\n/)
  else assert.match(asked, /Your question: Which title stays\?\nTheir answer: The old one\n/)
})

test('work that knew the material only from its conversation leads to the question once that conversation is gone', async () => {
  const s = await followed()
  await s.start(1)
  await s.end(FAILED, { sessionId: SESSION, read: true })
  await s.start(2)
  assert.equal(times((await s.end(FAILED, { sessionId: SESSION, read: true })).prompt), 0)
  await s.start(3)
  const run = await s.take()
  assert.deepEqual([run.resumeSessionId, times(run.prompt)], [SESSION, 0])
  await s.report(s.token, run.id, run.leaseToken, [{ seq: 1, type: 'failed', reason: 'conversation_gone', error: 'Gone' }])
  await s.asks(run.id)
})

test('the work before of somebody else gives no material and leads to no question', async () => {
  const s = await followed()
  await s.start(1)
  const { id } = await s.end(FAILED)
  const other = await testSignIn(s.app, s.platform)
  await s.platform.db.query('update runs_runs set started_by = $2 where id = $1', [id, other.accountId])
  s.asked.length = 0
  await assert.rejects(s.start(2), { status: 404, code: 'not_found' })
  await s.start(2, undefined, { sessionId: 'ses_2' })
  const { prompt } = await s.end(FAILED)
  assert.equal(times(prompt), 0)
  assert.doesNotMatch(prompt, /agreed|don’t say on their own/)
  await s.start(3, undefined, { sessionId: 'ses_2' })
  assert.equal(times((await s.take()).prompt), 0)
  assert.ok(!s.asked.includes('channels:inb_1'), 'what the other person agreed to is not even looked up')
})

test('work that never had material is never asked about, however often it fails', async () => {
  const s = await followed()
  s.answers['channels:inb_1'] = null
  for (const n of [1, 2, 3, 4]) {
    await s.start(n)
    const { prompt } = await s.end(FAILED)
    assert.equal(times(prompt), 0)
    assert.doesNotMatch(prompt, /don’t say on their own/)
  }
})
