import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId, RunId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { type RunView } from '../runs/index.ts'
import { deckIdOf, documentsIn, ended, endedBeforeTake, held, note, s, SHUT, titlesOf, toolsOf, twoSlides, upload, writeAll } from './testing/deckRuns.ts'

const DROPPED = {
  slides: 'Legan finished, but the deck was deleted while it worked, so its changes were not applied.',
  text: 'Legan finished, but the document was deleted while it worked, so its changes were not applied. The file is attached.',
}

const BOTH = 'Legan finished, but the document was deleted while it worked, so its changes were not applied. The file and its earlier draft are attached.'
const CUT_OFF = {
  slides: 'The deck was deleted while Legan worked, so its changes were not applied.',
  text: 'The document was deleted while Legan worked, so its changes were not applied. The draft is attached.',
}
const attached = (entry: Record<string, unknown> | null | undefined) => ((entry?.['attach'] ?? []) as { fileId: string; name: string }[]).map(({ fileId, name }) => [fileId, name])

const commentsOf = async (runId: string) => (await s.records.list<string>(s.browser.accountId, 'activity')).flatMap(({ id, data }) => (data?.['run'] === runId && id !== `act-${runId}` ? [data] : []))
const commentOf = async (runId: string): Promise<string> => {
  const [one, ...more] = (await s.records.list<string>(s.browser.accountId, 'activity')).filter(({ id, data }) => data?.['run'] === runId && id !== `act-${runId}`)
  assert.ok(one && !more.length)
  return one.id
}
const everyDocument = async () => (await s.records.list(s.browser.accountId, 'documents')).map(({ id }) => id).toSorted()
const historyOf = async (id: string) => ((await (await s.get(`/api/documents/${id}/versions`)).json()) as { versions: { n: number; run: string | null }[] }).versions.map(({ n, run }) => [n, run])
const loses = async () => {
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.platform.outbox.drain()
}

type Line = { id: string; runId?: string; type: string; body?: string; about?: string; at: string; attach?: { fileId: string; name: string }[] }
const linesOf = async (id: string, runId: string) =>
  (((await s.records.get<string>(s.browser.accountId, 'agentSessions', `ses-${id}`))?.data?.['activities'] ?? []) as Line[]).filter(line => line.runId === runId && line.about === 'result')
const says = (entry: Record<string, unknown>) => [entry['text'] ?? entry['body'], attached(entry)]
const sameInTalk = async (id: string, runId: string) => {
  assert.deepEqual((await linesOf(id, runId)).map(says), (await commentsOf(runId)).map(entry => says(entry ?? {})))
}
let deliveries = 0
const settlesAgain = async (run: RunView, state: 'lost' | 'done', times = 1) => {
  const payload = { runId: run.id, accountId: s.browser.accountId, sessionId: run.sessionId, state, issueId: run.issueId, documentId: run.documentId }
  for (let i = 0; i < times; i++) await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.settled.documents', `${run.id}:again-${++deliveries}`, payload))
  await s.platform.outbox.drain()
}

const failures = () => s.platform.logs.filter(entry => entry['event'] === 'outbox.handler_failed').length

