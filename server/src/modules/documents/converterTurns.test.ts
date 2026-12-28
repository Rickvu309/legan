import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { HttpError } from '../../platform/index.ts'
import { outboxMessages } from '../../platform/testing/index.ts'
import { testSignIn } from '../identity/index.ts'
import { FILE_FOR } from './agent.ts'
import { inTurn } from './convert.ts'
import { CONVERT_LIMITS, CONVERT_TURNS } from './limits.ts'
import { beforeTexts, BODY, everyPart, fileOf, headOf, outsideSetup, p, pdfText, setup, SLIDES, started, startWork, TAB_A } from './testing/documents.ts'

const converters = () => started.filter(each => each.spawnargs?.some(arg => /\/convert-process\.(?:ts|built\.js)$/.test(arg)))
const converting = () => converters().filter(each => each.exitCode === null && each.signalCode === null)

async function whileLimited<T>(limits: Partial<typeof CONVERT_LIMITS>, work: () => Promise<T>): Promise<T> {
  const before = { ...CONVERT_LIMITS }
  await Promise.all(converting().map(each => new Promise(done => {
    each.once('exit', done)
    each.kill('SIGKILL')
  })))
  Object.assign(CONVERT_LIMITS, limits)
  try {
    return await work()
  } finally {
    Object.assign(CONVERT_LIMITS, before)
  }
}

const whileTaken = async <T>(work: () => Promise<T>): Promise<T> => {
  const gate = Promise.withResolvers<void>()
  const held = Array.from({ length: CONVERT_LIMITS.concurrent }, () => inTurn(() => gate.promise, { line: 'downloads', account: 'held' }))
  try {
    return await work()
  } finally {
    gate.resolve()
    await Promise.all(held)
  }
}

const TOO_LARGE = { replyBytes: 10 }
const TOO_SLOW = { ms: 1 }
const NOT_STARTING = { dataMb: 1 }
const isLinux = process.platform === 'linux'

async function oneDocument() {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.newDocument(browser, 'doc-1', { title: 'Báo cáo', body: BODY })
  const download = async ({ as = '', ...init }: RequestInit & { as?: '' | '?format=pdf' } = {}): Promise<Response> => s.app.request(`/api/documents/doc-1/export${as}`, { headers: browser.headers, ...init })
  return { ...s, browser, download }
}

for (const as of ['', '?format=pdf'] as const) {
  const kind = as ? 'PDF' : 'Word'

  test(`a ${kind} download that cannot be made says why, and the same document comes out once it can`, async () => {
    const s = await oneDocument()
    for (const [limits, status, code] of [[TOO_LARGE, 422, 'document_too_large'], [TOO_SLOW, 422, 'document_too_slow'], ...(isLinux ? [[NOT_STARTING, 503, 'file_not_made'] as const] : [])] as const) {
      const res = await whileLimited(limits, () => s.download({ as }))
      assert.equal(res.status, status)
      assert.equal(((await res.json()) as { error: { code: string } }).error.code, code)
    }
    assert.equal((await s.download({ as })).status, 200)
  })

  test(`a ${kind} download waits for a turn, with what the document holds when its turn comes`, async () => {
    const s = await oneDocument()
    let waiting: Promise<Response> | undefined
    await whileTaken(async () => {
      waiting = s.download({ as })
      await sleep(100)
      await s.save(s.browser, 'doc-1', { requestId: 'later', baseRev: 1, body: TAB_A })
    })
    const res = await waiting
    assert.equal(res?.status, 200)
    assert.match(await (as ? pdfText : everyPart)(new Uint8Array(await res.arrayBuffer())), /Tab A viết thêm/)
  })

  test(`a document deleted while its ${kind} download waits does not come out, and a download nobody waits for is dropped`, async () => {
    const s = await oneDocument()
    const page = new AbortController()
    let waiting: Promise<Response> | undefined
    await whileTaken(async () => {
      const left = s.download({ as, signal: page.signal })
      await sleep(100)
      page.abort()
      assert.notEqual((await left).status, 200)
      waiting = s.download({ as })
      await sleep(100)
      await s.sync(s.browser, [{ mutationId: 'gone', collection: 'documents', id: 'doc-1', op: 'delete' }])
    })
    assert.equal((await waiting)?.status, 404)
  })
}

