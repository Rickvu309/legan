import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block, SpecRevisionContent } from '../../../../shared/index.ts'
import { diffItems } from './diff.ts'
import { CLOSES, setupAgent } from './testing/agent.ts'
import { setupBuilds } from './testing/builds.ts'

const PICTURE: Block = { id: 'pic', type: 'picture', file: 'file_01kdvdna00j8bvsbvvq2yea2h6', alt: 'The screen with a reminder', width: 320, height: 200 }
const BODY: Block[] = [{ id: 'b1', type: 'p', text: 'Remind the client before the deadline.' }, PICTURE, { id: 'b2', type: 'p', text: 'Once is enough.' }]

test('a picture survives saving, approval, a comparison of two revisions and a suggested change to the text around it', async () => {
  const t = await setupAgent()
  await t.type({ body: BODY })
  assert.deepEqual((await t.readRequirement()).body, BODY)
  const approve = async (request: string) => assert.equal((await t.approve(t.person, t.blueprintId, request)).status, 200)
  const revision = async (n: number) => (await t.call<{ revision: SpecRevisionContent }>(t.person, 'GET', `/factory/revisions/${t.requirementId}/${n}`)).body.revision.body
  await approve('with-picture')
  const first = (await t.readRequirement()).revision ?? 0
  assert.deepEqual(await revision(first), BODY)

  const spec = await t.start()
  const read = (await t.use(spec, 'read_record', { key: 'REQ-1' })).text
  assert.match(read, /^\[Picture: The screen with a reminder\]$/m)
  assert.doesNotMatch(read, /file_01|picture:/)
  assert.equal((await t.suggest(spec, { edits: [{ find: 'before the deadline', replace: 'three days before the deadline' }] })).refused, false)
  const [suggestion] = await t.suggestions()
  assert.deepEqual(suggestion?.changes.map(change => change.part === 'body' && change.before?.id), ['b1'])
  await t.decide('accept', [{ suggestion: suggestion?.id ?? '' }])
  const changed = [{ ...BODY[0], text: 'Remind the client three days before the deadline.' }, ...BODY.slice(1)]
  assert.deepEqual((await t.readRequirement()).body, changed)

  await approve('again')
  assert.deepEqual(await revision(first + 1), changed)
  assert.deepEqual(diffItems(await revision(first), await revision(first + 1), id => id).map(change => change.before?.id), ['b1'])
  const others: Block[] = [{ ...PICTURE, alt: 'Another screen' }]
  assert.deepEqual(diffItems([PICTURE], others, id => id), [{ before: PICTURE, after: others[0], follows: null }])
})

test('an agent can move or remove a picture that is there, and is told why it can’t add one', async () => {
  const t = await setupAgent()
  await t.type({ body: BODY })
  const spec = await t.start()
  const line = '[Picture: The screen with a reminder]'
  const refused = await t.suggest(spec, { edits: [{ find: 'Once is enough.', replace: 'Once is enough.\n\n[Picture: New]' }] })
  assert.deepEqual([refused.refused, /only a person can add one/.test(refused.text)], [true, true])
  const made = await t.use(spec, 'suggest_record', { kind: 'requirement', title: 'Copy', text: line, why: 'x' })
  assert.deepEqual([made.refused, /only a person can add one/.test(made.text)], [true, true])
  assert.deepEqual(await t.suggestions(), [])

  assert.equal((await t.suggest(spec, { text: `${line}\n\nRemind the client before the deadline.\n\nOnce is enough.` })).refused, false)
  await t.decide('accept', [{ suggestion: (await t.suggestions())[0]?.id ?? '' }])
  const { body } = await t.readRequirement()
  assert.deepEqual(body.map(block => block.type), ['picture', 'p', 'p'])
  assert.deepEqual({ ...body[0], id: 'pic' }, PICTURE)
})

test('an agent that removes or moves one of two pictures with the same words changes that one, not the other', async () => {
  for (const alt of ['', 'The screen']) {
    const first: Block = { ...PICTURE, id: 'first', alt }
    const second: Block = { ...PICTURE, id: 'second', alt, file: 'file_01kdvdna00j8bvsbvvq2yea2h7' }
    const body: Block[] = [{ id: 'a', type: 'p', text: 'One.' }, first, { id: 'b', type: 'p', text: 'Two.' }, second]
    const t = await setupAgent()
    await t.type({ body })
    const spec = await t.start()
    const read = (await t.use(spec, 'read_record', { key: 'REQ-1' })).text
    const [one = '', two = ''] = read.match(/^\[Picture.*\]$/gm) ?? []
    assert.notEqual(one, two)
    assert.equal((await t.suggest(spec, { edits: [{ find: `${one}\n\n`, replace: '' }] })).refused, false)
    const [removed] = await t.suggestions()
    assert.deepEqual(removed?.changes.map(change => change.part === 'body' && [change.before?.id, change.after]), [['first', null]])
    await t.decide('accept', [{ suggestion: removed?.id ?? '' }])
    assert.deepEqual((await t.readRequirement()).body, [body[0], body[2], second])
  }
})