for (const [kind, named] of [['slides', 'a deck'], ['text', 'a text']] as const) {
  for (const [what, id, changes] of [
    ['deleted', 'gone', []],
    ['deleted after its issue became private', 'shut', [SHUT]],
    ['deleted with the issue of the work', 'both', []],
  ] as const) test(`${named} ${what} while Legan changes it stays deleted, and the person is told`, async () => {
    const one = await held(kind, `${kind}-${id}`)
    const run = await one.work()
    const spec = await s.claim()
    const sent = await one.change(spec)
    for (const change of changes) await writeAll({ collection: 'issues', id: `PAY-${kind}-${id}`, ...change })
    await one.remove()
    if (id === 'both') await writeAll({ op: 'delete', collection: 'issues', id: `OPEN-${kind}-${id}` })
    const [documentsBefore, failed] = [await everyDocument(), failures()]
    await s.report(spec, { type: 'done', text: 'Done.', files: sent })
    const told = await commentsOf(run.id)
    assert.deepEqual(told.map(entry => [entry['text'], entry['issue']]), [[DROPPED[kind], `OPEN-${kind}-${id}`]])
    assert.deepEqual(((told[0]?.['attach'] ?? []) as { name: string }[]).map(({ name }) => name), kind === 'text' ? ['report.md'] : [])
    await sameInTalk(`${kind}-${id}`, run.id)
    assert.deepEqual([await everyDocument(), failures()], [documentsBefore, failed])
    assert.deepEqual((await s.documents.agentOutcome(s.browser.accountId, run.id))?.results.map(({ document, applied }) => [document, applied]), [[null, false]])
  })

  test(`${named} put back from the recently deleted ones is as it was, with the same history`, async () => {
    const one = await held(kind, `${kind}-back`)
    const before = await historyOf(one.doc)
    const run = await one.work()
    const spec = await s.claim()
    const sent = await one.change(spec)
    await one.remove()
    await s.report(spec, { type: 'done', text: 'Done.', files: sent })
    await writeAll({ op: 'put', collection: 'documents', id: one.doc, data: one.data })
    assert.deepEqual((await s.records.get(s.browser.accountId, 'documents', one.doc))?.data, one.data)
    assert.deepEqual(await historyOf(one.doc), before)
    assert.equal((await commentsOf(run.id)).length, 1)
  })

  test(`${named} deleted while Legan changes it doesn’t come back as a new one when the computer is lost`, async () => {
    const one = await held(kind, `${kind}-lost`)
    const run = await one.work()
    const spec = await s.claim()
    const sent = await one.change(spec, { draft: true })
    await one.remove()
    const before = await everyDocument()
    await loses()
    assert.equal((await s.runs.get(s.browser.accountId, run.id as RunId))?.state, 'lost')
    assert.deepEqual(await everyDocument(), before)
    const told = await commentsOf(run.id)
    assert.deepEqual(told.map(entry => entry['text']), [CUT_OFF[kind]])
    assert.deepEqual(attached(told[0]), sent.map(fileId => [fileId, 'report.md']))
    await sameInTalk(`${kind}-lost`, run.id)
  })

  test(`${named} deleted while Legan changes it is told in one comment, also when the computer is lost and comes back`, async () => {
    const one = await held(kind, `${kind}-again`)
    const run = await one.work()
    const spec = await s.claim()
    const draft = await one.change(spec, { draft: true })
    await one.remove()
    await loses()
    const id = await commentOf(run.id)
    const replies = [{ id: 'r-1', who: 'me', text: 'What was in it?', time: 'now' }]
    await writeAll({ op: 'patch', collection: 'activity', id, data: { replies } })
    const whole = kind === 'text' ? [await upload(spec, 'report.md', 'Nine, ten and eleven.\n', false)] : []
    const failed = failures()
    await s.report(spec, { type: 'done', text: 'Done.', files: whole })
    assert.equal((await s.runs.get(s.browser.accountId, run.id as RunId))?.state, 'done')
    const told = await commentsOf(run.id)
    assert.deepEqual(told.map(entry => [entry['text'], entry['replies']]), [[kind === 'text' ? BOTH : DROPPED.slides, replies]])
    assert.deepEqual(attached(told[0]), [...whole.map(fileId => [fileId, 'report.md']), ...draft.map(fileId => [fileId, 'draft of report.md'])])
    await sameInTalk(`${kind}-again`, run.id)
    assert.equal(failures(), failed)
    assert.deepEqual((await s.documents.agentOutcome(s.browser.accountId, run.id))?.results.map(({ document, applied }) => [document, applied]), [[null, false]])
  })

  test(`${named} deleted while Legan changes it is told in one comment when the lost work is stopped`, async () => {
    const one = await held(kind, `${kind}-stopped`)
    const run = await one.work()
    const spec = await s.claim()
    const draft = await one.change(spec, { draft: true })
    await one.remove()
    await loses()
    await s.post(`/api/runs/${run.id}/stop`, {})
    await ended(spec)
    assert.equal((await s.runs.get(s.browser.accountId, run.id as RunId))?.state, 'stopped')
    const told = await commentsOf(run.id)
    assert.deepEqual(told.map(entry => entry['text']), [CUT_OFF[kind]])
    assert.deepEqual(attached(told[0]), draft.map(fileId => [fileId, 'report.md']))
  })

  for (const later of ['stay', 'are gone'] as const) test(`${named} deleted while Legan changes it without a work item is told in one line of the conversation, also when the computer is lost and comes back and the earlier files ${later}`, async () => {
    const id = `${kind}-talk-${later === 'stay' ? 'stay' : 'gone'}`
    const one = await held(kind, id)
    const run = await one.talk()
    const spec = await s.claim()
    const draft = await one.change(spec, { draft: true })
    await one.remove()
    const [before, failed] = [await everyDocument(), failures()]
    await loses()
    assert.equal((await s.runs.get(s.browser.accountId, run.id as RunId))?.state, 'lost')
    const [lost, ...beside] = await linesOf(id, run.id)
    assert.deepEqual([lost?.body, attached(lost), beside], [CUT_OFF[kind], draft.map(fileId => [fileId, 'report.md']), []])
    await settlesAgain(run, 'lost')
    assert.deepEqual(await linesOf(id, run.id), [lost])

    if (later === 'are gone') for (const fileId of draft) await s.files.remove(s.browser.accountId, fileId as FileId)
    s.platform.clock.advance(1000)
    const whole = kind === 'text' ? [await upload(spec, 'report.md', 'Nine, ten and eleven.\n', false)] : []
    await s.report(spec, { type: 'done', text: 'Done.', files: whole })
    assert.equal((await s.runs.get(s.browser.accountId, run.id as RunId))?.state, 'done')
    const [told, ...more] = await linesOf(id, run.id)
    const kept = later === 'stay' ? draft : []
    assert.deepEqual([told?.body, attached(told), more], [kind === 'text' && later === 'stay' ? BOTH : DROPPED[kind], [...whole.map(fileId => [fileId, 'report.md']), ...kept.map(fileId => [fileId, 'draft of report.md'])], []])
    assert.ok(told && lost && told.at > lost.at)
    await settlesAgain(run, 'done', 2)
    assert.deepEqual(await linesOf(id, run.id), [told])
    assert.deepEqual([await everyDocument(), failures(), await commentsOf(run.id)], [before, failed, []])
  })
}

