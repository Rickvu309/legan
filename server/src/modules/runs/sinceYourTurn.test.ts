import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { AGENTS } from '../../platform/agents/agentList.ts'
import type { RunSpec } from '../machines/index.ts'
import type { StartInput } from './index.ts'
import { EARLIER_CHARS } from './prompt.ts'
import { REPO, SHARED, account, bench } from './testing/router.ts'

const SINCE = 'This came in this conversation since your last turn, oldest first. “You:” marks the answers given here, also those of another agent. The request to answer now comes after it.'
const SO_FAR = 'This conversation so far'
const FIRST = 'Soạn Kế hoạch tháng 1'
const BETWEEN = 'Tính lại ngân sách'
const ANSWER = 'Ngân sách đúng là 15.000.000 đ.'
const NEXT = 'Thêm lãi 4,5 %'

type Who = 'claude' | 'codex'

async function talk(first: Who = 'claude') {
  const s = await bench()
  const accounts = [account('claude', 'c'.repeat(64)), account('codex', 'd'.repeat(64), { fingerprint: 'b'.repeat(64) })]
  const desk = await s.computer('Desk', accounts)
  const laptop = await s.computer('Laptop', accounts)
  await s.set({ machine: desk.machineId })
  const sources = { claude: SHARED, codex: `codex/mark/${'d'.repeat(64)}` }
  let turn = 0
  const send = (message: string, who: Who, more: Partial<StartInput> = {}, on = desk) =>
    s.start({ sessionId: 'talk', message, pick: { source: sources[who], machine: on.machineId }, ...more })
  const take = async (on = desk) => {
    const [spec] = await s.claim(on)
    assert.ok(spec, 'nothing was claimed')
    return spec
  }
  const report = async (spec: RunSpec, events: object[], on = desk) =>
    assert.equal((await s.report(on.token, spec.id, spec.leaseToken, events.map((event, i) => ({ seq: i + 1, ...event })))).status, 200)
  const started = (spec: RunSpec) => ({ type: 'started', sessionId: spec.resumeSessionId ?? `program-${turn += 1}` })
  const work = async (message: string, who: Who, last: object = { type: 'done', text: ANSWER }, more: Partial<StartInput> = {}, on = desk) => {
    await send(message, who, more, on)
    const spec = await take(on)
    assert.equal(spec.agent, who)
    await report(spec, [started(spec), last], on)
    return spec
  }
  const stopAfterStart = async (message: string, who: Who) => {
    await send(message, who)
    const spec = await take()
    await report(spec, [started(spec)])
    await s.runs.stop(s.person.accountId, spec.id as Parameters<typeof s.runs.stop>[1])
    assert.equal((await s.report(desk.token, spec.id, spec.leaseToken, [{ seq: 2, type: 'stopped' }])).status, 200)
    return spec
  }
  const write = async (collection: string, id: string, data: Record<string, unknown>, op: 'put' | 'patch' = 'put') => {
    const [result] = await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: randomUUID(), collection, id, op, data }])
    assert.equal(result?.status, 'applied')
  }
  const file = async (name: string, source: 'upload' | 'channel' = 'upload') =>
    ({ fileId: (await s.files.put(s.person.accountId, { name, body: new TextEncoder().encode(`text of ${name}`), source })).id, path: `inputs/${name}` })
  const other: Who = first === 'claude' ? 'codex' : 'claude'
  const begin = () => work(FIRST, first, { type: 'done', text: 'Ngân sách là 12.400.000 đ.' })
  return { ...s, desk, laptop, first, other, send, take, report, started, work, stopAfterStart, write, file, begin }
}

function letCodexReadOutside(t: TestContext, reads: boolean) {
  const { outsideText } = AGENTS.codex.can
  Object.assign(AGENTS.codex.can, { outsideText: reads })
  t.after(() => { Object.assign(AGENTS.codex.can, { outsideText }) })
}

const times = (text: string, part: string) => text.split(part).length - 1

for (const first of ['claude', 'codex'] as const) test(`${first} hears what was said while the other agent worked, and only that`, async () => {
  const s = await talk(first)
  await s.begin()
  await s.work(BETWEEN, s.other)
  const back = await s.work(NEXT, first)
  assert.equal(back.resumeSessionId, 'program-1')
  assert.ok(back.prompt.endsWith(`${SINCE}\nPerson: ${BETWEEN}\nYou: ${ANSWER}\n\n${NEXT}`), back.prompt)
  assert.doesNotMatch(back.prompt, new RegExp(`${FIRST}|12\\.400\\.000|${SO_FAR}`))
})

