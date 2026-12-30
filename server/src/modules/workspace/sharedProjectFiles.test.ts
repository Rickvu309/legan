import { historyFixture } from './testing/historyFixture.ts'
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Tx } from '../../platform/index.ts'
import { LIMITS } from './limits.ts'
import { syncRead } from './read.ts'
import { writers } from './testing/writers.ts'

type Data = Record<string, unknown>
type File = Data & { id: string }

const file = (id: string, more: Data = {}): File => ({ id, fileId: id, name: `${id}.docx`, kind: 'docx', size: 100, addedAt: '2026-12-01', addedBy: 'me', usedByLegan: true, text: 'ok', lineCount: 12, truncated: false, excerpt: [`First line of ${id}`, 'Second line'], ...more })
const FILES = [file('brief'), file('budget'), file('notes', { text: 'none', lineCount: 0 })]
const withoutIds = (text: string, people: readonly string[]) => people.reduce((next, id, at) => next.replaceAll(id, `person ${at}`), text)
const switchedOff = (files: File[]) => files.map(one => (one.id === 'brief' ? { ...one, usedByLegan: false } : one))
const withoutText = ({ text: _text, excerpt: _excerpt, ...rest }: File) => rest

async function setup(t: TestContext, by: 'owner' | 'admin' | 'member' = 'owner') {
  const s = await writers(t)
  const writer = s.readerOf(s[by])
  await s.put('projects', 'p', { id: 'p', name: 'Launch', team: null, members: [s.owner, s.admin, s.member], files: FILES })
  const read = async () => {
    const snapshot = await syncRead(s.db, s.people, writer).snapshot()
    return snapshot?.value.records.find(one => one.collection === 'projects' && one.id === 'p')?.data ?? assert.fail()
  }
  const save = async (...change: Parameters<typeof s.one> extends [unknown, ...infer Rest] ? Rest : never) => (await s.records.mutateInParts(writer, s.mutations([change])))?.[0] ?? assert.fail()
  const files = async () => (await s.stored('p', 'projects'))?.data?.['files']
  const project = await read()
  assert.deepEqual(project['files'], FILES.map(withoutText))
  const saveFrom = (from: readonly File[], to: readonly File[]) => save('patch', 'projects', 'p', { files: to }, { from: { files: from } })
  return { ...s, project, listed: project['files'] as File[], save, saveFrom, files }
}

test('an ordinary save of a project’s file list by an owner beside other people goes through, and every file keeps its text', async t => {
  const s = await setup(t)
  const answer = await s.saveFrom(s.listed, switchedOff(s.listed))
  assert.equal(answer.status, 'applied')
  assert.deepEqual(await s.files(), switchedOff(FILES))
})

test('a whole project put back by an owner beside other people keeps the text of its files', async t => {
  const s = await setup(t)
  const answer = await s.save('put', 'projects', 'p', { ...s.project, name: 'Second launch' })
  assert.equal(answer.status, 'applied')
  assert.equal((await s.stored('p', 'projects'))?.data?.['name'], 'Second launch')
  assert.deepEqual(await s.files(), FILES)
})

test('a file taken off the list goes, and a file added to it comes with its own text', async t => {
  const s = await setup(t)
  const added = file('added', { text: 'waiting', excerpt: undefined })
  const next = [added, ...s.listed.filter(one => one.id !== 'budget')]
  assert.equal((await s.saveFrom(s.listed, next)).status, 'applied')
  const { excerpt: _none, ...waiting } = added
  assert.deepEqual(await s.files(), [waiting, ...FILES.filter(one => one.id !== 'budget')])
  assert.equal((await s.save('put', 'projects', 'p', { ...s.project, files: [] })).status, 'applied')
  assert.deepEqual(await s.files(), [])
})

test('a text that comes with the list is written, and another file under an old entry gets no text of the one before', async t => {
  const s = await setup(t)
  const [brief, budget, notes] = s.listed
  const next = [{ ...brief, text: 'waiting', excerpt: ['New first line'] }, { ...budget, fileId: 'other' }, notes] as File[]
  assert.equal((await s.saveFrom(s.listed, next)).status, 'applied')
  assert.deepEqual(await s.files(), [{ ...FILES[0], text: 'waiting', excerpt: ['New first line'] }, { ...budget, fileId: 'other' }, FILES[2]])
})

