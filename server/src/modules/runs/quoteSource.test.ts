import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { SourceAnswer } from '../../../../shared/index.ts'
import { testSignIn } from '../identity/index.ts'
import { quoteSpans } from './outsideText.ts'
import { setup } from './testing/setup.ts'

type Session = { activities: Array<{ type: string; body?: string }> }

const WORDS = '> **Twelve pages, all of them short.**'
const LONG = '> **The plan**\n> Cut the history.\n>\n> Keep the annex.'
const OWN = 'Make this shorter\n\n> and keep my own line'
const BLOCKS = /<<<TEXT_FROM_OUTSIDE id="([a-f0-9]{16})">>>\n\s*([\s\S]*?)\n\s*<<<END_TEXT_FROM_OUTSIDE id="\1">>>/g
const blocksOf = (prompt: string) => [...prompt.slice(prompt.lastIndexOf('\n\n---\n\n')).matchAll(BLOCKS)].map(found => found[2])
const requestOf = (prompt: string) => prompt.slice(prompt.lastIndexOf('\nYou: '))

async function person(s: Awaited<ReturnType<typeof setup>>, email: string) {
  const browser = await testSignIn(s.app, s.platform, email)
  const { token } = await s.pair(browser.accountId)
  const post = async (path: string, body: object) => {
    const res = await s.app.request(path, { method: 'POST', headers: browser.headers, body: JSON.stringify({ requestId: randomUUID(), ...body }) })
    return { status: res.status, run: ((await res.json()) as { run: { id: string; mode: string; web: boolean } }).run }
  }
  const claim = async () => {
    const [spec] = await s.claim(token)
    assert.ok(spec)
    return spec
  }
  const finish = async (spec: Awaited<ReturnType<typeof claim>>, event: object = { type: 'done', text: 'Twelve pages, all of them short.', files: [] }) =>
    assert.equal((await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, ...event }])).status, 200)
  const wrote = async (sessionId: string, more: object = {}, event?: object) => {
    const { run } = await post('/api/runs', { sessionId, message: 'Count the pages', ...more })
    await finish(await claim(), event)
    return run.id
  }
  const put = (collection: string, id: string, data: Record<string, unknown>) => s.records.mutate(browser.accountId, 'browser', [{ mutationId: randomUUID(), collection, id, op: 'put', data }])
  return { accountId: browser.accountId, headers: browser.headers, token, post, claim, finish, wrote, put }
}

async function two() {
  const s = await setup({ router: true })
  return { s, me: await person(s, 'an@example.com'), other: await person(s, 'binh@example.com') }
}

const bodyOf = async ({ s, me }: Awaited<ReturnType<typeof two>>, sessionId: string) =>
  ((await s.record(me.accountId, 'agentSessions', sessionId)) as Session | null)?.activities.findLast(a => a.type === 'prompt')?.body

test('quoted words carry the mark of the run that wrote them, and the person’s own words stay as they are', async () => {
  const all = await two()
  const { me, other } = all
  await me.put('issues', 'MKT-1', { title: 'Mail title', project: null, outside: true })
  const elsewhere = await me.wrote('ses-elsewhere')
  const theirs = await other.wrote('ses-theirs')
  const cases: Array<[name: string, quote: (run: string) => object, about: object, marked: boolean]> = [
    ['a run of this chat', run => ({ quote: { run } }), {}, false],
    ['a run of this chat that read text from outside', run => ({ quote: { run } }), { issueId: 'MKT-1' }, true],
    ['another chat', () => ({ quote: { run: elsewhere } }), {}, true],
    ['another account', () => ({ quote: { run: theirs } }), {}, true],
    ['an unknown run', () => ({ quote: { run: 'run_01JZZZZZZZZZZZZZZZZZZZZZZZ' } }), {}, true],
    ['no run', () => ({}), {}, true],
    ['a name that is no run', () => ({ quote: { run: 'x'.repeat(4000) } }), {}, true],
  ]
  const answers = new Map<string, string>()
  for (const [i, [name, quote, about, marked]] of cases.entries()) {
    const sessionId = `ses-case-${i}`
    const run = await me.wrote(sessionId, about)
    const message = `${WORDS}\n\n${OWN}`
    const sent = await me.post('/api/runs', { sessionId, message, ...about, ...quote(run) })
    assert.equal(sent.status, 200, name)
    const spec = await me.claim()
    assert.equal(spec.id, sent.run.id)
    const request = requestOf(spec.prompt)
    assert.deepEqual(blocksOf(spec.prompt).filter(words => words === WORDS), marked ? [WORDS] : [], name)
    assert.ok(request.endsWith(marked ? `>>>\n\n${OWN}` : `\n\n${message}`), name)
    assert.equal(spec.prompt.includes('can also be your own earlier message'), marked, name)
    assert.equal(await bodyOf(all, sessionId), message, name)
    answers.set(name, JSON.stringify([sent.status, sent.run.mode, sent.run.web, Object.keys(sent.run).toSorted()]))
    await me.finish(spec)
  }
  assert.equal(answers.get('another account'), answers.get('an unknown run'))
  assert.equal(answers.get('another account'), answers.get('no run'))
})

