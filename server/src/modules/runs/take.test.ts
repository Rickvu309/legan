import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Tx } from '../../platform/index.ts'
import { queriesFiles } from '../files/testing/queries.ts'
import { testSignIn } from '../identity/index.ts'
import { setPollHold, type RunSpec } from '../machines/index.ts'
import { queriesDocumentsAndIssues, queriesMarks } from '../workspace/testing/queries.ts'
import { setup } from './testing/setup.ts'

const OMITTED = 'Something attached to this work has since been deleted or closed to Legan, so it isn’t here. If your answer may depend on it, say so.'
const NO_WEB = /You cannot use the web in this work/
const DELETED = 'Its document was deleted before the work started. Restore it, then send the work again.'
const PRIVATE = 'Its document comes from an issue that became private before the work started. Share that issue with Legan, then try again.'
const GONE = 'Its document comes from an issue that was deleted, so Legan can’t work on it.'

async function waiting() {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  const write = async (collection: string, id: string, data?: Record<string, unknown>, patch = false) => {
    const [result] = await s.records.mutate(accountId, 'browser', [{ mutationId: randomUUID(), collection, id, ...(data ? { op: patch ? 'patch' as const : 'put' as const, data } : { op: 'delete' as const }) }])
    assert.equal(result?.status, 'applied')
  }
  await write('projects', 'p-1', { name: 'Project' })
  await write('issues', 'OPEN', { title: 'Keep these words' })
  await write('issues', 'NOTE', { title: 'Budget notes', description: 'Draft figure', importedPrivate: true, project: 'p-1' })
  await write('documents', 'doc-a', { title: 'Cost table', issue: 'NOTE', body: [{ type: 'p', text: 'Draft total' }] })
  const close = () => write('issues', 'NOTE', { project: null }, true)
  const send = (input: Parameters<typeof s.start>[1]) => s.start(accountId, { sessionId: 'ses-check', message: 'Compare', ...input })
  const poll = (by = token) => s.claim(by)
  const take = async (by = token) => {
    const [run] = await poll(by)
    assert.ok(run)
    return run
  }
  const takeElsewhere = async () => {
    s.platform.clock.advance(61_000)
    return take((await s.pair(accountId, 'Desk')).token)
  }
  const finish = async (run: RunSpec, event: object = { type: 'done', text: 'Earlier reply', files: [] }) => {
    assert.equal((await s.report(token, run.id, run.leaseToken, [{ seq: 1, type: 'started', sessionId: 'agent-check' }, { seq: 2, ...event }])).status, 200)
  }
  const stored = async (id: string) => {
    const { rows: [row] } = await s.platform.db.query<{ n: string; message: string; note: string | null; prompt: string; fresh_prompt: string | null; rev: number; inputs: unknown; mode: string; web: boolean }>('select n, message, note, prompt, fresh_prompt, rev, inputs, mode, web from runs_runs where id = $1', [id])
    assert.ok(row)
    return row
  }
  const allow = (allowed: boolean) => s.records.allowWeb(accountId, 'OPEN', { requestId: randomUUID(), allowed })
  const marked = () => write('issues', 'OPEN', { outside: true }, true)
  return { ...s, accountId, token, write, close, send, pollNow: poll, take, takeElsewhere, finish, stored, allow, marked }
}

for (const what of ['issue', 'document'] as const) for (const change of ['closed', 'deleted'] as const) test(`a waiting message leaves out an attached ${what} that was ${change}`, async () => {
  const s = await waiting()
  const id = what === 'issue' ? 'NOTE' : 'doc-a'
  const run = await s.send({ issueId: 'OPEN', sources: [id] })
  const before = await s.stored(run.id)
  assert.match(before.prompt, /Draft/)
  if (change === 'closed') await s.close()
  else await s.write(what + 's', id)
  assert.deepEqual(await s.pollNow(), [])
  const spec = await s.take()
  const after = await s.stored(run.id)
  assert.deepEqual([spec.id, after.n, after.message], [run.id, before.n, before.message])
  assert.ok(spec.prompt.includes(OMITTED))
  assert.match(spec.prompt, /Keep these words/)
  assert.doesNotMatch(JSON.stringify([spec.prompt, spec.inputs]), /Budget notes|Cost table|Draft/)
})

test('work on a deleted document ends before the computer takes it', async () => {
  const s = await waiting()
  const run = await s.send({ documentId: 'doc-a' })
  await s.write('documents', 'doc-a')
  assert.deepEqual(await s.pollNow(), [])
  assert.equal((await s.runs.get(s.accountId, run.id))?.error, DELETED)
})