test('what one return told is not told by the next, and a second absence is', async () => {
  const s = await talk()
  await s.begin()
  await s.work(BETWEEN, 'codex')
  await s.work(NEXT, 'claude', { type: 'done', text: 'Đã thêm.' })
  const same = await s.work('Đổi tiêu đề', 'claude', { type: 'done', text: 'Đã đổi.' })
  assert.equal(same.resumeSessionId, 'program-1')
  assert.doesNotMatch(same.prompt, new RegExp(`${BETWEEN}|${NEXT}|${SINCE}|${SO_FAR}`))
  const again = await s.work('Kiểm tra lại', 'codex', { type: 'done', text: 'Đã kiểm tra.' })
  assert.equal(again.resumeSessionId, 'program-2')
  assert.ok(again.prompt.endsWith(`${SINCE}\nPerson: ${NEXT}\nYou: Đã thêm.\nPerson: Đổi tiêu đề\nYou: Đã đổi.\n\nKiểm tra lại`), again.prompt)
  const last = await s.work('Gửi đi', 'claude')
  assert.ok(last.prompt.endsWith(`${SINCE}\nPerson: Kiểm tra lại\nYou: Đã kiểm tra.\n\nGửi đi`), last.prompt)
})

test('an agent that worked alone in its conversation hears nothing twice', async () => {
  const s = await talk()
  await s.begin()
  const next = await s.work(NEXT, 'claude')
  assert.equal(next.resumeSessionId, 'program-1')
  assert.doesNotMatch(next.prompt, new RegExp(`${FIRST}|12\\.400\\.000|${SINCE}|${SO_FAR}`))
})

for (const [how, last, heard] of [
  ['failed', { type: 'failed', error: 'No network' }, null],
  ['asked a question', { type: 'question', text: 'Năm nào?' }, 'Năm nào?'],
] as const) test(`work of the other agent that ${how} is told on the way back`, async () => {
  const s = await talk()
  await s.begin()
  await s.work(BETWEEN, 'codex', last)
  const back = await s.work(NEXT, 'claude')
  assert.equal(back.resumeSessionId, 'program-1')
  assert.ok(back.prompt.includes(SINCE), back.prompt)
  assert.equal(times(back.prompt, BETWEEN), 1)
  if (heard) assert.equal(times(back.prompt, heard), 1)
})

test('work of the other agent that was stopped is told on the way back', async () => {
  const s = await talk()
  await s.begin()
  await s.stopAfterStart(BETWEEN, 'codex')
  const back = await s.work(NEXT, 'claude')
  assert.equal(back.resumeSessionId, 'program-1')
  assert.ok(back.prompt.endsWith(`${SINCE}\nPerson: ${BETWEEN}\n\n${NEXT}`), back.prompt)
})

test('work of the other agent that was lost is told on the way back', async () => {
  const s = await talk()
  await s.begin()
  await s.send(BETWEEN, 'codex')
  const spec = await s.take()
  await s.report(spec, [s.started(spec)])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.run(spec.id as Parameters<typeof s.run>[0])).state, 'lost')
  const back = await s.work(NEXT, 'claude')
  assert.equal(back.resumeSessionId, 'program-1')
  assert.ok(back.prompt.includes(SINCE), back.prompt)
  assert.equal(times(back.prompt, BETWEEN), 1)
})

for (const began of [false, true]) test(`a message deleted in between ${began ? 'after its work began is told as in a new conversation' : 'before its work began stays out'}`, async () => {
  const s = await talk()
  await s.begin()
  const gone = began ? await s.work(BETWEEN, 'codex') : await s.send(BETWEEN, 'codex')
  if (!began) await s.runs.stop(s.person.accountId, gone.id as Parameters<typeof s.runs.stop>[1])
  s.runs.deletedMessages(async (_tx, _account, ids) => new Set(ids.filter(id => id === gone.id)))
  await s.send(NEXT, 'claude')
  const back = await s.take()
  assert.equal(back.resumeSessionId, 'program-1')
  assert.equal(times(back.prompt, BETWEEN), began ? 1 : 0)
  await s.report(back, [s.started(back), { type: 'done', text: 'Xong.' }])
  await s.send('Gửi đi', 'claude', {}, s.laptop)
  const fresh = await s.take(s.laptop)
  assert.equal(fresh.resumeSessionId, undefined)
  assert.equal(times(fresh.prompt, BETWEEN), began ? 1 : 0)
})

