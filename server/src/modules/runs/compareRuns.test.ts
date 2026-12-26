import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AskedResult, WorkSpec } from '../../../../shared/index.ts'
import { COMPARES_FROM, oneBefore, PAIRS_FROM } from '../machines/testing/install.ts'
import { bench as routerBench, REPO, type Paired } from './testing/router.ts'

const HEAD = 'b'.repeat(40)
const MAIN = 'c'.repeat(40)

const result = (n: number, commit = HEAD): AskedResult => ({ order: `wor_${n}`, key: `WO-${n}`, attempt: 1, commit })
const compare = (results = [result(1), result(2)], more: object = {}) => ({ action: 'compare', order: null, key: null, attempt: null, repository: REPO, results, quiet: true, ...more }) as WorkSpec

async function bench() {
  const s = await routerBench()
  const desk = await s.computer('Desk')
  let n = 0
  const ask = (work = compare(), on: Paired = desk, sessionId = `fits-${on.machineId}`) => s.start({ sessionId, requestId: `compare-${++n}`, machineId: on.machineId, work })
  const poll = async (version = COMPARES_FROM, on = desk) => (await s.poll(on, undefined, undefined, undefined, { version })).flatMap(c => (c.type === 'run' ? [c.run] : []))
  const answer = async (compared: unknown) => {
    const run = await ask()
    const [spec] = await poll()
    assert.equal(spec?.id, run.id)
    assert.equal((await s.report(desk.token, run.id, spec.leaseToken, [{ seq: 1, type: 'done', text: '', compared }])).status, 200)
    return s.run(run.id)
  }
  return { ...s, desk, ask, poll, answer }
}

const fits = { answer: 'yes', branch: 'main', commit: MAIN }
const said = (n: number, more: object = {}) => ({ key: `WO-${n}`, attempt: 1, commit: HEAD, fits, ...more })

test('a comparison leaves no record, session or notice, and keeps each answer beside the result it was asked for, with the server’s own time', async () => {
  const s = await bench()
  const before = (await s.changes(s.person.accountId)).length
  const conflict = { answer: 'no', branch: 'main', commit: MAIN, files: ['src/a.ts'], at: '2001-01-01T00:00:00.000Z' }
  const run = await s.answer({ results: [said(2, { fits: conflict, order: 'wor_9' }), said(1)] })
  const at = s.platform.clock.now().toISOString()
  assert.deepEqual([run.state, run.compared], ['done', [{ ...result(1), fits: { ...fits, at } }, { ...result(2), fits: { ...conflict, at } }]])
  await s.settled()
  assert.deepEqual((await s.changes(s.person.accountId)).slice(before).map(change => change.collection).filter(name => name !== 'computers'), [])
  assert.deepEqual((await s.platform.db.query('select session_id from runs_sessions')).rows, [])
  assert.deepEqual([await s.runs.latest(s.person.accountId), await s.outbox(), s.waiting], [[], [], []])
})

test('an answer that names anything but the results that were asked for, each once, is refused whole', async () => {
  const s = await bench()
  const refused: [string, unknown][] = [
    ['another key', { results: [said(1), said(3)] }],
    ['another attempt', { results: [said(1), said(2, { attempt: 2 })] }],
    ['another commit', { results: [said(1), said(2, { commit: MAIN })] }],
    ['one of them twice', { results: [said(1), said(1)] }],
    ['one left out', { results: [said(1)] }],
    ['one too many', { results: [said(1), said(2), said(3)] }],
    ['a reason Legan does not know', { results: [said(1), said(2, { fits: { answer: 'unknown', branch: 'main', why: 'fatal: no such folder' } })] }],
    ['too many files', { results: [said(1), said(2, { fits: { ...fits, answer: 'no', files: Array(51).fill('a') } })] }],
    ['a name that is too long', { results: [said(1), said(2, { fits: { ...fits, answer: 'no', files: ['a'.repeat(601)] } })] }],
    ['the evidence of a build', undefined],
  ]
  for (const [what, compared] of refused) {
    const { state, reason, compared: kept } = await s.answer(compared)
    assert.deepEqual([state, reason, kept], ['failed', 'report_unreadable', null], what)
  }
})

test('two comparisons of one repository asked at the same moment give one run, and another computer or repository has its own', async () => {
  const s = await bench()
  const asked = await Promise.allSettled([s.ask(compare(), s.desk, 'fits-one'), s.ask(compare(), s.desk, 'fits-two')])
  assert.deepEqual(asked.map(one => (one.status === 'fulfilled' ? one.value.state : one.reason.code)).toSorted(), ['compare_busy', 'queued'])
  const attic = await s.computer('Attic')
  assert.equal((await s.ask(compare(), attic)).state, 'queued')
  assert.equal((await s.ask(compare(undefined, { repository: 'github.com/acme/other' }), s.desk, 'fits-other')).state, 'queued')
  assert.equal((await s.platform.db.query('select 1 from runs_runs')).rowCount, 3)
  const [mine] = asked.flatMap(one => (one.status === 'fulfilled' ? [one.value] : []))
  assert.ok(mine)
  await s.runs.stop(s.person.accountId, mine.id)
  assert.equal((await s.ask()).state, 'queued')
})