for (const gone of [false, true]) test(`work tried again ends when its document comes from a ${gone ? 'deleted' : 'private'} issue`, async () => {
  const s = await waiting()
  const first = await s.send({ documentId: 'doc-a' })
  await s.finish(await s.take(), { type: 'failed', error: 'Try again' })
  const next = await s.runs.rerun(s.accountId, first.id, { startedBy: s.accountId })
  await s.close()
  if (gone) await s.write('issues', 'NOTE')
  assert.deepEqual(await s.pollNow(), [])
  assert.equal((await s.runs.get(s.accountId, next.id))?.error, gone ? GONE : PRIVATE)
})

test('the first request on a document page still starts after its issue becomes private', async () => {
  const s = await waiting()
  const run = await s.send({ documentId: 'doc-a' })
  await s.close()
  assert.equal((await s.take()).id, run.id)
})

for (const closed of [false, true]) test(`a later message ${closed ? 'starts fresh after a document closes' : 'keeps the conversation after a document is deleted'}`, async () => {
  const s = await waiting()
  await s.send({ sources: ['doc-a'] })
  const first = await s.take()
  await s.finish(first)
  await s.send({ message: 'Continue' })
  if (closed) await s.close()
  else await s.write('documents', 'doc-a')
  assert.deepEqual(await s.pollNow(), [])
  const next = await s.takeElsewhere()
  assert.equal(next.prompt.includes('Earlier reply'), !closed)
  assert.equal(next.folder === first.folder, !closed)
  assert.ok(next.prompt.includes(OMITTED))
  assert.doesNotMatch(JSON.stringify([next.prompt, next.inputs]), /Cost table|Draft total/)
})

test('a file marked after queuing narrows the work when it is taken', async () => {
  const s = await waiting()
  const file = { name: 'brief.txt', body: Buffer.from('Words'), source: 'export', idempotencyKey: 'brief' } as const
  const ref = await s.files.put(s.accountId, { ...file, outside: false })
  const run = await s.send({ issueId: 'OPEN', inputs: [{ fileId: ref.id, path: 'inputs/brief.txt' }] })
  assert.equal(run.mode, 'work')
  await s.files.put(s.accountId, { ...file, outside: true })
  assert.deepEqual(await s.pollNow(), [])
  const spec = await s.take()
  assert.deepEqual([spec.mode, spec.web, spec.inputs[0]?.fileId], ['outside', false, ref.id])
  assert.match(spec.prompt, NO_WEB)
})

test('lifting a mark and allowing the web keep the stored limits', async t => {
  const s = await waiting()
  const ref = await s.files.put(s.accountId, { name: 'brief.txt', body: Buffer.from('Word'), source: 'export', outside: false })
  const { origins } = s.files
  const mark = t.mock.method(s.files, 'origins', async (...args: Parameters<typeof origins>) => (await origins(...args)).map(file => ({ ...file, outside: true })))
  const run = await s.send({ issueId: 'OPEN', inputs: [{ fileId: ref.id, path: 'inputs/brief.txt' }] })
  mark.mock.restore()
  await s.allow(true)
  const spec = await s.take()
  assert.deepEqual([spec.mode, spec.web], ['outside', false])
  assert.equal(spec.prompt, (await s.stored(run.id)).prompt)
  assert.match(spec.prompt, NO_WEB)
})

for (const other of [false, true]) test(`turning off the web narrows both prompts before a ${other ? 'different' : 'returning'} computer takes the work`, async () => {
  const s = await waiting()
  await s.marked()
  await s.allow(true)
  await s.send({ issueId: 'OPEN' })
  await s.finish(await s.take())
  const run = await s.send({ issueId: 'OPEN', message: 'Continue' })
  assert.equal(run.web, true)
  await s.allow(false)
  assert.deepEqual(await s.pollNow(), [])
  const saved = await s.stored(run.id)
  assert.match(saved.prompt, NO_WEB)
  assert.match(saved.fresh_prompt ?? '', NO_WEB)
  const spec = other ? await s.takeElsewhere() : await s.take()
  assert.equal(spec.resumeSessionId, other ? undefined : 'agent-check')
  assert.equal(spec.prompt, other ? saved.fresh_prompt : saved.prompt)
  assert.equal(spec.web, false)
})

test('a second offer checks web permission again', async () => {
  const s = await waiting()
  await s.marked()
  await s.allow(true)
  await s.send({ issueId: 'OPEN' })
  const first = await s.take()
  assert.equal(first.web, true)
  await s.allow(false)
  s.platform.clock.advance(30_000)
  assert.deepEqual(await s.pollNow(), [])
  const again = await s.take()
  assert.deepEqual([again.id, again.web], [first.id, false])
  assert.match(again.prompt, NO_WEB)
})