for (const when of ['before', 'while'] as const) test(`an issue that became private ${when === 'before' ? 'before' : 'while'} the next message ${when === 'before' ? 'was sent' : 'waited'} takes the answer about it out of what is told`, async () => {
  const s = await talk()
  await s.write('issues', 'NOTE', { title: 'Budget notes', description: 'Draft figure', importedPrivate: true, project: 'p-1' })
  await s.write('projects', 'p-1', { name: 'Project' })
  await s.begin()
  await s.work(BETWEEN, 'codex', { type: 'done', text: 'Draft figure is 7.' }, { sources: ['NOTE'] })
  const close = () => s.write('issues', 'NOTE', { project: null }, 'patch')
  if (when === 'before') await close()
  await s.send(NEXT, 'claude')
  if (when === 'while') {
    await close()
    await s.claim(s.desk)
  }
  const back = await s.take()
  assert.equal(back.agent, 'claude')
  assert.doesNotMatch(back.prompt, /Budget notes|Draft figure/)
  assert.ok(back.prompt.endsWith(NEXT))
})

const outcome = async (where: 'desk' | 'laptop') => {
  const s = await talk('codex')
  await s.begin()
  const outside = await s.work(BETWEEN, 'claude', { type: 'done', text: 'Tệp nói là 9.' }, { inputs: [await s.file('brief.txt', 'channel')] })
  assert.deepEqual([outside.mode, outside.web], ['outside', false])
  const sent = await s.send(NEXT, 'codex', {}, s[where]).catch((error: Error) => error.message)
  if (typeof sent === 'string') return { refused: sent }
  const [spec] = await s.claim(s[where])
  if (!spec) {
    const { state, error } = await s.run(sent.id)
    return { state, error }
  }
  assert.equal(spec.resumeSessionId, where === 'desk' ? 'program-1' : undefined)
  assert.match(spec.prompt, /<<<TEXT_FROM_OUTSIDE id="(\w+)">>>\s+Tệp nói là 9\.\s+<<<END_TEXT_FROM_OUTSIDE id="\1">>>/)
  return { mode: spec.mode, web: spec.web, rules: spec.prompt.includes('You cannot use the web in this work') }
}

for (const reads of [false, true]) test(`an agent that ${reads ? 'may' : 'can’t'} read outside text is judged the same in its old conversation and in a new one`, async t => {
  letCodexReadOutside(t, reads)
  const old = await outcome('desk')
  assert.deepEqual(old, await outcome('laptop'))
  if (reads) assert.deepEqual(old, { mode: 'outside', web: false, rules: true })
  else assert.ok(!('mode' in old), JSON.stringify(old))
})

test('a very long middle part keeps its newest messages within the limit and counts the ones left out', async () => {
  const s = await talk()
  await s.begin()
  for (let i = 0; i < 10; i++) await s.work(`Câu ${i}. ${'a'.repeat(3000)}`, 'codex', { type: 'done', text: `Đáp ${i}. ${'b'.repeat(3000)}` })
  const back = await s.work(NEXT, 'claude')
  const told = back.prompt.slice(back.prompt.indexOf(SINCE))
  assert.ok(told.length > EARLIER_CHARS / 2 && told.length <= EARLIER_CHARS + 500, String(told.length))
  const kept = times(told, '\nPerson: Câu') + times(told, '\nYou: Đáp')
  assert.ok(told.includes(`(${20 - kept} older messages are left out.)`), told.slice(0, 300))
  assert.match(told, /You: Đáp 9\./)
})

test('on another computer the conversation is a new one and is told whole', async () => {
  const s = await talk()
  await s.begin()
  await s.work(BETWEEN, 'codex')
  await s.send(NEXT, 'claude', {}, s.laptop)
  const back = await s.take(s.laptop)
  assert.equal(back.resumeSessionId, undefined)
  assert.ok(back.prompt.includes(`${SO_FAR}`))
  for (const part of [FIRST, '12.400.000', BETWEEN, ANSWER]) assert.equal(times(back.prompt, part), 1, part)
  assert.equal(back.prompt.includes(SINCE), false)
})

test('the same request sent again to the first agent tells what came before it and names it once', async () => {
  const s = await talk()
  await s.begin()
  await s.work(BETWEEN, 'codex')
  const asked = await s.stopAfterStart(NEXT, 'codex')
  const sent = await s.post(`/api/runs/${asked.id}/rerun`, { pick: { source: SHARED } })
  assert.equal(sent.status, 200)
  const back = await s.take()
  assert.deepEqual([back.agent, back.resumeSessionId], ['claude', 'program-1'])
  assert.ok(back.prompt.endsWith(`${SINCE}\nPerson: ${BETWEEN}\nYou: ${ANSWER}\n\n${NEXT}`), back.prompt)
})

