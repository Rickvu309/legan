import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { setImmediate } from 'node:timers/promises'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { transformWithOxc } from 'vite'
import type { Doc, PaintedDeck, SlideEdit, SlideEditResult } from '../../../../../shared/index.ts'

type Notice = { message: string; tone?: string; action?: string }
const notices: Notice[] = []
const question = { asked: [] as unknown[], accept: false }
Object.assign(globalThis, { noticesOfDownload: notices, downloadQuestion: question })

const STUBS: [string, string][] = [
  ['/design-system/index.ts', 'export const Button = null, Textarea = null, copyWithToast = null, openDialog = null, confirmDialog = options => { downloadQuestion.asked.push(options); return Promise.resolve(downloadQuestion.accept) }, toast = (message, options) => { noticesOfDownload.push({ message, ...options }) }'],
  ['/lib/mode.ts', 'export const remoteMode = () => true, shownHost = () => ""'],
  ['/lib/docs/docs.ts', 'export const openDocs = null'],
  ['/shell/AgentButton.tsx', 'export const AgentButton = null'],
  ['/kit/WsDialog.tsx', 'export const WsDialog = null'],
  ['/documents/DocumentActions.tsx', 'export const docUrl = null'],
  ['/documents/DocumentSurface.tsx', 'export const canShowHistory = null'],
]
const dialogFile = fileURLToPath(new URL('./TemplateDoc.tsx', import.meta.url))
const dialogCode = (await transformWithOxc(readFileSync(dialogFile, 'utf8'), dialogFile)).code
const hooks = registerHooks({
  load(url, context, next) {
    const stub = STUBS.find(([end]) => url.endsWith(end))
    if (stub) return { format: 'module', shortCircuit: true, source: stub[1] }
    if (url.endsWith('/documents/TemplateDoc.tsx')) return { format: 'module', shortCircuit: true, source: dialogCode }
    return next(url, context)
  },
})
globalThis.location ??= { origin: 'http://legan.test', host: 'legan.test', pathname: '/kestrel', search: '', hash: '' } as Location
globalThis.history ??= { state: null, replaceState() {} } as unknown as History
const { downloadDocument } = await import('./documentMenu.ts')
const { holdEdits, unsavedSlides } = await import('./openEdits.ts')
const { createSlideEdits } = await import('./slideEdits.ts')
const { ApiError, remote, signOut, startRemote } = await import('../../../lib/remote/index.ts')
const { standInSync } = await import('../../../lib/remote/testing/sync.ts')
const { getState, patch, startStore } = await import('../../../lib/store.ts')
hooks.deregister()

type Server = { denyExport?: boolean; retryClock?: boolean; save?: (() => Response) | null; mutations?: () => Promise<Response>; painted?: () => unknown }

const LETTER = { id: 'letter', name: 'Letter', layout: 'letter', fields: [{ id: 'no', label: 'Number', required: true }], blocks: [] }

async function signedIn(t: TestContext, doc: Partial<Doc>, server: Server = {}) {
  startStore([])
  notices.length = 0
  const asked: string[] = []
  const files: Blob[] = []
  const stand = standInSync({ records: [{ collection: 'documents', id: 'd', data: { id: 'd', title: 'Lease', ...doc } }, { collection: 'documentTemplates', id: 'letter', data: LETTER }] })
  const answer = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const path = String(url).replace(/^.*\/api\//, '').replace(/\?.*$/, '')
    if (path === 'auth/sign-out') return new Response(null, { status: 204 })
    if (path === 'sync/mutations' && server.mutations) return server.mutations()
    if (path === 'documents/d/export') {
      asked.push('export')
      if (server.denyExport) return forbidden()
      return new Response(JSON.stringify(server.painted?.() ?? stand.record('documents', 'd')!.data), { headers: { 'content-disposition': 'attachment; filename="file"' } })
    }
    if (path === 'documents/d/save') {
      asked.push('save')
      if (server.save) return server.save()
    }
    return answer(url, init)
  }
  const timer = globalThis.setTimeout
  const retry = new Map<number, () => void>()
  t.mock.method(globalThis, 'setTimeout', (fn: () => void, ms?: number) => {
    if (server.retryClock && ms && [1000, 3000, 8000, 15_000].includes(ms)) {
      retry.set(ms, fn)
      return
    }
    const started = timer(fn, ms)
    if (ms === 30_000) started.unref()
    return started
  })
  let made: Blob | null = null
  t.mock.method(URL, 'createObjectURL', (blob: Blob) => { made = blob; return 'blob:test' })
  Object.assign(globalThis, { document: { readyState: 'complete', visibilityState: 'visible', addEventListener() {}, removeEventListener() {}, createElement: () => ({ click() { files.push(made!) } }) } })
  const started = await startRemote({ EventSource: stand.EventSource as unknown as typeof EventSource, storage: stand.storage, indexedDB: null, locks: null, handover: null, channel: () => null, leave: () => {}, replaceAddress: () => {} })
  assert.equal(started.state, 'signed-in')
  t.after(async () => {
    const gone = signOut()
    void signOut('lose')
    await gone
    if ('client' in started) started.client.stop()
    stand.restore()
    Reflect.deleteProperty(globalThis, 'document')
  })
  const tick = async (ms: number) => {
    await setImmediate()
    const run = retry.get(ms)
    assert.ok(run)
    retry.delete(ms)
    run()
  }
  return { asked, stand, tick, filed: () => Promise.all(files.map(file => file.text())) }
}