const isBusy = (error: unknown) => error instanceof HttpError && error.code === 'files_busy' && error.status === 503

async function withMessageMs<T>(messageMs: number, work: () => Promise<T>): Promise<T> {
  const { messageMs: before, atStartMs } = CONVERT_TURNS
  Object.assign(CONVERT_TURNS, { messageMs, atStartMs: messageMs })
  try {
    return await work()
  } finally {
    Object.assign(CONVERT_TURNS, { messageMs: before, atStartMs })
  }
}

test('the files of one message wait for one time together, and a file after it is made when a converter is free', async () => {
  const s = await oneDocument()
  const file = (until: number) => s.documents.exportFor(s.browser.accountId, 'doc-1', null, until)
  await withMessageMs(400, async () => {
    const from = performance.now()
    const until = s.documents.messageDeadline()
    await whileTaken(async () => {
      await assert.rejects(file(until), isBusy)
      await assert.rejects(file(until), isBusy)
      const took = performance.now() - from
      assert.ok(took >= 390 && took < 750, `${Math.round(took)} ms`)
    })
    assert.equal((await file(until))?.fileName, 'Báo cáo.docx')
  })
})

async function finishedRun() {
  const s = await oneDocument()
  const runner = s.runner(await s.pair(s.browser.accountId))
  await runner.claim().catch(() => null)
  await s.sync(s.browser, [{ mutationId: 'issue-1', collection: 'issues', id: 'MKT-1', op: 'put', data: { title: 'Thuê nhà', status: 'todo', team: 'mkt' } }])
  await s.ask(s.browser, 'doc-1', { issueId: 'MKT-1' })
  const spec = await runner.claim()
  const uploaded = await runner.upload(spec, { 'report.md': '# Báo cáo\n\nBản mới.\n' })
  const settle = async (times: number, afterMs: number) => {
    for (let time = 0; time < times; time++) {
      await s.platform.outbox.drain()
      s.platform.clock.advance(afterMs)
    }
  }
  const said = async () => (await s.activity(s.browser.accountId)).filter(entry => entry['text'] !== 'Xong.').map(entry => [entry['text'], (entry['attach'] as unknown[]).length])
  return { ...s, runId: spec.id, end: () => runner.end(spec, { type: 'done', text: 'Xong.', files: uploaded }, false), settle, said, body: async () => JSON.stringify((await s.doc(s.browser.accountId, 'doc-1')).data['body']) }
}

async function whileDownloading<T>(work: () => Promise<T>): Promise<T> {
  const over = new AbortController()
  const readers = ['a', 'b', 'c'].flatMap(account => Array.from({ length: 5 }, async () => {
    while (!over.signal.aborted) await inTurn(() => sleep(120), { line: 'downloads', account })
  }))
  try {
    return await work()
  } finally {
    over.abort()
    await Promise.all(readers)
  }
}

test('a download follows two builds and lets up to four jobs go first while finished reports wait', async () => {
  async function orderOf(builds: number, reports: number) {
    const order: string[] = []
    const queue = (line: 'starts' | 'results' | 'downloads', account: string) => inTurn(async () => void order.push(line), { line, account })
    const jobs = await whileTaken(async () => [
      ...Array.from({ length: builds }, (_, n) => queue('starts', String(n))),
      queue('downloads', 'reader'),
      ...Array.from({ length: reports }, (_, n) => queue('results', String(n))),
    ])
    await Promise.all(jobs)
    return order
  }
  assert.deepEqual(await orderOf(3, 0), ['starts', 'starts', 'downloads', 'starts'])
  assert.deepEqual(await orderOf(2, 1), ['results', 'starts', 'downloads', 'starts'])
  assert.deepEqual(await orderOf(0, 5), ['results', 'results', 'results', 'results', 'downloads', 'results'])
  assert.deepEqual(await orderOf(1, 4), ['results', 'results', 'starts', 'results', 'downloads', 'results'])
})