test('a file that only the later result brings is told again when the person deleted the first comment', async () => {
  const one = await held('text', 'removed')
  const run = await one.work()
  const spec = await s.claim()
  await one.change(spec, { draft: true })
  await one.remove()
  await loses()
  await writeAll({ op: 'delete', collection: 'activity', id: await commentOf(run.id) })
  const whole = await upload(spec, 'report.md', 'Nine, ten and eleven.\n', false)
  await s.report(spec, { type: 'done', text: 'Done.', files: [whole] })
  const told = await commentsOf(run.id)
  assert.deepEqual(told.map(entry => entry['text']), [DROPPED.text])
  assert.deepEqual(attached(told[0]), [[whole, 'report.md']])
})

test('a reply the person writes while the later result changes the comment stays', async () => {
  const one = await held('text', 'meanwhile')
  const run = await one.work()
  const spec = await s.claim()
  await one.change(spec, { draft: true })
  await one.remove()
  await loses()
  const id = await commentOf(run.id)
  const whole = await upload(spec, 'report.md', 'Nine, ten and eleven.\n', false)
  await s.report(spec, { type: 'done', text: 'Done.', files: [whole] }, { delivered: false })
  const replies = [{ id: 'r-1', who: 'me', text: 'What was in it?', time: 'now' }]
  let over = false
  const delivery = await s.platform.db.tx(async tx => {
    await s.records.mutate(s.browser.accountId, 'browser', [{ mutationId: 'reply-meanwhile', op: 'patch', collection: 'activity', id, data: { replies } }], { tx })
    const delivering = s.platform.outbox.drain().finally(() => { over = true })
    while (!(await tx.query('select 1 from pg_locks where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))')).rowCount) assert.equal(over, false, 'the later result did not wait')
    return { delivering }
  })
  await delivery.delivering
  assert.deepEqual((await commentsOf(run.id)).map(entry => [entry['text'], entry['replies']]), [[BOTH, replies]])
})

