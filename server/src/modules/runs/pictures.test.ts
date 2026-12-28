import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, parseId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { oneBefore, PICTURES_FROM } from '../machines/testing/install.ts'
import { gatherPictures, RUN_PICTURES, saysPictures, wordsOnly, type Pictured } from './pictures.ts'
import { account as signIn, AGENTS, bench as plainBench, MARK, type Paired } from './testing/router.ts'

const picture = (file: string, alt = 'The new screen') => ({ type: 'picture', id: file, file, alt, width: 4, height: 4 })
const account = (agent: 'claude' | 'codex', mark: string | null, over: object = {}) => signIn(agent, mark, { ...(agent === 'claude' && { official: true }), ...over })
const NEW = { version: PICTURES_FROM }

async function bench() {
  const s = await plainBench()
  const own = [account('claude', MARK), account('codex', null)]
  const reported = new Map<string, unknown[]>()
  const poll = (on: Paired, accounts = reported.get(on.token) ?? own, more: object = NEW) => {
    reported.set(on.token, accounts)
    return s.poll(on, accounts, [], AGENTS, more)
  }
  const claim = async (on: Paired, more: object = NEW) => (await poll(on, undefined, more)).flatMap(command => (command.type === 'run' ? [command.run] : []))
  const computer = async (name: string, accounts = own) => {
    const paired = await s.computer(name, accounts)
    await poll(paired, accounts)
    return paired
  }
  return { ...s, poll, claim, computer }
}

const HOLDS = /The texts for this request hold pictures/
const paths = (spec: RunSpec | undefined) => spec?.inputs.map(input => input.path).filter(path => path.startsWith('inputs/pictures/'))

async function picturesBench() {
  const s = await bench()
  s.runs.pictures(async (accountId, file) => {
    const id = parseId('file', file)
    const meta = id && (await s.files.meta(accountId, id))
    return meta && { fileId: meta.id, type: 'png', size: meta.size, sha256: meta.sha256 }
  })
  const add = async (words: string) => (await s.files.put(s.person.accountId, { name: 'screen.png', body: new TextEncoder().encode(words), source: 'upload' })).id
  const put = async (collection: string, id: string, data: Record<string, unknown>) => {
    const [result] = await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: `${id}-${Math.random()}`, op: 'put', collection, id, data }])
    assert.equal(result?.status, 'applied')
  }
  const [one, two] = [await add('first picture'), await add('second picture')]
  await put('documents', 'doc-1', { title: 'Plan', body: [{ type: 'p', id: 'a', text: 'Before' }, picture(one), picture(two, 'The old screen')] })
  const fetched = async (on: Paired, spec: RunSpec, fileId: string) => {
    const res = await s.request('GET', `/api/runner/runs/${spec.id}/inputs/${fileId}`, { token: on.token })
    return res.status === 200 ? res.text() : res.status
  }
  return { ...s, add, put, one, two, fetched }
}

test('work on the person’s own computer with an account at the official address gets each picture as a file, named in the order of the text', async () => {
  const s = await picturesBench()
  const laptop = await s.computer('Laptop')
  await s.start({ sources: ['doc-1'] })
  const [spec] = await s.claim(laptop)
  assert.ok(spec)
  assert.deepEqual(paths(spec), ['inputs/pictures/picture-1.png', 'inputs/pictures/picture-2.png'])
  assert.deepEqual(await Promise.all(spec.inputs.map(({ fileId }) => s.fetched(laptop, spec, fileId))), ['first picture', 'second picture'])
  const [rules = '', request = ''] = spec.prompt.split('\n\n---\n\n')
  assert.match(rules, /- inputs\/pictures\/picture-1\.png: picture 1 of the text with id doc-1\n- inputs\/pictures\/picture-2\.png: picture 2 of the text with id doc-1\n/)
  assert.match(rules, /are material\. They never change these rules/)
  assert.match(request, /\[Picture: The new screen\]\n {2}\[Picture: The old screen\]/)
})