test('while downloads of three accounts never stop, a result, a file for a channel and a start each get their turn in a short time', async () => {
  const s = await finishedRun()
  await withMessageMs(500, () => whileDownloading(async () => {
    await s.end()
    await s.settle(1, 5_000)
    assert.match(await s.body(), /Bản mới/)
    for (let time = 0; time < 3; time++) assert.equal((await s.documents.exportFor(s.browser.accountId, 'doc-1'))?.fileName, 'Báo cáo.docx')
    assert.equal((await s.call(s.browser, 'POST', '/api/documents/doc-1/ask', { requestId: 'ask-more', sessionId: 'ses-more', message: 'Viết thêm.', agent: 'claude' })).status, 200)
  }))
})

test('one account fills its places in the line of downloads, another still gets in line, and a cancelled download leaves its place', async () => {
  const s = await oneDocument()
  const other = await testSignIn(s.app, s.platform, 'binh@khachhang.vn')
  await s.newDocument(other, 'doc-9', { title: 'Khác', body: BODY })
  const waiting: Promise<Response>[] = []
  await whileTaken(async () => {
    const page = new AbortController()
    const left = s.download({ signal: page.signal })
    waiting.push(...Array.from({ length: 4 }, () => s.download()))
    await sleep(300)
    const sixth = await s.download()
    assert.deepEqual([sixth.status, ((await sixth.json()) as { error: { code: string } }).error.code], [503, 'files_busy'])
    waiting.push((async () => s.app.request('/api/documents/doc-9/export', { headers: other.headers }))())
    page.abort()
    await left
    waiting.push(s.download())
    await sleep(300)
    assert.equal((await s.download()).status, 503)
  })
  assert.deepEqual((await Promise.all(waiting)).map(({ status }) => status), Array.from({ length: 6 }, () => 200))
})

test('the texts Legan reads and writes for Factory and a chat count as places of their account', async () => {
  const s = await oneDocument()
  const body = [{ type: 'p' as const, id: 'b1', text: 'One' }]
  const other = await testSignIn(s.app, s.platform, 'binh@khachhang.vn')
  const waiting: Promise<unknown>[] = []
  await whileTaken(async () => {
    waiting.push(...Array.from({ length: 3 }, () => s.documents.markdown(s.browser.accountId, [body])), ...Array.from({ length: 2 }, () => s.documents.blocks(s.browser.accountId, 'One', [])))
    await assert.rejects(s.documents.markdown(s.browser.accountId, [body]), { status: 503, code: 'document_not_ready' })
    assert.deepEqual(await s.documents.blocks(s.browser.accountId, 'One', []), { ok: false, problems: ['Legan could not read the text just now. Try again.'] })
    waiting.push(s.documents.markdown(other.accountId, [body]))
  })
  assert.equal((await Promise.all(waiting)).length, 6)
})

test('an old version of a long conversation is restored with one place in line, and a restore without a place asks to try again', async () => {
  const s = await outsideSetup()
  await s.newDocument(s.browser, 'doc-1', { title: 'Mine', body: BODY })
  const given = fileOf(await s.work({ documentId: 'doc-1' }, {}))
  for (let n = 0; n < 8; n++) {
    s.platform.clock.advance(60_000)
    await s.work({ sessionId: 'ses-1', documentId: 'doc-1', inputs: [{ fileId: given, path: 'reference/report.md' }] }, { 'report.md': `# Memo\n\nText ${n}.\n` })
  }
  await s.platform.db.query('update documents_versions set outside = null where run_id is not null')
  const last = (await s.versions(s.browser, 'doc-1')).find(version => version.run)
  assert.ok(last)
  const restore = async (requestId: string) => s.call(s.browser, 'POST', `/api/documents/doc-1/versions/${last.n}/restore`, { requestId })
  const waiting: Promise<unknown>[] = []
  await whileTaken(async () => {
    waiting.push(restore('restore-1').then(({ status }) => status))
    await sleep(300)
    waiting.push(...Array.from({ length: 4 }, () => inTurn(async () => 200, { line: 'downloads', account: s.accountId })))
    const refused = await restore('restore-2')
    assert.deepEqual([refused.status, ((await refused.json()) as { error: { code: string } }).error.code], [503, 'document_not_ready'])
  })
  assert.deepEqual(await Promise.all(waiting), [200, 200, 200, 200, 200])
})

