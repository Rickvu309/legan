import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block, SpecRevisionContent } from '../../../../shared/index.ts'
import { oneBefore, PICTURES_FROM } from '../machines/testing/install.ts'
import { diffItems } from './diff.ts'
import { CLOSES, setupAgent } from './testing/agent.ts'
import { REPO, setupBuilds } from './testing/builds.ts'

const PICTURE = { id: 'pic', type: 'picture', file: 'file_01kdvdna00j8bvsbvvq2yea2h6', alt: 'The screen with a reminder', width: 320, height: 200 } satisfies Block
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
  assert.deepEqual(diffItems([PICTURE as Block], others, id => id), [{ before: PICTURE, after: others[0], follows: null }])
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

const OFFICIAL = { ...CLOSES, version: PICTURES_FROM, accounts: [{ agent: 'claude', method: 'claude.ai', plan: 'max', label: 'm•••@e•••.com', fingerprint: 'a'.repeat(64), mark: null, address: null, official: true, expiresAt: null }] }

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

test('a chat on a computer that doesn’t say its address gets the words only and is told why', async () => {
  const t = await setupAgent()
  await t.type({ body: BODY })
  const spec = await t.start()
  assert.deepEqual(spec.inputs, [])
  assert.match(spec.prompt, /Legan left them out of this work, because Legan can’t tell at which address/)
})

const DOT = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAAAAACMmsGiAAAADklEQVR4nGNoAAIGVAIAUBQIAXAlrj8AAAAASUVORK5CYII=', 'base64')

const holding = (file: string): Block[] => [{ id: 'w', type: 'p', text: 'See the picture.' }, { ...PICTURE, file }]

async function pictured() {
  const b = await setupBuilds()
  const add = async (words: string) => {
    const form = new FormData()
    form.set('file', new Blob([DOT, words]), 'screen.png')
    const { 'content-type': _, ...headers } = Object.fromEntries(new Headers(b.person.headers))
    return ((await (await b.request('/api/files', { method: 'POST', headers, body: form })).json()) as { id: string }).id
  }
  const [order, design, need] = [await add('order'), await add('design'), await add('need')]
  const requirement = await b.makeRequirement(b.person, { requestId: 'r-shown', body: holding(need) })
  const blueprint = await b.makeBlueprint(b.person, [requirement.id], { requestId: 'b-shown', body: holding(design) })
  await b.approve(b.person, blueprint.id, 'shown')
  const made = await b.call<{ workOrder: { id: string } }>(b.person, 'POST', '/factory/work-orders', { requestId: 'w-shown', project: 'portal', blueprint: blueprint.id, title: 'Draw it', body: holding(order), outOfScope: '', criteria: [{ id: 'c1', text: 'It is drawn.' }], repository: REPO })
  assert.equal(made.status, 200)
  const { id } = made.body.workOrder
  await b.call(b.person, 'POST', `/factory/work-orders/${id}/ready`, { requestId: 'ready-shown' })
  const press = (requestId: string, more: object = {}) => b.call(b.person, 'POST', `/factory/work-orders/${id}/attempts`, { requestId, pick: { source: `${b.desk.account}/1`, machine: b.desk.machineId, model: 'haiku' }, ...more })
  const fetched = async (spec: { id: string }, file: string) => (await b.request(`/api/runner/runs/${spec.id}/inputs/${file}`, { headers: { authorization: `Bearer ${b.desk.token}` } })).status
  return { ...b, press, fetched, order, design, need }
}
const PATHS = [1, 2, 3].map(n => `.git/legan-pictures/picture-${n}.png`)

test('a build on the person’s own computer gets the pictures of its work order, blueprint and requirements, and so does the build after its question', async () => {
  const b = await pictured()
  assert.equal((await b.press('one')).status, 200)
  const [spec] = await b.desk.claim([], OFFICIAL)
  assert.ok(spec)
  assert.deepEqual(spec.inputs.map(input => [input.path, input.fileId]), PATHS.map((path, i) => [path, [b.order, b.design, b.need][i]]))
  assert.ok(spec.inputs.every(input => input.sha256 && input.size))
  assert.equal(spec.signIn?.official, true)
  assert.match(spec.prompt, /^The sections below hold pictures\./)
  assert.match(spec.prompt, /- \.git\/legan-pictures\/picture-1\.png: picture 1 of WO-\d+\n- \.git\/legan-pictures\/picture-2\.png: picture 1 of BP-\d+\n- \.git\/legan-pictures\/picture-3\.png: picture 1 of REQ-\d+\n/)
  assert.doesNotMatch(spec.prompt, /left them out|Left out/)
  assert.deepEqual(await Promise.all([b.order, b.design, b.need].map(file => b.fetched(spec, file))), [200, 200, 200])
  assert.equal(await b.desk.report(spec, [{ seq: 1, type: 'started' }, { seq: 2, type: 'question', text: 'Which screen?' }]), 200)
  await b.settle(b.runs.answer(b.person.accountId, spec.id, { text: 'The first.', requestId: 'said' }))
  const [again] = await b.desk.claim([], OFFICIAL)
  assert.deepEqual(again?.inputs.map(input => input.path), PATHS)
  assert.match(again?.prompt ?? '', /picture 1 of WO-/)
})

const LEFT: [string, object, RegExp][] = [
  ['an older runner', { version: oneBefore(PICTURES_FROM) }, /because Legan on this computer is too old to be given pictures and needs an update\./],
  ['a computer that can’t rule out another address', { accounts: [{ ...OFFICIAL.accounts[0], official: false }] }, /because Legan can’t tell at which address/],
  ['another address', { accounts: [{ ...OFFICIAL.accounts[0], address: { host: 'ai.example.net', custom: false } }] }, /because the AI on this computer is reached at another address/],
]
for (const [what, more, why] of LEFT) test(`a build with ${what} gets the words under the pictures and the reason, and no file`, async () => {
  const b = await pictured()
  await b.press('one')
  const [spec] = await b.desk.claim([], { ...OFFICIAL, ...more })
  assert.ok(spec)
  assert.deepEqual([spec.inputs, spec.signIn?.official, await b.fetched(spec, b.order)], [[], undefined, 404])
  assert.match(spec.prompt, why)
  assert.match(spec.prompt, /ask before you edit, and name in your report what you could not see/)
  assert.match(spec.prompt, /\[Picture: The screen with a reminder\]/)
})

test('a build with the AI account of another computer gets the words under the pictures and the reason, also when both computers are the person’s own', async () => {
  const b = await pictured()
  const lender = await b.computer(b.person, 'Laptop')
  await lender.claim([], { ...OFFICIAL, version: '9.0.0', proxy: { address: '100.64.0.9:47810', name: null } })
  const pressed = await b.press('lent', { pick: { source: `${lender.account}/1`, machine: b.desk.machineId, model: 'haiku' } })
  assert.equal(pressed.status, 200, JSON.stringify(pressed.body))
  const [spec] = await b.desk.claim([], OFFICIAL)
  assert.ok(spec?.work && 'proxy' in spec.work && spec.work.proxy?.address)
  assert.deepEqual([spec.inputs, await b.fetched(spec, b.order)], [[], 404])
  assert.match(spec.prompt, /because this work uses the AI account of another computer\./)
})

test('a build without pictures says nothing about them', async () => {
  const plain = await setupBuilds()
  await plain.press('one')
  const [spec] = await plain.desk.claim([], OFFICIAL)
  assert.deepEqual([spec?.inputs, spec?.signIn?.official], [[], undefined])
  assert.doesNotMatch(spec?.prompt ?? '', /hold pictures/)
})