test('another computer takes the work without its deleted document', async () => {
  const s = await waiting()
  await s.send({ sources: ['doc-a'] })
  const first = await s.take()
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.runs.get(s.accountId, first.id))?.state, 'queued')
  await s.write('documents', 'doc-a')
  const { token } = await s.pair(s.accountId, 'Desk')
  assert.deepEqual(await s.pollNow(token), [])
  const again = await s.take(token)
  assert.equal(again.id, first.id)
  assert.ok(again.prompt.includes(OMITTED))
  assert.doesNotMatch(JSON.stringify(again.inputs) + again.prompt, /Cost table|Draft total/)
})

test('unchanged work keeps the exact prompt, input list and web with one metadata check per kind, and two looks at the marks', async t => {
  const s = await waiting()
  const file = await s.files.put(s.accountId, { name: 'brief.txt', body: Buffer.from('Words'), source: 'export', outside: false })
  const run = await s.send({ sources: ['doc-a'], inputs: [{ fileId: file.id, path: 'inputs/brief.txt' }] })
  const before = await s.stored(run.id)
  const queries: string[] = []
  const { tx } = s.platform.db
  t.mock.method(s.platform.db, 'tx', (fn: (q: Tx) => Promise<unknown>) => tx(async q => fn({ ...q, query(sql, params) {
    queries.push(sql)
    return q.query(sql, params)
  } })))
  const spec = await s.take()
  const after = await s.stored(run.id)
  assert.deepEqual([spec.prompt, after.inputs, spec.mode, spec.web], [before.prompt, before.inputs, 'work', true])
  assert.equal(queries.filter(queriesFiles).length, 1)
  assert.equal(queries.filter(sql => queriesDocumentsAndIssues(sql) && !queriesMarks(sql)).length, 1)
  assert.equal(queries.filter(queriesMarks).length, 2)
})

test('two polls hand the work out once, with the latest change', async () => {
  const s = await waiting()
  await s.write('documents', 'doc-b', { title: 'Second draft', body: [] })
  let rewrites = 0
  s.runs.promptRules(async () => {
    if (++rewrites === 2) await s.write('documents', 'doc-b')
    return null
  })
  const run = await s.send({ sources: ['doc-a', 'doc-b'] })
  await s.write('documents', 'doc-a')
  assert.deepEqual(await s.pollNow(), [])
  s.platform.clock.advance(10_000)
  assert.deepEqual(await s.pollNow(), [])
  const taken = (await Promise.all([s.pollNow(), s.pollNow()])).flat()
  assert.deepEqual(taken.map(spec => spec.id), [run.id])
  assert.doesNotMatch(JSON.stringify(taken), /Cost table|Second draft/)
})

test('a changed run keeps its stored prompt', async () => {
  const s = await waiting()
  let ready = false
  s.runs.promptRules(async (_, run) => {
    if (ready) await s.runs.stop(s.accountId, run.runId)
    return null
  })
  const run = await s.send({ sources: ['doc-a'] })
  const before = await s.stored(run.id)
  ready = true
  await s.write('documents', 'doc-a')
  assert.deepEqual(await s.pollNow(), [])
  assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'stopped')
  assert.equal((await s.stored(run.id)).prompt, before.prompt)
})