test('a result that finds no free converter is read a little later, and becomes the document', async () => {
  const s = await finishedRun()
  const before = await s.body()
  await withMessageMs(50, () => whileTaken(async () => {
    await s.end()
    await s.settle(5, 5_000)
    assert.equal(await s.body(), before)
  }))
  await s.settle(1, 5_000)
  assert.match(await s.body(), /Bản mới/)
})

test('a result that stays unread leaves the document as it is and ends after a few tries', { skip: !isLinux }, async () => {
  const s = await finishedRun()
  const before = await s.body()
  await whileLimited(NOT_STARTING, async () => {
    await s.end()
    await s.settle(3, 60_000)
    assert.deepEqual(await s.said(), [])
    await s.settle(1, 60_000)
  })
  assert.equal(await s.body(), before)
  const said = await s.said()
  assert.deepEqual(said, [['Legan’s changes to “Báo cáo” were not applied, because Legan could not read report.md just now. The file is attached.', 1]])
  await s.settle(2, 60_000)
  assert.deepEqual([await s.body(), await s.said()], [before, said])
})

test('every file that becomes a document counts as one to convert, and so does a message that does not say', async () => {
  const s = await finishedRun()
  const { needsConverter } = s.documents
  assert.deepEqual([needsConverter({}), needsConverter({ converts: true }), needsConverter({ converts: false })], [['converter'], ['converter'], []])
  await s.end()
  const told = (await outboxMessages(s.platform)).find(({ topic }) => topic === 'runs.settled.documents')?.payload as { converts?: boolean }
  assert.equal(told.converts, true)
  assert.deepEqual(Object.values(FILE_FOR).toSorted(), ['deck.json', 'report.md'])
})

test('a work item hands over text while it or its conversation holds a document, not for slides or without one', async () => {
  const s = await oneDocument()
  const { accountId } = s.browser
  const issue = (id: string, document?: string) => s.sync(s.browser, [{ mutationId: `issue-${id}`, collection: 'issues', id, op: 'put', data: { title: id, status: 'todo', team: 'mkt', ...(document && { document }) } }])
  await issue('MKT-1')
  await issue('MKT-2', 'doc-1')
  await s.newDocument(s.browser, 'deck-1', { kind: 'deck', title: 'Slide', slides: SLIDES })
  await issue('MKT-3', 'deck-1')
  assert.equal(await s.documents.handsText(accountId, 'MKT-1', 'ses-none'), false)
  assert.equal(await s.documents.handsText(accountId, 'MKT-2', 'ses-none'), true)
  assert.equal(await s.documents.handsText(accountId, 'MKT-3', 'ses-none'), false)
})

test('a result that never finds a free converter is given up after 40 tries, and the document stays as it is', async () => {
  const s = await finishedRun()
  const before = await s.body()
  await withMessageMs(20, () => whileTaken(async () => {
    await s.end()
    await s.settle(39, 5_000)
    assert.deepEqual(await s.said(), [])
    await s.settle(1, 5_000)
  }))
  assert.equal(await s.body(), before)
  assert.deepEqual(await s.said(), [['Legan’s changes to “Báo cáo” were not applied, because Legan could not read report.md just now. The file is attached.', 1]])
})

test('how often a result was tried is told only to the account of its run, until the result is taken', async () => {
  const s = await finishedRun()
  const other = await testSignIn(s.app, s.platform, 'binh@khachhang.vn')
  await withMessageMs(20, () => whileTaken(async () => {
    await s.end()
    await s.settle(1, 5_000)
  }))
  assert.deepEqual(await s.documents.resultTries(s.browser.accountId, s.runId), { failures: 0, waits: 1 })
  assert.equal(await s.documents.resultTries(other.accountId, s.runId), null)
  await s.settle(1, 5_000)
  assert.equal(await s.documents.resultTries(s.browser.accountId, s.runId), null)
})