test('an answer that quotes the question carries the mark of the run that asked', async () => {
  const { me } = await two()
  await me.put('issues', 'MKT-1', { title: 'Mail title', project: null, outside: true })
  for (const [about, marked] of [[{}, false], [{ issueId: 'MKT-1' }, true]] as const) {
    const run = await me.wrote(`ses-${marked}`, about, { type: 'question', text: 'Which month?' })
    const sent = await me.post(`/api/runs/${run}/answer`, { text: '> **Which month?**\n\nMay', quote: { run } })
    assert.equal(sent.status, 200)
    const { prompt } = await me.claim().then(async spec => { await me.finish(spec); return spec })
    assert.ok(prompt.endsWith(marked ? '>>>\n\nMay' : '> **Which month?**\n\nMay'))
    assert.equal(blocksOf(prompt).includes('> **Which month?**'), marked)
  }
})

test('a second try and a later run keep the mark of quoted words', async () => {
  const { me } = await two()
  await me.wrote('ses-1')
  const sent = await me.post('/api/runs', { sessionId: 'ses-1', message: `${LONG}\n\n${OWN}` })
  const first = await me.claim()
  assert.equal(blocksOf(first.prompt).at(-1), LONG)
  await me.finish(first, { type: 'failed', error: 'The disk is full.' })
  assert.equal((await me.post(`/api/runs/${sent.run.id}/rerun`, {})).status, 200)
  const second = await me.claim()
  assert.equal(blocksOf(second.prompt).at(-1), LONG)
  assert.ok(second.prompt.endsWith(`>>>\n\n${OWN}`))
  await me.finish(second)
  await me.post('/api/runs', { sessionId: 'ses-1', message: 'Go on' })
  const later = await me.claim()
  assert.deepEqual(blocksOf(later.prompt).map(words => words?.replace(/\n {2}/g, '\n').trim()), [LONG])
  assert.match(later.prompt, /can also be your own earlier message/)
})

test('words quoted from a document carry the mark of that document', async () => {
  const { me, other } = await two()
  await me.put('documents', 'doc-1', { title: 'Plan', body: [{ type: 'p', text: 'Cut the history.' }] })
  await me.put('documents', 'doc-2', { title: 'Their memo', body: [{ type: 'p', text: 'Cut the history.' }], outside: true })
  await other.put('documents', 'doc-3', { title: 'Plan', body: [{ type: 'p', text: 'Cut the history.' }] })
  for (const [documentId, marked] of [['doc-1', false], ['doc-2', true], ['doc-3', true]] as const) {
    const sent = await me.post('/api/runs', { sessionId: `ses-${documentId}`, documentId, message: `${LONG}\n\n${OWN}`, quote: { document: documentId } })
    assert.equal(sent.status, 200)
    const spec = await me.claim()
    assert.equal(blocksOf(spec.prompt).includes(LONG), marked, documentId)
    await me.finish(spec)
  }
})