const typed = () => JSON.stringify(getState().documents.find(d => d.id === 'd'))
const said = () => notices.map(n => [n.message, n.tone, n.action])
const line = (message: string) => [message, 'error', undefined]
const UNSAVED = line('Not downloaded. Your changes aren’t saved.')

const DESIGNED = { kind: 'deck', design: { format: 'airdesign-1' } } as Partial<Doc>
const texts = ['Old price', 'Old date', 'Old name']
const deck = (now = texts): PaintedDeck => ({ rev: 1, width: 1920, height: 1080, slides: now.map((text, i) => ({ id: 's' + (i + 1), title: '', notes: '', html: '', texts: [{ node: 't' + (i + 1), text }], charts: [{ node: 'c' + (i + 1), kind: 'column', categories: ['Q1'], series: [{ name: 'Sales', values: [1] }] }] })) })

async function openDeck(t: TestContext, { slides = deck().slides, mutations }: { slides?: PaintedDeck['slides'] } & Pick<Server, 'mutations'> = {}) {
  const saved = [...texts]
  const sent: string[] = []
  const answers: { refuse: Error | null; changed: string[] | null } = { refuse: null, changed: null }
  const page = await signedIn(t, DESIGNED, { painted: () => saved, ...(mutations && { mutations }) })
  const send = async (edit: SlideEdit): Promise<SlideEditResult> => {
    sent.push(edit.node)
    await new Promise(resolve => setTimeout(resolve, 5))
    if (answers.refuse) throw answers.refuse
    if (answers.changed) return { status: 'changed', deck: deck(answers.changed) }
    if (edit.kind === 'text') saved[Number(edit.node.slice(1)) - 1] = edit.text
    return { status: 'saved', deck: deck([...saved]) }
  }
  const edits = createSlideEdits({ send, newId: () => 'edit', show() {}, saved() {}, stuck() {} })
  t.after(holdEdits({ id: () => 'd', flush: () => edits.flush(), settled: edits.settled, left: () => unsavedSlides(edits, slides) }))
  const type = (n: number, text: string) => {
    const edit: SlideEdit = { kind: 'text', node: 't' + n, was: texts[n - 1]!, text: texts[n - 1]! }
    edits.open('s' + n, edit)
    edits.write(edit.node, { ...edit, text })
  }
  const inTheBox = (n: number) => {
    const draft = edits.draft('t' + n)
    return draft?.kind === 'text' ? draft.text : null
  }
  return { ...page, answers, edits, sent, type, inTheBox }
}

const tooLong = () => Object.assign(new Error('Keep this text under 2,000 letters.'), { code: 'text_too_long' })
const unreachable = () => new ApiError({ code: 'network', message: 'Could not reach Legan.', status: 0 })

for (const [name, problem] of [['the server refuses', tooLong], ['cannot be sent, because there is no connection,', unreachable]] as [string, () => Error][]) {
  test(`a deck with a slide text that ${name} is not downloaded, and the next Download sends the text once more`, async t => {
    const { answers, asked, filed, inTheBox, sent, type } = await openDeck(t)
    answers.refuse = problem()
    type(2, 'New date')
    await downloadDocument('d')
    assert.deepEqual([asked, said(), inTheBox(2)], [[], [line('Not downloaded. Slide 2 isn’t saved.')], 'New date'])
    await downloadDocument('d', { format: 'pdf' })
    assert.deepEqual([asked, notices.length, inTheBox(2), sent], [[], 2, 'New date', ['t2', 't2']])
    answers.refuse = null
    await downloadDocument('d')
    assert.deepEqual([asked, notices.length, sent.length], [['export'], 2, 3])
    assert.deepEqual(await filed(), [JSON.stringify(['Old price', 'New date', 'Old name'])])
  })
}