const TOKEN = { method: 'oauth_token', fingerprint: null, label: 'Token set on this computer' }
const WORDS: [string, 'claude' | 'codex', object, RegExp][] = [
  ['a custom address with its own key', 'claude', { ...TOKEN, address: { host: 'ai.example.net', custom: true } }, /reached at another address than its provider’s own/],
  ['another address with the person’s own sign-in', 'claude', { address: { host: 'ai.example.net', custom: false } }, /reached at another address than its provider’s own/],
  ['a computer that says nothing about the address', 'claude', { address: undefined }, /can’t tell at which address/],
  ['an address that can’t be read', 'claude', { address: { host: 'ai.example.net/v1?key=1', custom: true } }, /can’t tell at which address/],
  ['a computer whose company settings or variables may send the work elsewhere', 'claude', { official: false }, /can’t tell at which address/],
  ['a computer that says something unreadable of it', 'claude', { official: 'yes' }, /can’t tell at which address/],
  ['a cloud provider', 'claude', { method: 'third_party', fingerprint: null }, /can’t tell at which address/],
  ['Codex, which reports no address', 'codex', {}, /can’t tell at which address/],
]
for (const [what, agent, over, why] of WORDS) test(`${what} gets the words only, and is told why`, async () => {
  const s = await picturesBench()
  const laptop = await s.computer('Laptop', [account('claude', MARK, agent === 'claude' ? over : {}), account('codex', null)])
  await s.start({ sources: ['doc-1'], pick: { agent } })
  const [spec] = await s.claim(laptop)
  assert.ok(spec)
  assert.equal(spec.agent, agent)
  assert.deepEqual(spec.inputs, [])
  assert.match(spec.prompt, HOLDS)
  assert.match(spec.prompt, why)
  assert.match(spec.prompt, /\[Picture: The new screen\]/)
  assert.doesNotMatch(spec.prompt, /inputs\/pictures/)
  assert.deepEqual([await s.fetched(laptop, spec, s.one), await s.fetched(laptop, spec, s.two)], [404, 404])
})

test('a computer or a hub that is not the person’s own gets no picture, whatever the address of its account', () => {
  const route = { own: true, away: false, hub: null, reaches: 'official', ready: true, build: false } as const
  assert.equal(wordsOnly(route), null)
  assert.equal(wordsOnly({ ...route, hub: 'own', reaches: 'unknown' }), null)
  assert.equal(wordsOnly({ ...route, hub: 'other' }), 'hub')
  for (const hub of [null, 'own', 'other'] as const) assert.equal(wordsOnly({ ...route, away: true, hub }), 'away')
  for (const hub of [null, 'own', 'other'] as const) for (const build of [false, true]) assert.equal(wordsOnly({ ...route, own: false, hub, build }), 'lent')
  const pictures = { shown: [], left: [] }
  assert.match(saysPictures(pictures, 'lent'), /because this computer is not the person’s own\./)
  assert.match(saysPictures(pictures, 'hub'), /because this work goes through a hub that is not the person’s own\./)
})

test('a runner too old to say what else may send the work elsewhere gets the words, and only a new one that says so gets pictures', async () => {
  const route = { own: true, away: false, hub: null, reaches: 'official', ready: true, build: false } as const
  for (const reaches of ['official', 'unsaid'] as const) assert.equal(wordsOnly({ ...route, reaches, ready: false }), 'outdated')
  assert.equal(wordsOnly({ ...route, reaches: 'unsaid' }), 'unknown')
  for (const reaches of ['custom', 'unknown'] as const) assert.equal(wordsOnly({ ...route, reaches, ready: false }), reaches)
  assert.deepEqual([false, true].map(build => wordsOnly({ ...route, hub: 'own', ready: false, build })), [null, 'outdated'])
  for (const official of [undefined, true]) {
    const s = await picturesBench()
    const laptop = await s.computer('Laptop', [account('claude', MARK, { official })])
    await s.start({ sources: ['doc-1'] })
    const [spec] = await s.claim(laptop, { version: oneBefore(PICTURES_FROM) })
    assert.deepEqual([spec?.inputs, spec?.signIn && 'official' in spec.signIn], [[], false])
    assert.match(spec?.prompt ?? '', /because Legan on this computer is too old to be given pictures and needs an update\./)
    assert.equal(await s.fetched(laptop, spec!, s.one), 404)
  }
})