test('a chat that quotes a document from outside is held like a chat about that document', async () => {
  const { me, other } = await two()
  await me.put('documents', 'doc-1', { title: 'Plan', body: [{ type: 'p', text: 'Cut the history.' }] })
  await me.put('documents', 'doc-2', { title: 'Their memo', body: [{ type: 'p', text: 'Cut the history.' }], outside: true })
  await other.put('documents', 'doc-3', { title: 'Their memo', body: [{ type: 'p', text: 'Cut the history.' }], outside: true })
  const seen = new Map<string, string>()
  for (const [document, mode, web, marked] of [['doc-1', 'work', true, false], ['doc-2', 'outside', false, true], ['doc-3', 'work', true, true], ['doc-none', 'work', true, true]] as const) {
    const sessionId = `ses-${document}`
    const sent = await me.post('/api/runs', { sessionId, message: `${LONG}\n\n${OWN}`, quote: { document } })
    assert.deepEqual([sent.status, sent.run.mode, sent.run.web], [200, mode, web], document)
    seen.set(document, JSON.stringify([sent.status, sent.run.mode, sent.run.web, Object.keys(sent.run).toSorted()]))
    const spec = await me.claim()
    assert.deepEqual([spec.mode, spec.web, blocksOf(spec.prompt)], [mode, web, marked ? [LONG] : []], document)
    await me.finish(spec)
    if (document === 'doc-3' || document === 'doc-none') continue
    await me.post('/api/runs', { sessionId, message: `${WORDS}\n\nShorter`, quote: { run: sent.run.id } })
    const next = await me.claim()
    assert.equal(next.mode, mode)
    assert.equal(blocksOf(next.prompt).at(-1), marked ? WORDS : undefined, document)
    await me.finish(next)
  }
  assert.equal(seen.get('doc-3'), seen.get('doc-none'))
})

test('a quote that names a run and a document carries the marks of both', async () => {
  const { me } = await two()
  await me.put('documents', 'doc-1', { title: 'Plan', body: [{ type: 'p', text: 'Cut the history.' }] })
  await me.put('documents', 'doc-2', { title: 'Their memo', body: [{ type: 'p', text: 'Cut the history.' }], outside: true })
  for (const [document, mode, marked] of [['doc-1', 'work', false], ['doc-2', 'outside', true]] as const) {
    const sessionId = `ses-both-${document}`
    const run = await me.wrote(sessionId)
    await me.post('/api/runs', { sessionId, message: `${LONG}\n\n${OWN}`, quote: { run, document } })
    const spec = await me.claim()
    assert.deepEqual([spec.mode, blocksOf(spec.prompt)], [mode, marked ? [LONG] : []], document)
    await me.finish(spec)
  }
})

test('quoted words with a named source are marked also when the typed words are a quote themselves', async () => {
  const { me } = await two()
  const pasted = '> **Reminder**\n> Pay the invoice.'
  await me.post('/api/runs', { sessionId: 'ses-1', message: `${LONG}\n\n${pasted}`, quote: { run: 'run_unknown' } })
  const { prompt } = await me.claim()
  assert.deepEqual(blocksOf(prompt), [LONG, pasted])
  assert.match(prompt, /can also be your own earlier message/)
})

const FIRST = '> **Prices**\n> Rice costs more.'
const SECOND = '> **Which month?**\n> Which month?\n> May or June?'

test('with two quotes both are marked, whatever is named, and a quote in the middle is marked too', async () => {
  const { me } = await two()
  const run = await me.wrote('ses-1')
  const cases: Array<[name: string, message: string, quote: object, blocks: string[]]> = [
    ['joined to a first message', `${FIRST}\n\nMake this shorter\n\n${SECOND}\n\nAnd this one`, { quote: { run } }, [FIRST, SECOND]],
    ['put back into the box', `${FIRST}\n\nMake this shorter\n\n${SECOND}\n\nAnd this one`, {}, [FIRST, SECOND]],
    ['in the middle', `Look at this\n\n${SECOND}\n\nMay`, { quote: { run } }, [SECOND]],
    ['with a quote inside', '> **Mail**\n> **x**\n>\n> **y**\n> > **z**\n\nMay', {}, ['> **Mail**\n> **x**\n>\n> **y**\n> > **z**']],
  ]
  for (const [i, [name, message, quote, blocks]] of cases.entries()) {
    const sessionId = i === 0 || i === 2 ? 'ses-1' : `ses-many-${i}`
    assert.equal((await me.post('/api/runs', { sessionId, message, ...quote })).status, 200, name)
    const spec = await me.claim()
    const shown = blocks.reduce((text, words) => text.replace(words, `«${words}»`), message)
    assert.ok(spec.prompt.replaceAll(BLOCKS, '«$2»').endsWith(`\n\n${shown}`), name)
    assert.match(spec.prompt, /can also be your own earlier message/)
    await me.finish(spec)
  }
})