test('a deck with a slide text that somebody changed meanwhile is not downloaded, and theirs is not written over', async t => {
  const { answers, asked, edits, inTheBox, sent, type } = await openDeck(t)
  answers.changed = ['Old price', 'Old date', 'Their name']
  type(3, 'New name')
  edits.open('s1', { kind: 'chart', node: 'c1', categories: ['Q1'], was: [{ name: 'Sales', values: [1] }], series: [{ name: 'Sales', values: [1] }] })
  edits.write('c1', null)
  await downloadDocument('d')
  assert.deepEqual([asked, said(), inTheBox(3)], [[], [line('Not downloaded. Slides 1 and 3 aren’t saved.')], 'New name'])
  await downloadDocument('d')
  assert.deepEqual([asked, notices.length, inTheBox(3), sent], [[], 2, 'New name', ['t3']])
})

test('a change on a slide that is no longer in the deck stops the download without a slide number', async t => {
  const { answers, asked, type } = await openDeck(t, { slides: deck().slides.slice(0, 1) })
  answers.refuse = tooLong()
  type(2, 'New date')
  await downloadDocument('d')
  assert.deepEqual([asked, said()], [[], [UNSAVED]])
})

test('a deck is downloaded with the slide texts that were typed just before, and a text opened and left alone does not stop it', async t => {
  const { asked, edits, filed, type } = await openDeck(t)
  type(1, 'New price')
  type(2, 'New date')
  edits.open('s3', { kind: 'text', node: 't3', was: 'Old name', text: 'Old name' })
  await downloadDocument('d')
  assert.deepEqual([asked, notices], [['export'], []])
  assert.deepEqual(await filed(), [JSON.stringify(['New price', 'New date', 'Old name'])])
})

test('a new title that is still on its way after five seconds stops the download of a designed deck too', async t => {
  const { asked } = await openDeck(t, { mutations: () => new Promise(() => {}) })
  patch('documents', 'd', { title: 'New lease' })
  await downloadDocument('d')
  assert.deepEqual([asked, said()], [[], [UNSAVED]])
  assert.match(typed(), /New lease/)
})

test('a star or a pin that is still on its way does not stop the download, and a new project, which the file names, does', async t => {
  const { asked } = await signedIn(t, { body: [] }, { mutations: () => new Promise(() => {}) })
  patch('documents', 'd', { starred: true, pinned: true })
  await downloadDocument('d')
  assert.deepEqual([asked, notices], [['export'], []])
  patch('documents', 'd', { project: 'harbour' })
  await downloadDocument('d')
  assert.deepEqual([asked, said()], [['export'], [UNSAVED]])
})

const para = (text: string) => [{ id: 'p', type: 'p' as const, text }]
const slide = (title: string) => [{ id: 's1', layout: 'title' as const, title, body: '', notes: '', source: '' }]
const tooLarge = () => Response.json({ error: { code: 'too_large', message: 'This document is too large to save.' } }, { status: 413 })
const KINDS: [string, Partial<Doc>, (text: string) => Partial<Doc>][] = [
  ['a document', { body: para('Old text') }, text => ({ body: para(text) })],
  ['a letter', { body: para('Old text'), template: 'letter', fields: { no: '12' } }, text => ({ body: para(text) })],
  ['a deck without a design', { kind: 'deck', slides: slide('Old text') }, text => ({ slides: slide(text) })],
]

