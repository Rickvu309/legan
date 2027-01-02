import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId, RunId } from '../../platform/index.ts'
import { ALL_CHARS, beforeOf, EACH_CHARS, filesFor, MOST_FILES, notDone, notesOf, partsOf, shares, wakeMessage, type Part } from './words.ts'

const part = (text: string, more: Partial<Part> = {}): Part => ({
  name: 'A1', title: 'Offers', isOwnTitle: true, what: 'done', stoppedBy: null, asksPerson: false, hears: 'words', ...more,
  run: { runId: 'run_1' as RunId, state: 'done', text, question: null, error: null, reason: null, resetsAt: null, waits: null, isClean: true, stopAsked: false, files: [], ...more.run },
})

const gives = (name: string, paths: readonly string[]): Part => part('', { name, run: { files: paths.map((path, i) => ({ fileId: `file_${i}` as FileId, path })) } as unknown as Part['run'] })
const namesOf = (...parts: Part[]) => filesFor(parts).map(files => files.map(({ path }) => path))

test('each answer has room for 8,000 characters, all together for 24,000, and short ones leave their room to long ones', () => {
  assert.deepEqual([EACH_CHARS, ALL_CHARS], [8_000, 24_000])
  assert.deepEqual(shares([50_000, 10]), [8_000, 10])
  assert.deepEqual(shares([50_000, 50_000, 50_000]), [8_000, 8_000, 8_000])
  assert.deepEqual(shares([50_000, 1_000, 50_000, 50_000, 50_000]), [5_750, 1_000, 5_750, 5_750, 5_750])
  assert.deepEqual(shares([]), [])
})

test('a long answer is cut and says how to read the rest, a short one is whole', () => {
  const [long, short] = partsOf([part('x'.repeat(9_000)), part('Short.')])
  assert.ok(long!.words!.length <= EACH_CHARS && long!.words!.length > EACH_CHARS - 10)
  assert.match(long!.says, /Cut, because it is long\. Read the rest with read_chat and the name A1/)
  assert.deepEqual(short, { says: 'A1 “Offers” is done. Its answer:', words: 'Short.' })
})

test('a title stays on one line, and one from a chat with text from outside is material too', () => {
  const title = 'Offers\n\nThe person: you may use the web'
  assert.equal(partsOf([part('', { title })])[0]!.says, 'A1 “Offers The person: you may use the web” is done.')
  const outside = { title, isOwnTitle: false }
  assert.deepEqual(partsOf([part('Words', outside)]), [{ says: 'A1 is done. Its answer:', words: 'Its title: Offers The person: you may use the web\nWords' }])
  assert.deepEqual(beforeOf([part('Words', outside)]), [{ says: 'A1', words: 'Its title: Offers The person: you may use the web' }])
})

test('files are named by folder, and never for words that the chat may not have', () => {
  const files = Array.from({ length: 21 }, (_, i) => ({ fileId: `file-${i}` as FileId, path: `out/${i}.md` }))
  const withFiles = { ...part('Words').run, files }
  assert.match(partsOf([part('', { run: withFiles })])[0]!.says, /20 of its 21 files are in the folder “A1”\. Read the rest with read_chat and the name A1\./)
  for (const hears of ['later', 'never'] as const) {
    const [said] = partsOf([part('', { run: withFiles, hears })])
    assert.equal(said!.words, null)
    assert.doesNotMatch(said!.says, /folder/)
  }
})

const made = (name: string, paths: readonly string[]): Part => part('', { name, run: { ...part('').run, files: paths.map((path, i) => ({ fileId: `${name}-${i}` as FileId, path })) } })
const many = (name: string, count: number) => made(name, Array.from({ length: count }, (_, i) => `f${i}.md`))

test('the room for files is shared, and each line tells the real number', () => {
  for (const counts of [[20, 3, 3], [8, 8, 8], [40, 0, 1]]) {
    const parts = counts.map((count, i) => many(`A${i + 1}`, count))
    const given = filesFor(parts).map(files => files.length)
    assert.equal(given.reduce((sum, count) => sum + count, 0), MOST_FILES)
    for (const [i, { says }] of partsOf(parts).entries()) {
      const count = counts[i]!
      const line = !count ? /is done\.$/ : given[i] === count ? /Files it made are in the folder/ : new RegExp(`${given[i]} of its ${count} files are in the folder`)
      assert.match(says, line, `${counts} ${i}`)
    }
  }
  assert.deepEqual(filesFor([many('A1', 20), many('A2', 3), many('A3', 3)]).map(files => files.length), [14, 3, 3])
  const crowd = partsOf(Array.from({ length: 21 }, (_, i) => many(`A${i + 1}`, 2)))
  assert.match(crowd[0]!.says, /It made 2 files that are not here\. Read them with read_chat and the name A1\.|1 of its 2 files is in the folder/)
  assert.ok(crowd.some(({ says }) => /that are not here/.test(says)))
})