const PAGE = (outside: boolean) => ({ title: outside ? 'Their memo' : 'Plan', body: [{ type: 'p', text: 'Cut the history.' }], ...(outside && { outside }) })
const MANY = `${FIRST}\n\nMake this shorter\n\n${SECOND}\n\nAnd this one`

test('one place from someone else in a list holds the whole message, wherever it stands in the list', async () => {
  const { me } = await two()
  await me.put('documents', 'doc-1', PAGE(false))
  await me.put('documents', 'doc-2', PAGE(true))
  const own = { document: 'doc-1' }
  const theirs = { document: 'doc-2' }
  const cases: Array<[name: string, quote: object[], message: string, mode: string, blocks: string[]]> = [
    ['two own places', [{ run: 'own' }, own], MANY, 'work', [FIRST, SECOND]],
    ['someone else last', [{ run: 'own' }, own, theirs], MANY, 'outside', [FIRST, SECOND]],
    ['someone else first', [theirs, own], MANY, 'outside', [FIRST, SECOND]],
    ['someone else behind an unknown place', [{}, theirs], MANY, 'outside', [FIRST, SECOND]],
    ['someone else and one quote', [own, theirs], `${LONG}\n\n${OWN}`, 'outside', [LONG]],
    ['an unknown place and one quote', [own, {}], `${LONG}\n\n${OWN}`, 'work', [LONG]],
    ['a name that is no place and one quote', [own, { document: 7 }], `${LONG}\n\n${OWN}`, 'work', [LONG]],
    ['one own place', [own], `${LONG}\n\n${OWN}`, 'work', []],
    ['a run of this chat alone', [{ run: 'own' }], `${LONG}\n\n${OWN}`, 'work', []],
  ]
  for (const [i, [name, places, message, mode, blocks]] of cases.entries()) {
    const sessionId = `ses-list-${i}`
    const run = await me.wrote(sessionId)
    const quote = places.map(place => ('run' in place ? { run } : place))
    const sent = await me.post('/api/runs', { sessionId, message, quote })
    assert.deepEqual([sent.status, sent.run.mode, sent.run.web], [200, mode, mode === 'work'], name)
    const spec = await me.claim()
    assert.deepEqual([spec.mode, blocksOf(spec.prompt)], [mode, blocks], name)
    await me.finish(spec, { type: 'question', text: 'Which month?' })
    const answer = await me.post(`/api/runs/${spec.id}/answer`, { text: message, quote })
    const next = await me.claim()
    assert.deepEqual([answer.status, next.mode, blocksOf(next.prompt).slice(-blocks.length)], [200, mode, blocks], name)
    await me.finish(next)
  }
})

test('the preview of a message counts every place in its list, like the message itself', async () => {
  const { s, me } = await two()
  await me.put('documents', 'doc-1', PAGE(false))
  await me.put('documents', 'doc-2', PAGE(true))
  await s.poll(me.token, [], [{ id: 'codex', name: 'Codex', version: '0.177.3' }])
  const preview = async (quote?: unknown) => {
    const res = await s.app.request('/api/runs/resolve', { method: 'POST', headers: me.headers, body: JSON.stringify({ kind: 'chat', pick: { source: `codex/mark/${'e'.repeat(64)}`, model: null, machine: null }, quote }) })
    assert.equal(res.status, 200)
    return (await res.json()) as SourceAnswer
  }
  const held = await preview({ document: 'doc-2' })
  assert.equal(held.refused?.reason, 'not_held')
  for (const quote of [undefined, [], [{ document: 'doc-1' }, {}]]) assert.equal((await preview(quote)).chosen?.agent, 'codex')
  assert.deepEqual(await preview([{ document: 'doc-1' }, { document: 'doc-2' }]), held)
})