test('a save from an older list is a conflict, and a text its reader did not get is not compared', async t => {
  const s = await setup(t)
  const theirs = s.listed.toReversed()
  assert.equal((await s.saveFrom(s.listed, theirs)).status, 'applied')
  const now = await s.files()
  assert.deepEqual(now, FILES.toReversed())
  assert.equal((await s.saveFrom(s.listed, switchedOff(s.listed))).status, 'conflict')
  assert.deepEqual(await s.files(), now)
  assert.equal((await s.saveFrom(theirs.map(one => ({ ...one, text: 'waiting' })), switchedOff(theirs))).status, 'applied')
  assert.deepEqual(await s.files(), switchedOff(FILES).toReversed())
})

test('a list that its page did not change is not written over a newer one', async t => {
  const s = await setup(t)
  const newer = switchedOff(s.listed).filter(one => one.id !== 'notes')
  assert.equal((await s.saveFrom(s.listed, newer)).status, 'applied')
  assert.equal((await s.save('patch', 'projects', 'p', { name: 'Second launch', files: s.listed }, { from: { name: 'Launch', files: s.listed } })).status, 'applied')
  assert.equal((await s.stored('p', 'projects'))?.data?.['name'], 'Second launch')
  assert.deepEqual(await s.files(), switchedOff(FILES).filter(one => one.id !== 'notes'))
})

test('a deleted project made again from what its reader got keeps the text of its files', async t => {
  const s = await setup(t)
  assert.equal((await s.save('delete', 'projects', 'p')).status, 'applied')
  assert.equal((await s.save('put', 'projects', 'p', s.project)).status, 'applied')
  assert.deepEqual(await s.files(), FILES)
})

test('no answer to a save of the files tells a text its reader did not get', async t => {
  const s = await setup(t)
  const same = { mutationId: 'twice' }
  const next = switchedOff(s.listed)
  const answers = [
    await s.save('patch', 'projects', 'p', { files: next }, { ...same, from: { files: s.listed } }),
    await s.save('patch', 'projects', 'p', { files: next }, { ...same, from: { files: s.listed } }),
    await s.saveFrom(s.listed, s.listed.toReversed()),
    await s.save('put', 'projects', 'p', { ...s.project }, { baseRev: 1 }),
    await s.save('put', 'projects', 'p', { ...s.project }),
  ]
  assert.deepEqual(answers.map(({ status }) => status), ['applied', 'duplicate', 'conflict', 'conflict', 'applied'])
  for (const answer of answers) {
    const { record } = answer.status === 'duplicate' ? answer.first : answer
    const files = record?.data?.['files']
    assert.ok(Array.isArray(files) && files.length === FILES.length)
    assert.doesNotMatch(JSON.stringify(answer), /"text"|"excerpt"|First line/)
  }
  assert.deepEqual(await s.files(), FILES)
})

test('one person alone takes the text of a file away with a whole project, as before', async t => {
  const s = await writers(t, { together: false })
  const alone = s.readerOf(s.owner)
  await s.records.mutateInParts(alone, s.mutations([['put', 'projects', 'p', { id: 'p', name: 'Launch', files: FILES }]]))
  const bare = FILES.map(withoutText)
  const [late, whole] = await s.records.mutateInParts(alone, s.mutations([['patch', 'projects', 'p', { files: switchedOff(bare) }, { from: { files: bare } }], ['put', 'projects', 'p', { id: 'p', name: 'Launch', files: bare }]])) ?? []
  assert.deepEqual([late?.status, whole?.status], ['conflict', 'applied'])
  assert.deepEqual((await s.stored('p', 'projects'))?.data?.['files'], bare)
})

async function takenOff(t: TestContext, id = 'budget') {
  const s = await setup(t)
  const less = s.listed.filter(one => one.id !== id)
  assert.equal((await s.saveFrom(s.listed, less)).status, 'applied')
  const back = (list: readonly File[] = s.listed) => s.saveFrom(less, list)
  const changeHistory = (set: string) => historyFixture(s.db, `update workspace_changes set data = ${set} where account_id = $1 and collection = 'projects' and id = 'p'`, [s.owner])
  return { ...s, less, back, changeHistory }
}

const bareAt = (id: string) => FILES.map(one => (one.id === id ? withoutText(one) : one))