for (const [name, doc, change] of KINDS) {
  test(`${name} whose text the server refuses is not downloaded, and the next Download sends the text once more`, async t => {
    const server: Server = { save: tooLarge }
    const { asked, filed } = await signedIn(t, doc, server)
    patch('documents', 'd', change('New text'))
    await downloadDocument('d')
    assert.deepEqual([asked, said()], [['save'], [UNSAVED]])
    assert.match(typed(), /New text/)
    await downloadDocument('d')
    assert.deepEqual([asked, said()], [['save', 'save'], [UNSAVED, UNSAVED]])
    assert.match(typed(), /New text/)
    server.save = null
    await downloadDocument('d')
    assert.deepEqual([asked, notices.length], [['save', 'save', 'save', 'export'], 2])
    assert.match((await filed()).join(), /New text/)
  })

  test(`${name} is downloaded with the text that was typed just before`, async t => {
    const { asked, filed } = await signedIn(t, doc)
    patch('documents', 'd', { ...change('New text'), title: 'New lease' })
    await downloadDocument('d')
    assert.deepEqual([asked, notices], [['save', 'export'], []])
    const [file, ...more] = await filed()
    assert.deepEqual([/New text/.test(file!), /New lease/.test(file!), more], [true, true, []])
  })

  test(`${name} that somebody else changed first is not downloaded, the typed text is in the version the line names, and the next Download has the text on the page`, async t => {
    const { asked, filed, stand } = await signedIn(t, doc)
    patch('documents', 'd', change('My text'))
    stand.write('documents', 'd', change('Their text'))
    await downloadDocument('d')
    const n = stand.versions.length
    assert.deepEqual([asked, said()], [['save'], [line(`Not downloaded. Your changes are kept as version ${n}.`)]])
    assert.equal(stand.versions[n - 1]!.reason, 'conflict')
    assert.match(JSON.stringify(stand.versions[n - 1]!.content), /My text/)
    await downloadDocument('d')
    assert.deepEqual([asked, notices.length], [['save', 'export'], 1])
    assert.match(typed(), /Their text/)
    assert.match((await filed()).join(), /Their text/)
  })
}

test('a conflict without a version number is told as changes that are not saved', async t => {
  const { asked } = await signedIn(t, { body: para('Old text') }, { save: () => Response.json({ status: 'conflict', rev: 1 }) })
  patch('documents', 'd', { body: para('My text') })
  await downloadDocument('d')
  assert.deepEqual([asked, said()], [['save'], [UNSAVED]])
})

test('when the browser is offline Download reports it before saving or exporting', async t => {
  const { asked } = await signedIn(t, { body: para('Old text') })
  t.mock.getter(globalThis, 'navigator', () => ({ onLine: false }))
  patch('documents', 'd', { body: para('New text') })
  await downloadDocument('d')
  assert.deepEqual([asked, said()], [[], [line('Legan can’t be reached right now. Check your connection, then try again.')]])
  assert.match(typed(), /New text/)
})

test('Download includes the new text when the connection returns during a save retry', async t => {
  const server: Server = { retryClock: true, save: () => { throw new TypeError('Failed to fetch') } }
  const { asked, filed, tick } = await signedIn(t, { body: para('Old text') }, server)
  patch('documents', 'd', { body: para('New text') })
  const pending = downloadDocument('d')
  await tick(1000)
  assert.deepEqual([asked, notices], [['save'], []])
  server.save = null
  await pending
  assert.deepEqual([asked, notices], [['save', 'save', 'export'], []])
  assert.match((await filed()).join(), /New text/)
})

test('a document is not downloaded without a connection, and the typed text stays on the page', async t => {
  const { asked, tick } = await signedIn(t, { body: para('Old text') }, { retryClock: true, save: () => { throw new TypeError('Failed to fetch') } })
  patch('documents', 'd', { body: para('New text') })
  const pending = downloadDocument('d')
  for (const delay of [1000, 3000, 8000]) {
    await tick(delay)
    assert.deepEqual(notices, [])
  }
  await pending
  assert.equal(asked.length, 4)
  assert.deepEqual([asked.includes('export'), said()], [false, [UNSAVED]])
  assert.match(typed(), /New text/)
})

test('a title refused while Download waits stops the file until the title is corrected', async t => {
  const { asked, filed } = await signedIn(t, { body: [] })
  let refused = false
  t.after(holdEdits({ id: () => 'd', flush() {}, left: () => refused ? [] : null }))
  t.mock.method(remote()!, 'idle', async () => { refused = true }, { times: 1 })
  await downloadDocument('d')
  assert.deepEqual([asked, await filed(), said()], [[], [], [UNSAVED]])
  refused = false
  await downloadDocument('d')
  assert.deepEqual(asked, ['export'])
})

const FAILED_PICTURE = line('Not downloaded. A picture couldn’t be added. Remove it or add it again.')
const WAITING_PICTURE = line('Not downloaded. A picture is still being added.')

for (const state of ['uploading', 'failed']) {
  test(`a picture that is still ${state} stops the download until it is removed`, async t => {
    const { asked, filed } = await signedIn(t, { body: [] })
    const release = holdEdits({ id: () => 'd', flush() {}, picture: state === 'failed' ? null : new Promise<void>(() => {}) })
    t.after(release)
    await downloadDocument('d', { format: 'pdf' })
    assert.deepEqual([asked, await filed(), said()], [[], [], [state === 'failed' ? FAILED_PICTURE : WAITING_PICTURE]])
    release()
    await downloadDocument('d')
    assert.deepEqual(asked, ['export'])
  })
}