test('an empty list counts as one unknown place', async () => {
  const { me } = await two()
  for (const [i, quote] of [[], [{}], null].entries()) {
    const sent = await me.post('/api/runs', { sessionId: `ses-${i}`, message: `${LONG}\n\n${OWN}`, quote })
    assert.deepEqual([sent.status, sent.run.mode], [200, 'work'])
    const spec = await me.claim()
    assert.deepEqual(blocksOf(spec.prompt), [LONG])
    await me.finish(spec, { type: 'question', text: 'Which month?' })
    assert.equal((await me.post(`/api/runs/${spec.id}/answer`, { text: `${WORDS}\n\nMay`, quote })).status, 200)
    const next = await me.claim()
    assert.equal(blocksOf(next.prompt).at(-1), WORDS)
    await me.finish(next)
  }
})

const places = (count: number) => [...Array.from({ length: count - 1 }, (_, i) => ({ document: `doc-none-${i}` })), { document: 'doc-2' }]

test('a message names up to 50 places, and one with more is refused whole', async () => {
  const { me } = await two()
  await me.put('documents', 'doc-2', PAGE(true))
  const sent = await me.post('/api/runs', { sessionId: 'ses-1', message: MANY, quote: places(50) })
  assert.deepEqual([sent.status, sent.run.mode], [200, 'outside'])
  await me.finish(await me.claim(), { type: 'question', text: 'Which month?' })
  const asks: Array<[path: string, body: object]> = [['/api/runs', { sessionId: 'ses-2', message: MANY }], [`/api/runs/${sent.run.id}/answer`, { text: MANY }], ['/api/runs/resolve', { kind: 'chat' }]]
  for (const [path, body] of asks) assert.equal((await me.post(path, { ...body, quote: places(51) })).status, 400, path)
  assert.equal((await me.post(`/api/runs/${sent.run.id}/answer`, { text: MANY, quote: places(50) })).status, 200)
})

test('running again keeps every place, and reads the documents as they are now', async () => {
  const { me } = await two()
  await me.put('documents', 'doc-1', PAGE(false))
  await me.put('documents', 'doc-2', PAGE(false))
  const failed = { type: 'failed', error: 'The disk is full.' }
  const cases: Array<[name: string, quote: object | object[], message: string, before: string[], after: string[]]> = [
    ['one', { document: 'doc-1' }, `${LONG}\n\n${OWN}`, [], [LONG]],
    ['many', [{ document: 'doc-2' }, { document: 'doc-1' }], MANY, [FIRST, SECOND], [FIRST, SECOND]],
  ]
  for (const [name, quote, message, before, after] of cases) {
    await me.put('documents', 'doc-1', PAGE(false))
    const sent = await me.post('/api/runs', { sessionId: `ses-${name}`, message, quote })
    const first = await me.claim()
    assert.deepEqual([first.mode, blocksOf(first.prompt)], ['work', before], name)
    await me.finish(first, failed)
    const again = await me.post(`/api/runs/${sent.run.id}/rerun`, {})
    const second = await me.claim()
    assert.deepEqual([again.status, second.mode, blocksOf(second.prompt)], [200, 'work', before], name)
    await me.finish(second, failed)
    await me.put('documents', 'doc-1', PAGE(true))
    assert.equal((await me.post(`/api/runs/${again.run.id}/rerun`, {})).status, 200)
    const third = await me.claim()
    assert.deepEqual([third.mode, third.web, blocksOf(third.prompt)], ['outside', false, after], name)
    await me.finish(third)
  }
})

test('quoted words the app writes are found whole, and a message without them has none', () => {
  for (const words of [WORDS, LONG, '> **a *b***']) assert.deepEqual(quoteSpans(`${words}\n\n${OWN}`), [[0, words.length]])
  assert.deepEqual(quoteSpans(`${LONG}\nGo`), [[0, LONG.length]])
  assert.deepEqual(quoteSpans(`Go\n\n${LONG}`), [[4, 4 + LONG.length]])
  for (const typed of [OWN, '> a line I typed\n\nGo', '> **bold** start\n\nGo', '']) assert.deepEqual(quoteSpans(typed), [])
})
