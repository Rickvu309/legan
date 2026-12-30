import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId } from '../../platform/index.ts'
import { ALL_CHARS, beforeOf, EACH_CHARS, partsOf, shares, type Part } from './words.ts'

const part = (text: string, more: Partial<Part> = {}): Part => ({
  name: 'A1', title: 'Offers', isOwnTitle: true, what: 'done', stoppedBy: null, asksPerson: false, hears: 'words', ...more,
  run: { text, question: null, error: null, reason: null, resetsAt: null, waits: null, isClean: true, files: [], ...more.run },
})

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
  assert.match(partsOf([part('', { run: withFiles })])[0]!.says, /in the folder “A1”, only the first of them/)
  for (const hears of ['later', 'never'] as const) {
    const [said] = partsOf([part('', { run: withFiles, hears })])
    assert.equal(said!.words, null)
    assert.doesNotMatch(said!.says, /folder/)
  }
})