test('a file taken off the list and put back has its text again', async t => {
  const s = await takenOff(t)
  const answer = await s.back()
  assert.equal(answer.status, 'applied')
  assert.deepEqual(await s.files(), FILES)
  assert.doesNotMatch(JSON.stringify(answer), /"text"|"excerpt"|First line/)
})

test('a file taken off and put back within one request has its text again', async t => {
  const s = await setup(t)
  const less = s.listed.filter(one => one.id !== 'budget')
  const newer = { ...s.listed[1], text: 'waiting', excerpt: ['Newer line'] } as File
  const answers = await s.records.mutateInParts(s.readerOf(s.owner), s.mutations([
    ['patch', 'projects', 'p', { files: s.listed.map(one => (one.id === 'budget' ? newer : one)) }, { from: { files: s.listed } }],
    ['patch', 'projects', 'p', { files: less }],
    ['patch', 'projects', 'p', { files: s.listed }, { from: { files: less } }],
  ]))
  assert.deepEqual(answers?.map(({ status }) => status), ['applied', 'applied', 'applied'])
  assert.deepEqual(await s.files(), FILES.map(one => (one.id === 'budget' ? newer : one)))
})

test('a file put back takes the newest text it had, and a text that comes with it is written', async t => {
  const s = await takenOff(t)
  const own = s.listed.map(one => (one.id === 'budget' ? { ...one, text: 'ok', excerpt: ['Second text'] } : one))
  assert.equal((await s.back(own)).status, 'applied')
  assert.equal((await s.saveFrom(s.listed, s.less)).status, 'applied')
  assert.equal((await s.back()).status, 'applied')
  assert.deepEqual(await s.files(), FILES.map(one => (one.id === 'budget' ? { ...one, excerpt: ['Second text'] } : one)))
})

test('an entry with the id of a file taken off and another fileId gets no text', async t => {
  const s = await takenOff(t)
  assert.equal((await s.back(s.listed.map(one => (one.id === 'budget' ? { ...one, fileId: 'other' } : one)))).status, 'applied')
  assert.deepEqual(await s.files(), bareAt('budget').map(one => (one.id === 'budget' ? { ...one, fileId: 'other' } : one)))
  const other = s.listed.map(one => (one.id === 'budget' ? { ...one, fileId: 'other', text: 'ok', excerpt: ['Of the other file'] } : one))
  for (const list of [other, s.less, s.listed]) assert.equal((await s.save('patch', 'projects', 'p', { files: list })).status, 'applied')
  assert.deepEqual(await s.files(), FILES)
})

test('a file gets no text from another project that holds it, nor from its name', async t => {
  const s = await setup(t)
  await s.put('projects', 'q', { id: 'q', name: 'Other', team: null, members: [s.owner], files: [] })
  const listed = [...s.listed, { ...withoutText(FILES[0]!), id: 'copy', fileId: 'copy' }]
  assert.equal((await s.save('patch', 'projects', 'q', { files: listed }, { from: { files: [] } })).status, 'applied')
  assert.deepEqual((await s.stored('q', 'projects'))?.data?.['files'], listed)
})

for (const [name, set] of [['is gone', 'null'], ['holds the file without a text', `jsonb_set(data, '{files}', (select coalesce(jsonb_agg(one - 'text' - 'excerpt'), '[]') from jsonb_array_elements(data -> 'files') one))`]] as const) {
  test(`a file is put back without a text when the history ${name}`, async t => {
    const s = await takenOff(t)
    await s.changeHistory(set)
    assert.equal((await s.back()).status, 'applied')
    assert.deepEqual(await s.files(), bareAt('budget'))
  })
}

test('a file put back is answered alike with a text in the history and without one', async t => {
  const answers: string[] = []
  for (const set of ['data', 'null']) {
    const s = await takenOff(t)
    await s.changeHistory(set)
    const { mutationId: _id, ...answer } = await s.back()
    answers.push(withoutIds(JSON.stringify(answer), [s.owner, s.admin, s.member]))
  }
  assert.equal(answers[0], answers[1])
})

test('a file whose text no longer fits into the project is put back without it', async t => {
  const usual = { ...LIMITS }
  t.after(() => void Object.assign(LIMITS, usual))
  const s = await setup(t)
  const long = s.listed.map(one => (one.id === 'budget' ? { ...one, excerpt: ['x'.repeat(3_000)] } : one))
  assert.equal((await s.saveFrom(s.listed, long)).status, 'applied')
  const less = s.listed.filter(one => one.id !== 'budget')
  assert.equal((await s.saveFrom(s.listed, less)).status, 'applied')
  Object.assign(LIMITS, { recordBytes: 2_500 })
  assert.equal((await s.saveFrom(less, s.listed)).status, 'applied')
  assert.deepEqual(await s.files(), bareAt('budget'))
})