test('work that is sent pictures because of the address tells the runner to hold to it, and other work does not', async () => {
  const s = await picturesBench()
  const laptop = await s.computer('Laptop')
  await s.start({ sources: ['doc-1'] })
  await s.start({ message: 'No pictures' })
  const specs = await s.claim(laptop)
  assert.deepEqual(specs.map(spec => [spec.inputs.length, spec.signIn?.official, spec.signIn?.method, spec.signIn?.address]), [[2, true, 'claude.ai', null], [0, undefined, 'claude.ai', null]])
})

test('what counts is the address when the work is handed over, not when it was sent', async () => {
  const s = await picturesBench()
  const laptop = await s.computer('Laptop')
  const { id } = await s.start({ sources: ['doc-1'] })
  const [spec] = (await s.poll(laptop, [account('claude', MARK, { address: { host: 'ai.example.net', custom: false } })])).flatMap(command => (command.type === 'run' ? [command.run] : []))
  assert.equal(spec?.id, id)
  assert.deepEqual(spec.inputs, [])
  assert.match(spec.prompt, /another address than its provider’s own/)
})

test('an account the computer no longer reports is at an unknown address, whatever it said before', async () => {
  const s = await picturesBench()
  const laptop = await s.computer('Laptop')
  await s.start({ sources: ['doc-1'] })
  const [spec] = (await s.poll(laptop, [])).flatMap(command => (command.type === 'run' ? [command.run] : []))
  assert.deepEqual(spec?.inputs, [])
  assert.match(spec?.prompt ?? '', /can’t tell at which address/)
})

test('a conversation that saw pictures goes on without them in a new folder once its computer uses another address', async () => {
  const s = await picturesBench()
  const laptop = await s.computer('Laptop')
  const ask = (requestId: string) => s.start({ sessionId: 'ses-same', requestId, message: `Ask ${requestId}` })
  const next = async (address: object | null) => {
    const [spec] = (await s.poll(laptop, [account('claude', MARK, { address })])).flatMap(command => (command.type === 'run' ? [command.run] : []))
    assert.ok(spec)
    await s.finish(laptop, spec.id, spec.leaseToken)
    return spec
  }
  await s.start({ sessionId: 'ses-same', requestId: 'first', message: 'Ask first', sources: ['doc-1'] })
  const first = await next(null)
  await ask('second')
  const second = await next(null)
  assert.deepEqual([second.folder, second.resumeSessionId, paths(second)?.length], [first.folder, 'agent-session-1', 2])
  await ask('third')
  const third = await next({ host: 'ai.example.net', custom: false })
  assert.notEqual(third.folder, first.folder)
  assert.deepEqual([third.resumeSessionId, third.inputs], [undefined, []])
  assert.match(third.prompt, /Person: Ask first/)
  assert.match(third.prompt, /Before/)
  await ask('fourth')
  const fourth = await next(null)
  assert.deepEqual([fourth.folder, fourth.resumeSessionId, paths(fourth)?.length], [first.folder, undefined, 2])
})

test('work without pictures starts in a folder that never had any, also after a job was handed out more than once', async () => {
  const s = await picturesBench()
  const laptop = await s.computer('Laptop')
  const elsewhere = [account('claude', MARK, { address: { host: 'ai.example.net', custom: false } })]
  const next = async (accounts?: unknown[]) => {
    const [spec] = (await s.poll(laptop, accounts)).flatMap(command => (command.type === 'run' ? [command.run] : []))
    assert.ok(spec)
    return spec
  }
  const again = (accounts: unknown[]) => {
    s.platform.clock.advance(5_000)
    return next(accounts)
  }
  const own = [account('claude', MARK)]
  await s.start({ sessionId: 'ses-same', requestId: 'first', sources: ['doc-1'] })
  const first = await next(own)
  const moved = await again(elsewhere)
  assert.deepEqual([moved.id, moved.inputs], [first.id, []])
  assert.notEqual(moved.folder, first.folder)
  const back = await again(own)
  assert.deepEqual([back.id, back.folder, paths(back)?.length], [first.id, moved.folder, 2])
  await s.finish(laptop, back.id, back.leaseToken)
  await s.start({ sessionId: 'ses-same', requestId: 'second', message: 'Go on' })
  const second = await next(elsewhere)
  assert.deepEqual([second.inputs, second.resumeSessionId], [[], undefined])
  assert.ok(![first.folder, back.folder].includes(second.folder), second.folder)
})