test('an agent reads what a picture shows and never its file, in a chat, a build and beside words that look like one', async () => {
  const words: Block[] = [
    { ...PICTURE, id: 'plain', alt: '' },
    { ...PICTURE, id: 'marked', alt: 'The [new] list, *done*' },
    { id: 'said', type: 'p', text: '[Picture: not one]' },
    { id: 'code', type: 'code', text: '[Picture: The screen with a reminder]' },
  ]
  const body = [...BODY, ...words]
  const t = await setupAgent()
  await t.type({ body })
  const spec = await t.start()
  const read = (await t.use(spec, 'read_record', { key: 'REQ-1' })).text
  for (const text of [read, spec.prompt]) {
    assert.match(text, /^\[Picture: The screen with a reminder\]$/m)
    assert.match(text, /^\[Picture\]$/m)
    assert.doesNotMatch(text, /file_01|picture:/)
  }
  assert.equal((await t.suggest(spec, { edits: [{ find: 'Once is enough.', replace: 'Twice is enough.' }] })).refused, false)
  await t.decide('accept', [{ suggestion: (await t.suggestions())[0]?.id ?? '' }])
  assert.deepEqual((await t.readRequirement()).body, body.map(block => (block.id === 'b2' ? { ...block, text: 'Twice is enough.' } : block)))
  const inline = await t.suggest(spec, { edits: [{ find: '\n\n[Picture: The screen with a reminder]', replace: ' [Picture: The screen with a reminder]' }] })
  assert.deepEqual([inline.refused, /a line of its own/.test(inline.text)], [true, true])

  const b = await setupBuilds({ body })
  await b.press('one')
  const [built] = await b.desk.claim()
  assert.match(built?.prompt ?? '', /^\[Picture: The screen with a reminder\]$/m)
  assert.doesNotMatch(built?.prompt ?? '', /file_01|picture:/)
})

test('a file id of another account, or a size that is no size, shows nothing and breaks nothing', async () => {
  const t = await setupAgent()
  const stranger = await t.someone('stranger@example.com')
  const form = new FormData()
  form.set('file', new Blob(['Private words']), 'private.txt')
  const { 'content-type': _, ...headers } = Object.fromEntries(new Headers(stranger.headers))
  const sent = await t.request('/api/files', { method: 'POST', headers, body: form })
  assert.equal(sent.status, 201, await sent.clone().text())
  const { id: file } = (await sent.json()) as { id: string }
  const odd = [0, -4, 10_000_000, 'wide'].map((size, at) => ({ ...PICTURE, id: `odd${at}`, file, width: size, height: size })) as Block[]
  await t.type({ body: [...BODY, ...odd] })
  assert.equal((await t.request(`/api/files/${file}`, { headers: t.person.headers })).status, 404)
  const spec = await t.start()
  const read = (await t.use(spec, 'read_record', { key: 'REQ-1' })).text
  assert.equal(read.match(/^\[Picture(?: [2-5])?: The screen with a reminder\]$/gm)?.length, 5)
  assert.doesNotMatch(read, /Private words|file_/)
  assert.equal((await t.suggest(spec, { edits: [{ find: 'Once is enough.', replace: 'Twice.' }] })).refused, false)
  assert.equal((await t.approve(t.person, t.blueprintId, 'odd')).status, 200)
})

const OFFICIAL = { ...CLOSES, accounts: [{ agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: null, address: null, expiresAt: null }] }

test('an agent gets the pictures of the open record, and of the requirements of an open blueprint, as files', async () => {
  const t = await setupAgent()
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAAAAACMmsGiAAAADklEQVR4nGNoAAIGVAIAUBQIAXAlrj8AAAAASUVORK5CYII=', 'base64')
  const add = async (content: Uint8Array<ArrayBuffer>, name: string) => {
    const form = new FormData()
    form.set('file', new Blob([content]), name)
    const { 'content-type': _, ...headers } = Object.fromEntries(new Headers(t.person.headers))
    return ((await (await t.request('/api/files', { method: 'POST', headers, body: form })).json()) as { id: string }).id
  }
  const [file, words] = [await add(bytes, 'screen.png'), await add(new TextEncoder().encode('Private words'), 'notes.txt')]
  await t.type({ body: [...BODY.slice(0, 1), { ...PICTURE, file }, { ...PICTURE, id: 'words', file: words }] })
  const spec = await t.start({}, OFFICIAL)
  assert.deepEqual(spec.inputs.map(input => input.path), ['inputs/pictures/picture-1.png'])
  const sent = await t.request(`/api/runner/runs/${spec.id}/inputs/${file}`, { headers: { authorization: `Bearer ${t.desk.token}` } })
  assert.deepEqual(Buffer.from(await sent.arrayBuffer()), bytes)
  assert.match(spec.prompt, /- inputs\/pictures\/picture-1\.png: picture 1 of REQ-1\n/)
  assert.match(spec.prompt, /Legan can’t open the file: picture 2 of REQ-1\./)
  assert.match((await t.use(spec, 'read_record', { key: 'REQ-1' })).text, /If Legan gave you pictures of REQ-1 with this request/)
  assert.doesNotMatch((await t.use(spec, 'read_record', { key: 'BP-1' })).text, /pictures of/)
  assert.equal(await t.desk.report(spec, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'Done.' }]), 200)
  const drafted = await t.start({ sessionId: 'plan', factory: { record: t.blueprintId } }, OFFICIAL)
  assert.deepEqual(drafted.inputs.map(input => input.path), ['inputs/pictures/picture-1.png'])
  assert.match(drafted.prompt, /picture 1 of REQ-1/)
})

test('a chat on a computer that doesn’t say its address, and a build, get the words only and are told why', async () => {
  const t = await setupAgent()
  await t.type({ body: BODY })
  const spec = await t.start()
  assert.deepEqual(spec.inputs, [])
  assert.match(spec.prompt, /Legan left them out of this work, because Legan can’t tell at which address/)
  const b = await setupBuilds({ body: BODY })
  await b.press('one')
  const [built] = await b.desk.claim([], { accounts: OFFICIAL.accounts })
  assert.deepEqual(built?.inputs, [])
  assert.match(built?.prompt ?? '', /A build can’t be given pictures yet, so Legan left them out/)
  const plain = await setupBuilds()
  await plain.press('one')
  assert.doesNotMatch((await plain.desk.claim())[0]?.prompt ?? '', /given pictures/)
})