test('the history of the files is read only for a file that comes back without its text, and only for a person who may write the project', async t => {
  const s = await takenOff(t)
  const asked: string[] = []
  const measured = (tx: Tx): Tx => ({ ...tx, query: ((text: string, values?: unknown[]) => {
    if (/from workspace_changes/.test(text) && /'files'/.test(text)) asked.push(text)
    return tx.query(text, values)
  }) as Tx['query'] })
  const send = async (who: typeof s.owner, ...change: Parameters<typeof s.save>) => {
    asked.length = 0
    const [answer] = await s.db.tx(tx => s.records.mutate(s.readerOf(who), 'browser', s.mutations([change]), { tx: measured(tx) }))
    return [answer?.status, asked.length]
  }
  const added = file('added', { text: 'waiting' })
  assert.deepEqual(await send(s.owner, 'patch', 'projects', 'p', { name: 'Second launch' }), ['applied', 0])
  assert.deepEqual(await send(s.owner, 'patch', 'projects', 'p', { files: switchedOff(s.less) }, { from: { files: s.less } }), ['applied', 0])
  assert.deepEqual(await send(s.owner, 'patch', 'projects', 'p', { files: [added, ...s.less] }, { from: { files: switchedOff(s.less) } }), ['applied', 0])
  for (const who of [s.colleague, s.guest, s.stranger]) assert.deepEqual(await send(who, 'patch', 'projects', 'p', { files: s.listed }), ['refused', 0])
  assert.deepEqual(await send(s.owner, 'patch', 'projects', 'p', { files: s.listed }), ['applied', 1])
  assert.deepEqual(await send(s.owner, 'patch', 'projects', 'p', { files: switchedOff(s.listed) }), ['applied', 0])
  const plain = withoutText(file('plain'))
  assert.deepEqual(await send(s.owner, 'patch', 'projects', 'p', { files: [plain, ...s.listed] }), ['applied', 1])
  assert.deepEqual(await send(s.owner, 'patch', 'projects', 'p', { files: [plain, ...switchedOff(s.listed)] }), ['applied', 0])
})

for (const by of ['admin', 'member'] as const) {
  test(`the files of a project keep their text through every save of the ${by} who writes it`, async t => {
    const s = await setup(t, by)
    assert.equal((await s.saveFrom(s.listed, switchedOff(s.listed))).status, 'applied')
    assert.deepEqual(await s.files(), switchedOff(FILES))
    assert.equal((await s.save('put', 'projects', 'p', { ...s.project, name: 'Second launch' })).status, 'applied')
    assert.deepEqual(await s.files(), FILES)
    const less = s.listed.filter(one => one.id !== 'budget')
    assert.equal((await s.saveFrom(s.listed, less)).status, 'applied')
    const back = await s.saveFrom(less, s.listed)
    assert.equal(back.status, 'applied')
    assert.deepEqual(await s.files(), FILES)
    assert.doesNotMatch(JSON.stringify(back), /"text"|"excerpt"|First line/)
  })
}