test('one poll stays open across ten-second pauses when preparing work keeps failing', async t => {
  const s = await waiting()
  await s.send({ sources: ['doc-a'] })
  await s.write('documents', 'doc-a')
  const attempts: number[] = []
  const start = s.platform.clock.now().getTime()
  setPollHold(s.platform, 15_000, 30_000)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const timers = t.mock.method(globalThis, 'setTimeout')
  s.runs.promptRules(async (_, run) => {
    if (!run.retained) return null
    timers.mock.resetCalls()
    attempts.push(s.platform.clock.now().getTime() - start)
    throw new Error('Try later')
  })
  let answered = 0
  const poll = s.pollNow().finally(() => { answered++ })
  for (const count of [1, 2, 3]) {
    while (attempts.length < count || !timers.mock.calls.some(({ arguments: [, ms], stack }) => ms === 10_000 && /^\s+at \S*onPoll \(.*\/runs\/store\.ts/m.test(stack.stack ?? ''))) {
      if (answered) break
      await sleep(5)
    }
    assert.equal(answered, 0)
    assert.ok(!timers.mock.calls.some(({ arguments: [, ms], stack }) => ms === 1000 && stack.stack?.includes('/runs/store.ts')))
    if (count === 3) break
    s.platform.clock.advance(10_000)
    t.mock.timers.tick(10_000)
  }
  const other = await s.send({ sessionId: 'ses-ready' })
  assert.deepEqual((await poll).map(run => run.id), [other.id])
  assert.deepEqual(attempts, [0, 10_000, 20_000])
  assert.equal(answered, 1)
})

test('each further change during a successful preparation waits ten seconds', async () => {
  const s = await waiting()
  for (const id of ['doc-b', 'doc-c']) await s.write('documents', id, { title: id, body: [] })
  const run = await s.send({ sources: ['doc-a', 'doc-b', 'doc-c'] })
  const changes = ['doc-b', 'doc-c']
  let attempts = 0
  s.runs.promptRules(async () => {
    attempts++
    const next = changes.shift()
    if (next) await s.write('documents', next)
    return null
  })
  await s.write('documents', 'doc-a')
  assert.deepEqual(await s.pollNow(), [])
  for (const count of [1, 2]) {
    s.platform.clock.advance(9_999)
    assert.deepEqual(await s.pollNow(), [])
    assert.equal(attempts, count)
    s.platform.clock.advance(1)
    assert.deepEqual(await s.pollNow(), [])
    assert.equal(attempts, count + 1)
  }
  assert.equal((await s.take()).id, run.id)
})

test('the same computer takes other work during a pause in preparation', async () => {
  const s = await waiting()
  const waitingRun = await s.send({ sources: ['doc-a'] })
  let attempts = 0
  s.runs.promptRules(async (_, run) => {
    if (run.runId !== waitingRun.id) return null
    attempts++
    throw new Error('Try later')
  })
  await s.write('documents', 'doc-a')
  assert.deepEqual(await s.pollNow(), [])
  const ready = await s.send({ sessionId: 'ses-ready' })
  assert.deepEqual((await s.pollNow()).map(run => run.id), [ready.id])
  assert.equal(attempts, 1)
  assert.equal((await s.runs.get(s.accountId, waitingRun.id))?.state, 'queued')
})

test('a late confirmation during a preparation pause waits for the next look', async t => {
  const s = await waiting()
  await s.send({ sources: ['doc-a'] })
  const first = await s.take()
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  assert.equal((await s.runs.get(s.accountId, first.id))?.state, 'queued')
  await s.write('documents', 'doc-a')
  let attempts = 0
  s.runs.promptRules(async () => {
    if (++attempts === 1) throw new Error('Try later')
    return null
  })
  assert.deepEqual(await s.pollNow(), [])
  assert.equal(attempts, 1)
  assert.equal((await s.report(s.token, first.id, first.leaseToken, [])).status, 200)
  assert.equal((await s.runs.get(s.accountId, first.id))?.state, 'running')
  const looks = t.mock.method(s.records, 'atTake')
  setPollHold(s.platform, 1000)
  assert.deepEqual(await s.pollNow(), [])
  assert.ok(looks.mock.callCount() <= 1)
  assert.equal(attempts, 1)
  setPollHold(s.platform, 0)
  s.platform.clock.advance(10_000)
  assert.deepEqual(await s.pollNow(), [])
  const next = await s.take()
  assert.equal(next.id, first.id)
  assert.ok(next.prompt.includes(OMITTED))
})

test('the first successful preparation lets the computer take the work at once', async () => {
  const s = await waiting()
  const run = await s.send({ sources: ['doc-a'] })
  await s.write('documents', 'doc-a')
  const before = s.platform.clock.now()
  assert.deepEqual(await s.pollNow(), [])
  const spec = await s.take()
  assert.equal(spec.id, run.id)
  assert.ok(spec.prompt.includes(OMITTED))
  assert.deepEqual(s.platform.clock.now(), before)
})

for (const changed of [false, true]) test(changed ? 'a change of sources keeps the count of sixty consecutive preparations' : 'work ends after sixty consecutive attempts to prepare it', async () => {
  const s = await waiting()
  await s.write('documents', 'doc-b', { title: 'Second draft', body: [] })
  const run = await s.send({ sources: ['doc-a', 'doc-b'] })
  await s.write('documents', 'doc-a')
  let attempts = 0
  s.runs.promptRules(async () => {
    attempts++
    if (changed && attempts === 1) return null
    throw new Error('Try later')
  })
  for (let attempt = 1; attempt <= 60; attempt++) {
    assert.deepEqual(await s.pollNow(), [])
    assert.equal(attempts, attempt)
    if (attempt === 1 && changed) {
      assert.ok((await s.stored(run.id)).prompt.includes(OMITTED))
      await s.write('documents', 'doc-b')
    }
    s.platform.clock.advance(attempt === 1 ? 11 * 60_000 : 10_000)
  }
  assert.equal((await s.runs.get(s.accountId, run.id))?.state, 'queued')
  assert.deepEqual(await s.pollNow(), [])
  assert.equal(attempts, 60)
  const ended = await s.runs.get(s.accountId, run.id)
  assert.deepEqual([ended?.state, ended?.reason, ended?.error], ['failed', 'sources_not_read', 'Legan couldn’t read the sources for this work. Send it again.'])
})

test('the computer waits for prompt preparation outside the poll transaction', async t => {
  const s = await waiting()
  let checking = false
  let inPoll = false
  const seen: string[] = []
  const { tx } = s.platform.db
  t.mock.method(s.platform.db, 'tx', (fn: (q: Tx) => Promise<unknown>) => tx(async q => {
    try {
      return await fn({ ...q, query(sql, params) {
        if (sql.includes('for update skip locked') && sql.includes('runs_runs')) inPoll = true
        return q.query(sql, params)
      } })
    } finally {
      inPoll = false
    }
  }))
  const { get } = s.records
  t.mock.method(s.records, 'get', (...args: Parameters<typeof get>) => {
    if (checking && args[1] === 'issues' && !args[3]?.tx) seen.push(inPoll ? 'inside' : 'gather')
    return get(...args)
  })
  s.runs.promptRules(async () => {
    if (checking) seen.push(inPoll ? 'inside' : 'provider')
    return null
  })
  await s.send({ issueId: 'OPEN', sources: ['doc-a'] })
  const open = t.mock.method(s.platform.files, 'open')
  const text = t.mock.method(s.files, 'text')
  await s.write('documents', 'doc-a')
  checking = true
  assert.deepEqual(await s.pollNow(), [])
  assert.ok(seen.includes('gather') && seen.includes('provider'))
  assert.ok(!seen.includes('inside'))
  assert.deepEqual([open.mock.callCount(), text.mock.callCount()], [0, 0])
})

test('a computer returning after eleven minutes takes the work after a second source closes', async () => {
  const s = await waiting()
  await s.write('documents', 'doc-b', { title: 'Second draft', body: [] })
  const run = await s.send({ sources: ['doc-a', 'doc-b'] })
  await s.write('documents', 'doc-a')
  assert.deepEqual(await s.pollNow(), [])
  assert.ok((await s.stored(run.id)).prompt.includes(OMITTED))
  s.platform.clock.advance(11 * 60_000)
  await s.write('documents', 'doc-b')
  assert.deepEqual(await s.pollNow(), [])
  const taken = await s.take()
  assert.equal(taken.id, run.id)
  assert.ok(taken.prompt.includes(OMITTED))
  assert.doesNotMatch(JSON.stringify(taken), /Cost table|Second draft/)
})

test('the message stays on the run when its quoted document closes and only the request goes to the computer', async () => {
  const s = await waiting()
  const message = 'Compare this\n\n> **Cost table**\n> Draft total\n\nwith the last plan.'
  const run = await s.send({ message, quote: [{ document: 'doc-a', run: null }] })
  await s.close()
  assert.deepEqual(await s.pollNow(), [])
  const spec = await s.take()
  assert.equal((await s.stored(run.id)).message, message)
  assert.match(spec.prompt, /Compare this\s+with the last plan/)
  assert.doesNotMatch(spec.prompt, /Cost table|Draft total/)
  assert.ok(spec.prompt.includes(OMITTED))
})

for (const when of ['in the poll', 'when gathering', 'when reading'] as const)
  test(`waiting work whose issue closed keeps its private edits out of both prompts, ${when}`, async t => {
    const s = await waiting()
    if (when !== 'in the poll') {
      await s.send({ issueId: 'OPEN' })
      await s.finish(await s.take())
    }
    const run = await s.send({ issueId: 'OPEN', sources: ['doc-a'] })
    const before = await s.stored(run.id)
    assert.match(before.fresh_prompt ?? before.prompt, /Keep these words/)
    if (when !== 'in the poll') assert.ok(before.fresh_prompt)
    await s.write('documents', 'doc-a')
    const close = () => s.write('issues', 'OPEN', { importedPrivate: true, project: null, title: 'Private revision', description: 'Revised amount' }, true)
    let read = false
    if (when === 'in the poll') await close()
    else {
      const edited = Promise.withResolvers<void>()
      const { closedRefs, get } = s.records
      let once = true
      s.records.closedRefs = async (account, refs, options) => {
        if (!once || options?.tx || !refs.some(ref => ref.id === 'OPEN')) return closedRefs(account, refs, options)
        once = false
        const checked = when === 'when reading' ? await closedRefs(account, refs, options) : null
        await close()
        edited.resolve()
        return checked ?? closedRefs(account, refs, options)
      }
      t.mock.method(s.records, 'get', async (...args: Parameters<typeof get>) => {
        if (args[1] === 'issues' && args[2] === 'OPEN' && !args[3]?.tx) {
          await edited.promise
          read = true
        }
        return get(...args)
      })
    }
    let prepared = 0
    s.runs.promptRules(async () => {
      prepared++
      return null
    })
    assert.deepEqual(await s.pollNow(), [])
    const after = await s.stored(run.id)
    assert.doesNotMatch(JSON.stringify([after.prompt, after.fresh_prompt]), /Private revision|Revised amount/)
    assert.equal(after.prompt, before.prompt)
    assert.equal(read, when !== 'in the poll')
    assert.equal(prepared, when === 'when reading' ? 1 : 0)
    assert.deepEqual(await s.pollNow(), [])
    const ended = await s.runs.get(s.accountId, run.id)
    assert.deepEqual([ended?.state, ended?.reason, ended?.error], ['failed', 'issue_private', 'Its issue became private before the work started. Share it with Legan, then try again.'])
  })

for (const quoted of [false, true]) test(`work that is prepared again holds the earlier answer as the agent wrote it${quoted ? ', and a quote of the added line in marks' : ''}`, async () => {
  const s = await waiting()
  const { id: fileId } = await s.files.put(s.accountId, { name: 'plan.txt', body: new TextEncoder().encode('Plan'), source: 'channel' })
  await s.write('projects', 'p-2', { name: 'Audit', files: [{ id: fileId, fileId, name: 'plan.txt', usedByLegan: true }] })
  await s.write('issues', 'OPEN', { project: 'p-2' }, true)
  const first = await s.send({ issueId: 'OPEN' })
  await s.finish(await s.take())
  const { note } = await s.stored(first.id)
  assert.match(note ?? '', /“plan\.txt”/)
  const message = quoted ? `> **${note}**\n\nContinue` : 'Continue'
  const run = await s.send({ issueId: 'OPEN', sources: ['doc-a'], message, ...(quoted && { quote: [{ run: first.id, document: null }] }) })
  const before = await s.stored(run.id)
  await s.write('documents', 'doc-a')
  assert.deepEqual(await s.pollNow(), [])
  const { prompt } = await s.takeElsewhere()
  assert.notEqual(prompt, before.fresh_prompt)
  assert.ok(prompt.includes(OMITTED))
  assert.match(prompt, /You: Earlier reply\n/)
  const inMarks = [...prompt.matchAll(/<<<TEXT_FROM_OUTSIDE id="([a-f0-9]{16})">>>\n([\s\S]*?)\n\s*<<<END_TEXT_FROM_OUTSIDE id="\1">>>/g)].map(found => found[2]?.trim())
  assert.deepEqual(inMarks, quoted ? [`> **${note}**`] : [])
  assert.equal(prompt.split('plan.txt').length - 1, quoted ? 1 : 0)
})

test('an earlier issue still belongs to the chat after a fresh start', async () => {
  const s = await waiting()
  await s.send({ issueId: 'OPEN', sources: ['doc-a'] })
  await s.finish(await s.take())
  await s.close()
  const next = await s.send({ message: 'And tomorrow?' })
  const { rows: [row] } = await s.platform.db.query<{ without: string[] }>('select without from runs_runs where id = $1', [next.id])
  assert.equal(row?.without.length, 1)
  await s.write('issues', 'OPEN', { importedPrivate: true, project: null }, true)
  assert.deepEqual(await s.pollNow(), [])
  assert.equal((await s.runs.get(s.accountId, next.id))?.error, 'An issue from earlier in this chat became private before the work started. Share it with Legan, then try again.')
})

const LEFT_OUT = 'Something attached to this work was deleted or is private now, so Legan worked without it.'

for (const change of ['closed', 'deleted']) test(`Legan leaves out a ${change} attachment and tells the person once in the chat`, async () => {
  const s = await waiting()
  await s.send({ issueId: 'OPEN' })
  await s.finish(await s.take())
  const path = 'reference/Forecast.md'
  const inputs = await Promise.all([path, path + '.txt'].map(async name => {
    const file = await s.files.put(s.accountId, { name: name.slice('reference/'.length), body: Buffer.from('Draft total'), source: 'export', outside: false })
    return { path: name, fileId: file.id, ...(name === path && { document: 'doc-a' }) }
  }))
  s.runs.promptRules(async (_, run) => run.sources.includes('doc-a') ? { instructions: 'Read the attached table.', inputs } : null)
  const message = 'Compare this\n\n> **Cost table**\n> Quoted figure\n\nwith the plan.'
  const run = await s.send({ issueId: 'OPEN', message, sources: ['doc-a'], quote: [{ document: 'doc-a', run: null }] })
  const before = await s.stored(run.id)
  assert.match(before.prompt, /Quoted figure/)
  assert.ok(before.fresh_prompt)
  assert.deepEqual(run.inputs.map(file => file.path), [path, path + '.txt'])
  if (change === 'closed') await s.close()
  else await s.write('documents', 'doc-a')
  assert.deepEqual(await s.pollNow(), [])
  const after = await s.stored(run.id)
  assert.ok(after.prompt.includes(OMITTED) && after.fresh_prompt?.includes(OMITTED))
  assert.deepEqual(after.inputs, [])
  assert.doesNotMatch(JSON.stringify([after.prompt, after.fresh_prompt, after.inputs, after.note]), /Cost table|Draft total|Forecast|Quoted figure|doc-a/)
  const spec = await s.take()
  assert.deepEqual(spec.inputs, [])
  await s.finish(spec)
  assert.equal(after.note, LEFT_OUT)
  assert.equal((await s.runs.get(s.accountId, run.id))?.text, `Earlier reply\n\n${LEFT_OUT}`)
  await s.write('documents', 'doc-b', { title: 'Later draft', body: [] })
  const next = await s.send({ issueId: 'OPEN', message: 'And tomorrow?', sources: ['doc-b'] })
  await s.write('documents', 'doc-b')
  assert.deepEqual(await s.pollNow(), [])
  const later = await s.take()
  assert.ok(later.prompt.includes(OMITTED))
  await s.finish(later)
  assert.equal((await s.runs.get(s.accountId, next.id))?.text, 'Earlier reply')
})

const MISSING = 'Legan couldn’t open something you mentioned, so this work went ahead without it.'

for (const change of ['web permission', 'attachment'] as const) test(`work that is prepared again after a change of its ${change} still says that something mentioned could not be opened`, async () => {
  const s = await waiting()
  await s.marked()
  await s.allow(true)
  const run = await s.send({ issueId: 'OPEN', sources: ['doc-a', 'no-such-id'], chosen: 'by the person in the app' })
  const before = await s.stored(run.id)
  assert.equal(before.note, MISSING)
  if (change === 'attachment') await s.write('documents', 'doc-a')
  else await s.allow(false)
  assert.deepEqual(await s.pollNow(), [])
  const after = await s.stored(run.id)
  assert.notEqual(after.prompt, before.prompt)
  assert.equal(after.note, change === 'attachment' ? `${LEFT_OUT}\n\n${MISSING}` : MISSING)
  await s.finish(await s.take())
  assert.equal((await s.runs.get(s.accountId, run.id))?.text, `Earlier reply\n\n${after.note}`)
})

test('a change of web permission alone leaves the answer without an attachment notice', async () => {
  const s = await waiting()
  await s.marked()
  await s.allow(true)
  const run = await s.send({ issueId: 'OPEN' })
  await s.allow(false)
  assert.deepEqual(await s.pollNow(), [])
  const spec = await s.take()
  assert.ok(!spec.prompt.includes(OMITTED))
  await s.finish(spec)
  assert.equal((await s.runs.get(s.accountId, run.id))?.text, 'Earlier reply')
})

const unread = [
  { id: 'doc-a', title: 'Cost table', outside: false },
  { id: 'doc-b', title: 'Forecast', outside: false },
]

for (const change of ['another source is deleted', 'an unread document is deleted', 'an unread document becomes private', 'the work is prepared twice', 'every document fit'] as const) test(`waiting work names no unread documents when ${change}`, async () => {
  const s = await waiting()
  await s.write('documents', 'doc-b', { title: 'Forecast' })
  await s.write('documents', 'doc-c', { title: 'Agenda' })
  await s.write('documents', 'doc-d', { title: 'Index' })
  await s.send({ issueId: 'OPEN' })
  await s.finish(await s.take())
  const fits = change === 'every document fit'
  const run = await s.send({ issueId: 'OPEN', sources: ['doc-c', 'doc-d'], tooLong: fits ? [] : unread, message: 'Continue' })
  const before = await s.stored(run.id)
  if (!fits) assert.match(before.note ?? '', /“Cost table” and “Forecast”/)
  if (change === 'an unread document becomes private') await s.close()
  else await s.write('documents', change === 'an unread document is deleted' ? 'doc-a' : 'doc-c')
  assert.deepEqual(await s.pollNow(), [])
  if (change === 'the work is prepared twice') {
    const first = await s.stored(run.id)
    s.platform.clock.advance(10_000)
    await s.write('documents', 'doc-d')
    assert.deepEqual(await s.pollNow(), [])
    assert.ok((await s.stored(run.id)).rev > first.rev)
  }
  const after = await s.stored(run.id)
  const prompt = 'Legan left one or more documents out of this work, because there was too much text. You can not see which. Do not guess what they say. If your answer may depend on them, say so.'
  const note = 'Legan left one or more documents out of this work, because there was too much text.'
  for (const [text, sentence] of [[after.prompt, prompt], [after.fresh_prompt, prompt], [after.note, note]] as const) {
    assert.ok(text)
    assert.doesNotMatch(text, /Cost table|Forecast/)
    assert.equal(text.split(sentence).length - 1, fits ? 0 : 1)
  }
})

for (const again of ['tried again', 'started again by a reply', 'asked for again after it failed', 'answered after a question'] as const) test(`work that is ${again} still says that documents were left out, without their names`, async () => {
  const s = await waiting()
  await s.write('documents', 'doc-c', { title: 'Agenda' })
  const first = await s.send({ issueId: 'OPEN', sources: ['doc-c'], tooLong: unread })
  const stop = again === 'answered after a question' ? { type: 'question', text: 'For whom?' } : { type: 'failed', error: 'It stopped' }
  await s.finish(await s.take(), stop)
  const repeat = async (id: typeof first.id) => again === 'tried again' ? s.runs.rerun(s.accountId, id, { startedBy: s.accountId })
    : again === 'answered after a question' ? s.runs.answer(s.accountId, id, { startedBy: s.accountId, text: 'For the shop' })
      : again === 'asked for again after it failed' ? s.send({ issueId: 'OPEN', message: 'Go on' })
        : s.runs.start(s.accountId, { startedBy: s.accountId, sessionId: 'ses-check', issueId: 'OPEN', message: 'Go on' }, { replyToRun: id })
  const second = await repeat(first.id)
  await s.finish(await s.take(), stop)
  const third = await repeat(second.id)
  for (const { id } of [second, third]) {
    const run = await s.stored(id)
    assert.equal(run.note, 'Legan left one or more documents out of this work, because there was too much text.')
    assert.equal(run.prompt.split('You can not see which.').length - 1, 1)
    assert.doesNotMatch(run.prompt, /Cost table|Forecast/)
  }
  await s.finish(await s.take())
  const next = await s.send({ issueId: 'OPEN', message: 'And tomorrow?' })
  assert.equal((await s.stored(next.id)).note, null)
})

for (const after of ['a question', 'a failure'] as const) test(`a message after ${after} that brings its own documents says only what is true of them`, async () => {
  const s = await waiting()
  await s.write('documents', 'doc-c', { title: 'Agenda' })
  await s.write('documents', 'doc-d', { title: 'Index' })
  const go = async (own: Pick<NonNullable<Parameters<typeof s.send>[0]>, 'sources' | 'chosen' | 'tooLong'>) => {
    const sessionId = randomUUID()
    const first = await s.send({ issueId: 'OPEN', sessionId, sources: ['doc-d'], tooLong: unread.slice(0, 1) })
    await s.finish(await s.take(), after === 'a question' ? { type: 'question', text: 'For whom?' } : { type: 'failed', error: 'It stopped' })
    const next = after === 'a question'
      ? await s.runs.answer(s.accountId, first.id, { startedBy: s.accountId, text: 'Yes, do exactly that', ...own })
      : await s.send({ issueId: 'OPEN', sessionId, message: 'Yes, do exactly that', ...own })
    const { note } = await s.stored(next.id)
    await s.finish(await s.take())
    return note
  }
  assert.equal(await go({ sources: ['doc-a'], chosen: ['doc-a'] }), null)
  assert.equal(await go({ sources: ['doc-a', 'doc-c'], chosen: [] }), null)
  assert.equal(await go({ chosen: [], tooLong: [{ id: 'doc-c', title: 'Agenda', outside: false }] }), 'Legan didn’t read “Agenda”, because there was too much text for this work.')
  assert.equal(await go({ sources: ['doc-a'] }), null)
  assert.equal(await go({ sources: ['doc-a'], chosen: 'by the person in the app' }), null)
  for (const own of [{}, { chosen: [] }, { sources: ['doc-d'] }]) assert.equal(await go(own), 'Legan left one or more documents out of this work, because there was too much text.')
})

test('work on a document without an issue says what did not fit and keeps the web off for outside text', async () => {
  const s = await waiting()
  await s.write('documents', 'doc-page', { title: 'Page', outside: true })
  const run = await s.send({ documentId: 'doc-page', tooLong: unread.slice(0, 1) })
  const spec = await s.take()
  assert.equal(spec.web, false)
  assert.match(spec.prompt, /too much text for this work: “Cost table”/)
  await s.finish(spec)
  assert.match((await s.runs.get(s.accountId, run.id))?.text ?? '', /Legan didn’t read “Cost table”/)
})

test('a document added by hand can be changed and only the other document is named as unread', async () => {
  const s = await waiting()
  await s.write('documents', 'doc-b', { title: 'Forecast', issue: 'OPEN' })
  const run = await s.send({ issueId: 'OPEN', sources: ['doc-b'], chosen: 'by the person in the app', addedByHand: ['doc-b'], tooLong: unread })
  assert.deepEqual(run.chosen, ['doc-b'])
  const spec = await s.take()
  assert.match(spec.prompt, /too much text for this work: “Cost table”\./)
  await s.finish(spec)
  assert.match((await s.runs.get(s.accountId, run.id))?.text ?? '', /Legan didn’t read “Cost table”, because/)
})