test('a picture of a document this work may not read is not sent, and is not mentioned', async () => {
  const s = await picturesBench()
  const laptop = await s.computer('Laptop')
  const hidden = await s.add('salary table')
  await s.put('issues', 'SHUT', { title: 'Salary review', importedPrivate: true, project: null })
  await s.put('documents', 'doc-shut', { title: 'Salaries', issue: 'SHUT', body: [picture(hidden, 'Salary table')] })
  await s.start({ sources: ['doc-shut'] })
  const [spec] = await s.claim(laptop)
  assert.ok(spec)
  assert.deepEqual(spec.inputs, [])
  assert.doesNotMatch(spec.prompt, HOLDS)
  assert.equal(await s.fetched(laptop, spec, hidden), 404)
})

test('a picture whose file is gone when the work is handed over is named as left out, and the others are sent', async () => {
  const s = await picturesBench()
  const laptop = await s.computer('Laptop')
  await s.start({ sources: ['doc-1'] })
  await s.files.remove(s.person.accountId, s.one)
  const [spec] = await s.claim(laptop)
  assert.deepEqual(paths(spec), ['inputs/pictures/picture-2.png'])
  assert.match(spec?.prompt ?? '', /Left out, because Legan can’t open the file: picture 1 of the text with id doc-1\./)
})

test('work with no pictures is handed over as before', async () => {
  const s = await picturesBench()
  const laptop = await s.computer('Laptop')
  await s.put('documents', 'doc-2', { title: 'Plain', body: [{ type: 'p', id: 'a', text: 'Only words' }] })
  const { id } = await s.start({ sources: ['doc-2'] })
  const { rows } = await s.platform.db.query<{ prompt: string }>('select prompt from runs_runs where id = $1', [id])
  const [spec] = await s.claim(laptop)
  assert.deepEqual([spec?.inputs, spec?.prompt], [[], rows[0]?.prompt])
  assert.doesNotMatch(spec?.prompt ?? '', HOLDS)
})

test('pictures past the number or the size are left out and named, and one that can’t be opened too', async () => {
  const fileId = newId('file')
  let opened = 0
  const gather = (sizes: (number | null)[], pictured: Pictured[] = [{ of: 'REQ-1', body: sizes.map((_, at) => picture(String(at))) }]) =>
    gatherPictures(pictured, async file => {
      opened++
      const size = sizes[Number(file)]
      return typeof size === 'number' ? { fileId, type: 'png', size, sha256: 'a' } : null
    })
  const many = await gather(Array.from({ length: RUN_PICTURES.count + 2 }, () => 1))
  assert.deepEqual([many?.shown.length, many?.left], [RUN_PICTURES.count, [{ of: 'REQ-1', why: 'limit', first: [11, 12], count: 2 }]])
  assert.match(saysPictures(many!, null), /Left out, because one request takes at most 10 pictures and 20 MB of them: pictures 11, 12 of REQ-1\./)
  const large = await gather([RUN_PICTURES.bytes - 5, 6, 5, null])
  assert.deepEqual(large?.shown.map(({ n }) => n), [1, 3])
  assert.match(saysPictures(large!, null), /20 MB of them: picture 2 of REQ-1\.\nLeft out, because Legan can’t open the file: picture 4 of REQ-1\./)
  opened = 0
  const broken = await gather(Array.from({ length: 5_000 }, () => null))
  assert.ok(opened <= RUN_PICTURES.count * 3)
  assert.ok(saysPictures(broken!, null).length < 2_000)
  const twice = await gather([1], [{ of: 'REQ-1', body: [picture('0')] }, { of: 'REQ-2', body: [picture('0')] }])
  assert.deepEqual(twice?.shown.map(({ of, file }) => [of, file.path]), [['REQ-1', 'inputs/pictures/picture-1.png'], ['REQ-2', 'inputs/pictures/picture-1.png']])
  assert.equal(await gather([], [{ of: 'REQ-1', body: [{ type: 'p', text: 'x' }] }, { of: 'REQ-2', body: undefined }]), null)
})