const GUESSES = [FILES, FILES.map(one => ({ ...one, text: 'waiting', excerpt: ['Another line'] }))] as const
for (const by of ['owner', 'admin', 'member'] as const) {
  test(`a text the ${by} did not get is answered alike whether what they send holds it or another one`, async t => {
    type Save = Parameters<Awaited<ReturnType<typeof setup>>['save']>
    type Way = (guess: readonly File[], listed: readonly File[], project: Data) => Save
    const ways: Record<string, readonly [status: string, change: Way]> = {
      'as the start': ['applied', (guess, listed) => ['patch', 'projects', 'p', { files: switchedOff([...listed]) }, { from: { files: guess } }]],
      'as the start of the same list': ['applied', (guess, listed) => ['patch', 'projects', 'p', { files: listed }, { from: { files: guess } }]],
      'as an older start of the same list': ['applied', (guess, listed) => ['patch', 'projects', 'p', { files: listed }, { from: { files: guess.toReversed() } }]],
      'as an older start of another list': ['conflict', (guess, listed) => ['patch', 'projects', 'p', { files: switchedOff([...listed]) }, { from: { files: guess.toReversed() } }]],
      'as a long start': ['conflict', (guess, listed) => ['patch', 'projects', 'p', { files: switchedOff([...listed]) }, { from: {}, fromLong: { files: JSON.stringify(guess) } }]],
      'as the start of a change of the name': ['applied', guess => ['patch', 'projects', 'p', { name: 'Renamed' }, { from: { name: 'Launch', files: guess } }]],
      'as the list': ['applied', (guess, listed) => ['patch', 'projects', 'p', { files: guess }, { from: { files: listed } }]],
      'as the list over an older one': ['conflict', (guess, listed) => ['patch', 'projects', 'p', { files: guess }, { from: { files: listed.toReversed() } }]],
      'as both': ['applied', guess => ['patch', 'projects', 'p', { files: guess }, { from: { files: guess } }]],
      'as both over an older list': ['conflict', guess => ['patch', 'projects', 'p', { files: guess }, { from: { files: guess.toReversed() } }]],
      'in a whole project': ['applied', (guess, _listed, project) => ['put', 'projects', 'p', { ...project, files: guess }]],
      'as the start of a whole project': ['applied', (guess, _listed, project) => ['put', 'projects', 'p', project, { from: { files: guess } }]],
      'with an old number': ['conflict', guess => ['patch', 'projects', 'p', { files: guess }, { baseRev: 9, from: { files: guess } }]],
    }
    const answers = await Promise.all(GUESSES.map(async guess => {
      const s = await setup(t, by)
      const told: [string, string][] = []
      for (const [way, [status, change]] of Object.entries(ways)) {
        await s.put('projects', 'p', { id: 'p', name: 'Launch', team: null, members: [s.owner, s.admin, s.member], files: FILES })
        const { mutationId: _id, ...answer } = await s.save(...change(guess, s.listed, s.project))
        assert.deepEqual([way, answer.status], [way, status])
        assert.doesNotMatch(JSON.stringify(answer), /"text"|"excerpt"|First line|Another line/)
        told.push([way, withoutIds(JSON.stringify(answer), [s.owner, s.admin, s.member])])
      }
      return told
    }))
    assert.deepEqual(answers[0], answers[1])
  })
}

test('a person who may not write the files is answered alike whether what they send holds the stored text or another one', async t => {
  const s = await setup(t)
  const told: unknown[][] = []
  for (const guess of GUESSES) {
    const answers = await s.send(s.colleague, ['patch', 'projects', 'p', { files: guess }], ['patch', 'projects', 'p', { files: guess }, { from: { files: guess } }], ['put', 'projects', 'p', { ...s.project, files: guess }])
    assert.deepEqual(answers.map(answer => 'reason' in answer && answer.reason), ['forbidden', 'forbidden', 'forbidden'])
    told.push(answers.map(({ mutationId: _id, ...answer }) => answer))
  }
  assert.deepEqual(told[0], told[1])
  assert.doesNotMatch(JSON.stringify(told), /"text"|"excerpt"|First line/)
  assert.deepEqual(await s.files(), FILES)
})

test('a save that is too large is answered with the fixed limit alone, however long the text its writer did not get', async t => {
  const usual = { ...LIMITS }
  t.after(() => void Object.assign(LIMITS, usual))
  const told: string[] = []
  for (const length of [900, 1_400]) {
    Object.assign(LIMITS, usual)
    const s = await setup(t, 'member')
    await s.put('projects', 'p', { id: 'p', name: 'Launch', team: null, members: [s.owner, s.admin, s.member], files: [file('brief', { excerpt: ['y'.repeat(length)] })] })
    Object.assign(LIMITS, { recordBytes: 3_500 })
    const { mutationId: _id, ...answer } = await s.save('patch', 'projects', 'p', { summary: 'x'.repeat(4_000) })
    assert.deepEqual([answer.status, 'reason' in answer && answer.reason, 'message' in answer && answer.message], ['refused', 'too_large', `A record's data may be at most ${usual.recordBytes} bytes.`])
    const text = withoutIds(JSON.stringify(answer), [s.owner, s.admin, s.member])
    assert.doesNotMatch(text, /"text"|"excerpt"|yyy/)
    told.push(text)
  }
  assert.equal(told[0], told[1])
})