test('Download reports a failed picture even when another picture is still uploading', async t => {
  const { asked, filed } = await signedIn(t, { body: [] })
  t.after(holdEdits({ id: () => 'd', flush() {}, picture: new Promise<void>(() => {}) }))
  t.after(holdEdits({ id: () => 'd', flush() {}, picture: null }))
  await downloadDocument('d')
  assert.deepEqual([asked, await filed(), said()], [[], [], [FAILED_PICTURE]])
})

test('Download waits for a picture and saves it in the file', async t => {
  const { asked, filed } = await signedIn(t, { body: [] })
  const { promise, resolve } = Promise.withResolvers<void>()
  const release = holdEdits({ id: () => 'd', flush() {}, picture: promise })
  t.after(release)
  let arrived = false
  t.after(holdEdits({ id: () => 'd', flush() {
    if (arrived) patch('documents', 'd', { body: [{ id: 'p', type: 'picture', file: 'harbour', width: 100, height: 100, alt: '' }] })
  } }))
  const pending = downloadDocument('d')
  await new Promise(done => setTimeout(done, 10))
  arrived = true
  release()
  resolve()
  await pending
  assert.deepEqual([asked, notices], [['save', 'export'], []])
  assert.match((await filed()).join(), /harbour/)
})

test('a second press leaves one download running and its refusal replaces the progress notice', async t => {
  const { downloadItems } = await import('./documentMenu.ts')
  const { asked } = await signedIn(t, { body: [] })
  const { promise, resolve } = Promise.withResolvers<void>()
  t.after(holdEdits({ id: () => 'd', flush() {}, settled: () => promise, left: () => [] }))
  let presses = 0
  const [word] = downloadItems(getState().documents.find(d => d.id === 'd')!, { flush: () => { presses++ } })!
  assert.ok(word && 'onSelect' in word && word.onSelect)
  const pending = word.onSelect()
  word.onSelect()
  assert.deepEqual([presses, notices.map(n => n.message)], [1, ['Making the file…']])
  resolve()
  await pending
  const [progress, result] = notices
  assert.equal(progress?.tone, 'running')
  assert.ok(progress && 'replaceKey' in progress && progress.replaceKey)
  assert.ok(result && 'replaceKey' in result)
  assert.deepEqual([asked, result.replaceKey, said().slice(1)], [[], progress.replaceKey, [UNSAVED]])
})

const forbidden = () => Response.json({ error: { code: 'forbidden', message: 'Not allowed.' } }, { status: 400 })

test('when editing is no longer allowed Download asks before leaving out unsaved text and keeps it on the page', async t => {
  const { asked, filed } = await signedIn(t, { body: para('Old text') }, { save: forbidden })
  patch('documents', 'd', { body: para('New text') })
  question.asked.length = 0
  question.accept = false
  await downloadDocument('d')
  const prompt = { title: 'Download without your unsaved changes?', body: 'They stay on this page, but won’t be in the file.', confirm: 'Download' }
  assert.deepEqual(question.asked, [prompt])
  assert.deepEqual([asked, await filed(), notices], [['save'], [], []])
  assert.match(typed(), /New text/)
  question.accept = true
  await downloadDocument('d')
  assert.deepEqual(question.asked, [prompt, prompt])
  assert.deepEqual([asked, notices], [['save', 'save', 'export'], []])
  const files = await filed()
  assert.equal(files.length, 1)
  assert.match(files[0]!, /Old text/)
  assert.doesNotMatch(files[0]!, /New text/)
  assert.match(typed(), /New text/)
  assert.ok(remote()!.held('documents', 'd'))
})

test('when a download without unsaved changes is refused, the page keeps the typed text', async t => {
  const { asked, filed } = await signedIn(t, { body: para('Old text') }, { save: forbidden, denyExport: true })
  patch('documents', 'd', { body: para('New text') })
  question.accept = true
  await downloadDocument('d', { format: 'pdf' })
  assert.deepEqual([asked, await filed(), said()], [['save', 'export'], [], [line('Could not download this document. Try again.')]])
  assert.match(typed(), /New text/)
})

test('a 403 without a forbidden code reports unsaved changes without asking to download', async t => {
  const { asked, filed } = await signedIn(t, { body: para('Old text') }, { save: () => new Response(null, { status: 403 }) })
  patch('documents', 'd', { body: para('New text') })
  question.asked.length = 0
  question.accept = false
  await downloadDocument('d')
  assert.deepEqual([asked, question.asked, await filed(), said()], [['save'], [], [], [UNSAVED]])
  assert.match(typed(), /New text/)
})