test('a file the other agent was given is there on the same computer and is sent to another one', async t => {
  letCodexReadOutside(t, true)
  for (const where of ['desk', 'laptop'] as const) {
    const s = await talk()
    await s.begin()
    await s.work(BETWEEN, 'codex', undefined, { inputs: [await s.file('table.md')] })
    await s.send(NEXT, 'claude', {}, s[where])
    const back = await s.take(s[where])
    assert.deepEqual(back.inputs.map(input => input.path), where === 'desk' ? [] : ['inputs/table.md'])
  }
})

test('a request taken up again within the lease time carries the same words', async () => {
  const s = await talk()
  await s.begin()
  await s.work(BETWEEN, 'codex')
  await s.send(NEXT, 'claude')
  const back = await s.take()
  s.platform.clock.advance(21_000)
  assert.equal((await s.take()).prompt, back.prompt)
})

for (const used of [true, false]) test(`an answer of the other agent that ${used ? 'used' : 'did not use'} the web leaves the next one ${used ? 'with' : 'without'} the web mark`, async () => {
  const s = await talk()
  await s.work(FIRST, 'claude', { type: 'done', text: 'Xong.', usedWeb: false })
  await s.work(BETWEEN, 'codex', { type: 'done', text: ANSWER, usedWeb: used })
  const back = await s.work(NEXT, 'claude', { type: 'done', text: 'Xong.', usedWeb: false })
  assert.equal(back.resumeSessionId, 'program-1')
  assert.ok(back.prompt.includes(ANSWER))
  const id = back.id as Parameters<typeof s.run>[0]
  assert.equal((await s.runs.usedWeb(s.person.accountId, [id])).get(id), used)
})

test('a build starts without an old conversation and hears nothing of the chat', async () => {
  const s = await talk()
  await s.begin()
  await s.work(BETWEEN, 'codex')
  const { id, source } = await s.keyOf(s.desk, 'claude')
  await s.start({ sessionId: 'talk', prompt: 'Build it.', pick: { source, machine: s.desk.machineId }, machineId: s.desk.machineId, work: { action: 'build', order: 'built_1', key: 'WO-1', attempt: 1, title: 'Add it', repository: REPO, branch: 'legan/wo-1', from: null, account: id, proxy: null } })
  const build = await s.take()
  assert.equal(build.resumeSessionId, undefined)
  assert.equal(build.prompt, 'Build it.')
})

for (const when of ['never', 'before', 'while'] as const) test(`an answer of the other agent is ${when === 'never' ? 'told while its agreement stands' : `left out and counted when its agreement was withdrawn ${when === 'before' ? 'before the next message was sent' : 'while the next message waited'}`}`, async () => {
  const s = await talk()
  await s.begin()
  let withdrawn: string | null = null
  s.runs.material(async (_tx, run) => (run.requestId === 'agreed' ? { text: 'Đồng ý', given: [] } : null))
  s.runs.standing(async (_tx, _account, runs) => runs.every(run => run.id !== withdrawn))
  const agreed = await s.work(BETWEEN, 'codex', undefined, { requestId: 'agreed' })
  if (when === 'before') withdrawn = agreed.id
  await s.send(NEXT, 'claude')
  if (when === 'while') {
    withdrawn = agreed.id
    assert.deepEqual(await s.claim(s.desk), [], 'its text is written again first')
  }
  const back = await s.take()
  assert.equal(times(back.prompt, ANSWER), when === 'never' ? 1 : 0)
  assert.equal(times(back.prompt, '(1 earlier answer of yours is left out, because what it was based on is gone. If the request needs it, ask.)'), when === 'never' ? 0 : 1)
  assert.equal(back.resumeSessionId, 'program-1')
})

for (const typed of ['Tiếp tục', 'Đổi tiêu đề thành Quý 1']) test(`a request stopped after its start and before Codex read it is told before "${typed}"`, async () => {
  const s = await talk('codex')
  await s.stopAfterStart(FIRST, 'codex')
  await s.send(typed, 'codex')
  const next = await s.take()
  assert.equal(next.resumeSessionId, 'program-1')
  assert.ok(next.prompt.endsWith(`after it.\nPerson: ${FIRST}\n\n${typed}`), next.prompt)
})