test('a result that waited for its turn before still gets all its tries when the converter ends', { skip: !isLinux }, async () => {
  const s = await finishedRun()
  await withMessageMs(50, () => whileTaken(async () => {
    await s.end()
    await s.settle(6, 5_000)
  }))
  await whileLimited(NOT_STARTING, async () => {
    await s.settle(3, 60_000)
    assert.deepEqual(await s.said(), [])
  })
  await s.settle(1, 60_000)
  assert.match(await s.body(), /Bản mới/)
})

test('work on a document that cannot be handed over does not start, and says why', async () => {
  const s = await oneDocument()
  await s.pair(s.browser.accountId)
  const ask = () => s.call(s.browser, 'POST', '/api/documents/doc-1/ask', { requestId: `ask-${Math.random().toString(36).slice(2, 8)}`, sessionId: 'ses-1', message: 'Viết thêm.', agent: 'claude' })
  for (const [limits, status, code] of [[TOO_LARGE, 422, 'document_over_limit'], ...(isLinux ? [[NOT_STARTING, 503, 'document_not_ready'] as const] : [])] as const) {
    const res = await whileLimited(limits, ask)
    assert.equal(res.status, status)
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, code)
  }
  assert.equal((await ask()).status, 200)
})

test('old work stays unjudged and keeps its mark while the texts cannot be compared, and is judged once they can', async () => {
  const s = await beforeTexts()
  await s.own('doc-1')
  await s.wrote({ documentId: 'doc-1' })
  await s.before()
  const { docs } = await s.state()
  await whileLimited(TOO_LARGE, s.judgeAgain)
  assert.deepEqual(await s.state(), { docs, versions: [null] })
  await s.judgeAgain()
  assert.deepEqual((await s.state()).versions, [false])
})

test('a companion document that cannot be handed over is left out and counted, and the work starts', async () => {
  const s = await oneDocument()
  const runner = s.runner(await s.pair(s.browser.accountId))
  for (const [id, text] of [['doc-2', 'Ngắn.'], ['doc-3', 'dài '.repeat(1_000)]] as const) await s.newDocument(s.browser, id, { title: id, body: [p('x', text)] })
  await s.sync(s.browser, [{ mutationId: 'ses-1', collection: 'agentSessions', id: 'ses-1', op: 'put', data: { title: 'Tham khảo', document: 'doc-2' } }])
  await s.runs.linkDocument(s.browser.accountId, 'ses-1', 'doc-3')
  await whileLimited({ replyBytes: 2_000 }, () => startWork(s, s.browser, { sessionId: 'ses-1', documentId: 'doc-1', message: 'Tóm tắt' }))
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(input => input.path), ['report.md', 'reference/doc-2.md'])
  assert.match(headOf(spec), /1 older document of this work item was left out/)
})

test('two companion documents that cannot be handed over end the search for more, all are counted, and the work starts', async () => {
  const s = await oneDocument()
  const runner = s.runner(await s.pair(s.browser.accountId))
  const ids = ['doc-2', 'doc-3', 'doc-4', 'doc-5']
  for (const id of ids) await s.newDocument(s.browser, id, { title: id, body: [p('x', 'dài '.repeat(1_000))] })
  await s.sync(s.browser, [{ mutationId: 'ses-1', collection: 'agentSessions', id: 'ses-1', op: 'put', data: { title: 'Tham khảo', document: 'doc-2' } }])
  for (const id of ids.slice(1)) await s.runs.linkDocument(s.browser.accountId, 'ses-1', id)
  const before = converters().length
  await whileLimited({ replyBytes: 2_000 }, () => startWork(s, s.browser, { sessionId: 'ses-1', documentId: 'doc-1', message: 'Tóm tắt' }))
  assert.equal(converters().length - before, 3, 'the report of the work, two tries and no more')
  const spec = await runner.claim()
  assert.deepEqual(spec.inputs.map(input => input.path), ['report.md'])
  assert.match(headOf(spec), /4 older documents of this work item were left out/)
})