for (const [how, end] of [
  ['done', (spec: RunSpec) => s.finish(spec)],
  ['stopped', ended],
  ['failed', (spec: RunSpec) => s.report(spec, { type: 'failed', error: 'It broke.' })],
  ['lost and then stopped', async (spec: RunSpec) => {
    await loses()
    await s.post(`/api/runs/${spec.id}/stop`, {})
    await s.platform.outbox.drain()
  }],
] as const) test(`new slides never start from slides that were deleted while Legan changed them, when that work is ${how}`, async () => {
  const one = await held('slides', `next-${how}`)
  await one.work()
  const spec = await s.claim()
  await one.change(spec)
  await one.remove()
  await end(spec)
  const next = await s.start('Make the slides again', { sessionId: `ses-next-${how}`, issueId: `OPEN-next-${how}` })
  const again = await s.claim()
  assert.equal(again.id, next.id)
  await s.call(toolsOf(again), 'airdesign_execute', { deck: await deckIdOf(toolsOf(again)), script: 'insert({ kind: "slide" })' })
  assert.doesNotMatch(JSON.stringify(await s.painted(`/api/decks/runs/${next.id}`)), /Ten|Nine/)
  await ended(again)
})

test('a change ends when the deck is deleted while the work waits', async () => {
  const one = await held('slides', 'waiting')
  const before = await titlesOf(one.doc)
  const run = await one.work()
  await one.remove()
  await endedBeforeTake(run, 'Its document was deleted before the work started. Restore it, then send the work again.')
  assert.equal(await s.records.get(s.browser.accountId, 'documents', one.doc), null)
  await writeAll({ op: 'put', collection: 'documents', id: one.doc, data: one.data })
  assert.deepEqual(await s.poll(), [])
  assert.deepEqual(await titlesOf(one.doc), before)
  assert.equal(await s.documentOf(run.id), undefined)
})

test('slides requested after the old deck was deleted are kept as new ones when it comes back', async () => {
  const one = await held('slides', 'fresh')
  const before = await titlesOf(one.doc)
  await one.remove()
  const run = await one.work()
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Fresh')
  assert.equal(await s.records.get(s.browser.accountId, 'documents', one.doc), null)
  await writeAll({ op: 'put', collection: 'documents', id: one.doc, data: one.data })
  await s.finish(spec)
  assert.deepEqual(await titlesOf(`deck-${run.id}`), ['Fresh'])
  assert.deepEqual(await titlesOf(one.doc), before)
})