test('a comparison that is not quiet is refused', async () => {
  const s = await bench()
  for (const quiet of [undefined, false, 'yes']) await assert.rejects(s.ask(compare(undefined, { quiet })), { code: 'quiet_refused' })
})

test('a computer with an older Legan is never handed a comparison', async () => {
  const s = await bench()
  const run = await s.ask()
  assert.deepEqual(await s.poll(oneBefore(COMPARES_FROM)), [])
  assert.equal((await s.run(run.id)).state, 'queued')
  assert.deepEqual((await s.poll()).map(one => one.id), [run.id])
})

test('builds that wait go out in the next poll, also behind more comparisons than one poll hands out', async () => {
  const s = await bench()
  const { id, source } = await s.keyOf(s.desk, 'claude')
  const compares: string[] = []
  for (const n of [1, 2, 3, 4, 5]) compares.push((await s.ask(compare(undefined, { repository: `github.com/acme/repo-${n}` }), s.desk, `fits-${n}`)).id)
  const builds = []
  for (const n of [1, 2]) {
    builds.push(await s.start({ sessionId: `wo-${n}`, prompt: 'Build it.', pick: { source, machine: s.desk.machineId }, machineId: s.desk.machineId, work: { action: 'build', order: `built_${n}`, key: `WO-${n}`, attempt: 1, title: 'Add it', repository: REPO, branch: `legan/wo-${n}`, from: null, account: id, proxy: null } }))
  }
  assert.deepEqual(builds.map(one => one.queuedReason), [null, null])
  const taken = (await s.poll()).map(one => one.id)
  assert.deepEqual([taken.length, builds.every(one => taken.includes(one.id)), taken.filter(one => compares.includes(one)).length], [5, true, 3])
})

test('a comparison may send no files', async () => {
  const s = await bench()
  const run = await s.ask()
  const [spec] = await s.poll()
  const form = new FormData()
  form.set('leaseToken', spec?.leaseToken ?? '')
  form.set('path', 'notes.txt')
  form.set('file', new Blob(['text']), 'notes.txt')
  const sent = await s.app.request(`/api/runner/runs/${run.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${s.desk.token}` }, body: form })
  assert.equal(sent.status, 409)
})

test('an answer about pairs names each pair that was asked for once, with at most five files, or it is refused whole', async () => {
  const s = await bench()
  const asked = compare([{ ...result(1), with: ['WO-2', 'WO-3'] }, result(2), result(3)])
  const answer = async (others: unknown, second: object = {}) => {
    const run = await s.ask(asked)
    const [spec] = await s.poll(PAIRS_FROM)
    assert.equal(spec?.id, run.id)
    await s.report(s.desk.token, run.id, spec.leaseToken, [{ seq: 1, type: 'done', text: '', compared: { results: [said(1, { others }), said(2, second), said(3)] } }])
    return s.run(run.id)
  }
  const [yes, no] = [{ key: 'WO-2', answer: 'yes' }, { key: 'WO-3', answer: 'no', files: ['a'] }]
  const refused: [string, unknown, object?][] = [
    ['none', undefined],
    ['one left out', [yes]],
    ['one twice', [yes, yes]],
    ['one that was not asked for', [yes, { ...no, key: 'WO-9' }]],
    ['one too many', [yes, no, { ...yes, key: 'WO-1' }]],
    ['six files', [yes, { ...no, files: Array(6).fill('a') }]],
    ['no files', [yes, { ...no, files: [] }]],
    ['a reason Legan does not know', [yes, { key: 'WO-3', answer: 'unknown', why: 'no such folder' }]],
    ['pairs beside a result without any', [yes, no], { others: [{ ...yes, key: 'WO-1' }] }],
  ]
  for (const [what, others, second] of refused) {
    const { state, reason, compared } = await answer(others, second)
    assert.deepEqual([state, reason, compared], ['failed', 'report_unreadable', null], what)
  }
  const { state, compared } = await answer([no, yes])
  const at = s.platform.clock.now().toISOString()
  assert.deepEqual([state, compared?.[0]?.others, compared?.[1]?.others], ['done', [{ ...no, at }, { ...yes, at }], undefined])
})

test('a computer that can’t compare pairs is never handed one', async () => {
  const s = await bench()
  const run = await s.ask(compare([{ ...result(1), with: ['WO-2'] }, result(2)]))
  assert.deepEqual(await s.poll(oneBefore(PAIRS_FROM)), [])
  assert.deepEqual((await s.poll(PAIRS_FROM)).map(one => one.id), [run.id])
})