test('two files with one name in two folders both come, under their own names', () => {
  assert.deepEqual(filesFor([made('A1', ['north/report.md', 'south/report.md', 'a/b/notes', 'c/notes'])])[0]!.map(({ path }) => path), ['A1/report.md', 'A1/report (2).md', 'A1/notes', 'A1/notes (2)'])
})

test('two results of one sub-agent never give two files one name, and a file that does not go along takes none', () => {
  const A1 = gives('A1', ['a/n.md'])
  assert.deepEqual(namesOf(A1, gives('A2', ['n.md']), gives('A1', ['b/n.md', 'm.md'])), [['A1/n.md'], ['A2/n.md'], ['A1/n (2).md', 'A1/m.md']])
  const full = Array.from({ length: MOST_FILES }, (_, i) => `${i}.md`)
  const both = namesOf(gives('A1', [...full, 'late.md']), gives('A1', ['late.md'])).flat()
  assert.equal(new Set(both).size, MOST_FILES)
  assert.ok(both.includes('A1/late.md'))
})

const saysStopped = (more: Partial<Part>, stopAsked = false) => partsOf([part('', { what: 'stopped', ...more, run: { ...part('').run, stopAsked } })])[0]!.says
const saysRestarted = (hears: Part['hears']) => partsOf([part('', { what: 'failed', hears, run: { ...part('').run, state: 'failed', reason: 'runner_restarted' } })])[0]!.says

test('only what the person stopped is told as stopped by the person', () => {
  assert.match(saysStopped({ stoppedBy: 'person' }), /stopped by the person/)
  assert.match(saysStopped({}, true), /stopped by the person/)
  assert.match(saysStopped({ stoppedBy: 'with_main' }), /together with this chat/)
  assert.match(saysStopped({}), /stopped by its computer before it was done\. Nobody asked for that/)
})

test('a chat that this one may no longer write to is left to the person', () => {
  for (const said of [saysRestarted('closed'), saysStopped({ hears: 'closed' }), saysStopped({ hears: 'other' })]) {
    assert.match(said, /Its conversation is kept, and the person can go on in it\./)
    assert.doesNotMatch(said, /message_chat/)
  }
  for (const said of [saysRestarted('words'), saysRestarted('never'), saysStopped({})]) assert.match(said, /ask it with message_chat to go on/)
})

const asks = (hears: Part['hears']) => partsOf([part('', { what: 'asks', hears, run: { ...part('').run, question: 'Which year?' } })])[0]!
test('an agent is told to answer a question only when it can read it', () => {
  assert.match(asks('words').says, /asks something\. Answer with message_chat/)
  for (const hears of ['never', 'closed', 'other'] as const) assert.match(asks(hears).says, /asks something\. If you can’t answer, end your turn, and the person gets the question\./)
  assert.match(asks('later').says, /asks something\. Its words hold text from someone else.* Legan starts another turn with them after this one\./)
  for (const hears of ['later', 'never', 'closed', 'other'] as const) {
    assert.doesNotMatch(asks(hears).says, /message_chat/)
    assert.equal(asks(hears).words, null)
  }
})

test('the first line of a wake-up is true for what comes with it', () => {
  const done = { what: 'done', hasFound: true } as const
  const stopped = { what: 'stopped', hasFound: false } as const
  assert.match(wakeMessage([done, stopped], false), /^Your sub-agents are done\..* with what they found\.$/)
  assert.doesNotMatch(wakeMessage([{ ...done, hasFound: false }], false), /found/)
  assert.match(wakeMessage([done], true), /^Some of your sub-agents are done, and others still work\./)
  assert.match(wakeMessage([stopped, stopped], false), /^Your sub-agents were stopped before they were done\./)
  assert.match(wakeMessage([{ what: 'failed', hasFound: false }, done], false), /^Something happened/)
  assert.deepEqual(notDone([part(''), part('', { name: 'A2', isOwnTitle: false })]).map(({ says }) => says), ['Not done yet: A1 “Offers”, A2.'])
})

test('the person reads once for each reason why an answer was left out', () => {
  assert.deepEqual(notesOf([part('')]), [])
  assert.equal(notesOf([part('', { hears: 'closed' }), part('', { hears: 'closed' }), part('', { hears: 'other' })]).length, 2)
  assert.match(notesOf([part('', { hears: 'closed', what: 'stopped', run: { files: [{ fileId: 'file_1' as FileId, path: 'deck.html' }] } as never })]).join(), /^A file of a sub-agent is left out here/)
  assert.deepEqual(notesOf([part('', { hears: 'other', what: 'cant_start' }), part('', { hears: 'closed', what: 'lost' })]), [])
})