test('when only the slides of a report and slides are deleted after a loss, the person is told about the slides', async () => {
  await writeAll({ op: 'put', collection: 'issues', id: 'OPEN-half', data: { title: 'Lunch' } })
  const run = await s.start('Write the report and make slides', { sessionId: 'ses-half', issueId: 'OPEN-half' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Before the loss')
  await upload(spec, 'report.md', '# Report\n\nDraft.\n')
  await note(spec)
  await loses()
  await writeAll({ op: 'delete', collection: 'documents', id: `deck-${run.id}` })
  await s.report(spec, { type: 'done', text: 'Done.', files: [await upload(spec, 'report.md', '# Report\n\nCorrected.\n', false)] })
  assert.equal(await s.records.get(s.browser.accountId, 'documents', `deck-${run.id}`), null)
  assert.deepEqual((await commentsOf(run.id)).filter(entry => String(entry['text']).startsWith('Legan finished')).map(entry => entry['text']), [DROPPED.slides])
})

const GIVE_UP_MS = 5 * 60_000
const savingOf = async (run: { id: string; sessionId: string }) => {
  const view = await s.runs.get(s.browser.accountId, run.id as RunId)
  const session = (await s.records.get(s.browser.accountId, 'agentSessions', run.sessionId))?.data as { runs: Record<string, unknown>[] } | undefined
  const shown = session?.runs.find(({ id }) => id === run.id)
  assert.deepEqual([shown?.['saving'] ?? false, shown?.['notKept'] ?? false], [view?.saving, view?.notKept])
  return view?.saving ? 'saving' : view?.notKept ? 'not kept' : 'nothing'
}
const later = async (ms: number) => {
  s.platform.clock.advance(ms)
  await s.platform.outbox.drain()
  for (let n = 0; n < 5; n++) await s.runs.sweep()
}
const whileUnsaved = async <T>(isRefused: (id: string) => boolean, work: () => Promise<T>): Promise<T> => {
  const { mutate } = s.records
  s.records.mutate = (async (...given: Parameters<typeof mutate>) => {
    if (given[2].some(one => one.collection === 'documents' && isRefused(one.id))) throw new Error('The document can’t be saved.')
    return mutate(...given)
  }) as typeof mutate
  try {
    return await work()
  } finally {
    s.records.mutate = mutate
  }
}

for (const kind of ['new slides', 'changed slides', 'a report'] as const) test(`${kind} are being saved from the end of the run, are not kept after five minutes, and say neither once they are saved`, async () => {
  const sessionId = `ses-saving-${kind.replace(' ', '-')}`
  const documentId = kind === 'changed slides' ? await twoSlides(sessionId) : null
  const run = await s.start(kind === 'a report' ? 'Write the report' : 'Make slides', { sessionId, ...(documentId && { documentId }) })
  const spec = await s.claim()
  const sent = kind === 'a report' ? [await upload(spec, 'report.md', 'Nine and ten.\n', false)] : []
  if (kind !== 'a report') await s.title(toolsOf(spec), 'Ten')
  await whileUnsaved(() => true, async () => {
    await s.report(spec, { type: 'done', text: 'Done.', files: sent })
    assert.equal(await savingOf(run), 'saving')
    await later(GIVE_UP_MS - 1000)
    assert.equal(await savingOf(run), 'saving')
    await later(1000)
    assert.equal(await savingOf(run), 'not kept')
  })
  await later(10 * 60_000)
  assert.equal(await savingOf(run), 'nothing')
  assert.ok(await s.records.get(s.browser.accountId, 'documents', documentId ?? `${kind === 'a report' ? 'doc' : 'deck'}-${run.id}`))
})

test('slides beside a report are being saved until both are kept', async () => {
  const run = await s.start('Write the report and make slides', { sessionId: 'ses-saving-both' })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Ten')
  const fileId = await upload(spec, 'report.md', 'Nine and ten.\n', false)
  await whileUnsaved(id => id === `deck-${run.id}`, async () => {
    await s.report(spec, { type: 'done', text: 'Done.', files: [fileId] })
    assert.deepEqual(await documentsIn(run.sessionId), [`doc-${run.id}`])
    assert.equal(await savingOf(run), 'saving')
  })
  await later(60_000)
  assert.deepEqual(await documentsIn(run.sessionId), [`doc-${run.id}`, `deck-${run.id}`])
  assert.equal(await savingOf(run), 'nothing')
})

for (const [what, work] of [
  ['opened the deck tools and changed nothing', async (spec: RunSpec) => void (await s.call(toolsOf(spec), 'airdesign_get_app_state'))],
  ['never opened the deck tools', async () => {}],
] as const) test(`a run that ${what} never says that it saves slides`, async () => {
  const run = await s.start('Make slides', { sessionId: `ses-no-slides-${what.length}` })
  const spec = await s.claim()
  await work(spec)
  await s.report(spec, { type: 'done', text: 'Done.', files: [] }, { delivered: false })
  assert.equal(await savingOf(run), 'nothing')
  await later(GIVE_UP_MS)
  assert.equal(await savingOf(run), 'nothing')
})

test('slides of a run that was stopped, failed or lost are never said to be saving, and those of a lost run that finishes after all are', async () => {
  for (const [how, event] of [['stopped', { type: 'stopped' }], ['failed', { type: 'failed', error: 'The agent crashed.' }], ['lost', null]] as const) {
    const run = await s.start('Make slides', { sessionId: `ses-saving-${how}` })
    const spec = await s.claim()
    await s.title(toolsOf(spec), 'Ten')
    await note(spec)
    await whileUnsaved(() => true, async () => {
      if (event) await s.report(spec, event)
      else await loses()
      assert.equal((await s.runs.get(s.browser.accountId, run.id as RunId))?.state, how)
      assert.equal(await savingOf(run), 'nothing')
      if (event) return
      await s.report(spec, { type: 'done', text: 'Done.', files: [] })
      assert.equal(await savingOf(run), 'saving')
    })
    await later(10 * 60_000)
    assert.equal(await savingOf(run), 'nothing')
  }
})

test('changed slides whose deck was deleted meanwhile say neither line once the person is told, also when they were already not kept', async () => {
  for (const isLate of [false, true]) {
    const one = await held('slides', `saving-gone-${isLate}`)
    const run = await one.work()
    const spec = await s.claim()
    await one.change(spec)
    await one.remove()
    await s.report(spec, { type: 'done', text: 'Done.', files: [] }, { delivered: false })
    assert.equal(await savingOf(run), 'saving')
    if (isLate) {
      s.platform.clock.advance(GIVE_UP_MS)
      for (let n = 0; n < 5; n++) await s.runs.sweep()
      assert.equal(await savingOf(run), 'not kept')
    }
    await s.platform.outbox.drain()
    assert.equal(await savingOf(run), 'nothing')
    assert.deepEqual((await commentsOf(run.id)).map(entry => entry['text']), [DROPPED.slides])
    await later(GIVE_UP_MS)
    assert.equal(await savingOf(run), 'nothing')
  }
})

const noDocument = async (run: { id: string; sessionId: string }) => {
  const session = (await s.records.get(s.browser.accountId, 'agentSessions', run.sessionId))?.data as { runs: Record<string, unknown>[] } | undefined
  return [session?.runs.find(({ id }) => id === run.id)?.['noDocument'] ?? false, (await s.documents.agentOutcome(s.browser.accountId, run.id))?.noDocument ?? false]
}

test('a tool whose slides are being saved, or were not kept, never says that no document came; one that changed no slides says only that', async () => {
  const run = await s.start('Make slides', { sessionId: 'ses-tool-saving', tool: { id: 'board-deck' } })
  const spec = await s.claim()
  await s.title(toolsOf(spec), 'Ten')
  await whileUnsaved(() => true, async () => {
    await s.report(spec, { type: 'done', text: 'Done.', files: [] })
    assert.deepEqual([await savingOf(run), await noDocument(run)], ['saving', [false, false]])
    await later(GIVE_UP_MS)
    assert.deepEqual([await savingOf(run), await noDocument(run)], ['not kept', [false, false]])
  })
  await later(10 * 60_000)
  assert.ok(await s.documentOf(run.id))
  assert.deepEqual([await savingOf(run), await noDocument(run)], ['nothing', [false, false]])

  const looked = await s.start('Make slides', { sessionId: 'ses-tool-looked', tool: { id: 'board-deck' } })
  const other = await s.claim()
  await s.call(toolsOf(other), 'airdesign_get_app_state')
  await s.report(other, { type: 'done', text: 'Done.', files: [] }, { delivered: false })
  assert.equal(await savingOf(looked), 'nothing')
  await s.platform.outbox.drain()
  assert.deepEqual([await savingOf(looked), await noDocument(looked)], ['nothing', [true, true]])
})
