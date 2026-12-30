import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DeviceStorage } from './device.ts'
import { unsavedIn } from './leave.ts'
import { removeMissing } from './removed.ts'

const ME = 'acct_1'
const list = { person: ME, workspaces: [] }

function device(saved: Record<string, unknown>, room = Infinity) {
  const box = new Map(Object.entries(saved).map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)]))
  const used = () => [...box.values()].reduce((sum, text) => sum + text.length, 0)
  const refuses = { now: (_key: string) => false }
  const storage: DeviceStorage = {
    get length() { return box.size },
    key: at => [...box.keys()][at] ?? null,
    getItem: key => box.get(key) ?? null,
    removeItem: key => { box.delete(key) },
    setItem(key, text) {
      if (refuses.now(key) || used() - (box.get(key)?.length ?? 0) + text.length > room) throw new Error('Full')
      box.set(key, text)
    },
  }
  return { box, storage, refuses, all: () => [...box.values()].join('\n'), words: () => [...box].filter(([key]) => key.startsWith('legan.unsent.')).map(([, text]) => text).sort() }
}

const unsent = (key: string) => key.startsWith('legan.unsent.')

test('a full device clears the text of others at once and keeps only the unsent words for the next start', async () => {
  const GONE = 'legan.drafts.acct_1~acct_9'
  const one = 'legan.drafts.one.acct_1~acct_9.'
  const { box, storage, refuses, all, words } = device({
    [GONE]: { composerDrafts: { work: 'My message', 'factory:edit:requirements:r': 'Secret edit' }, issueDrafts: { t: { title: 'Secret copy', description: '', links: [], subs: [], outside: true } } },
    [one + 'composerDrafts.comment:i']: { composerDrafts: { 'comment:i': 'My comment' } },
    [one + 'composerDrafts.unknown:key']: { composerDrafts: { 'unknown:key': 'Secret unknown' } },
    'legan.drafts.changes.acct_1~acct_9.tab': 'Secret queue',
    'legan.drafts.documents.acct_1~acct_9': 'Secret document',
    'legan.drafts.acct_1': { composerDrafts: { work: 'At home' } },
  })
  refuses.now = unsent
  await removeMissing(storage, null, list)
  assert.doesNotMatch(all(), /Secret/)
  assert.match(all(), /My message/)
  assert.match(all(), /My comment/)
  assert.deepEqual(words(), [])
  refuses.now = () => false
  await removeMissing(storage, null, list)
  assert.deepEqual(words(), ['My comment', 'My message'])
  assert.deepEqual([...box.keys()].filter(key => !unsent(key)), ['legan.drafts.acct_1'])
})

test('unsent words that find no room keep the note about their files', async () => {
  const { box, storage, refuses, words } = device({ 'legan.drafts.acct_1~acct_9': { composerDrafts: { work: 'My message', 'work:files:unsent': '[{"name":"a.pdf"}]' } } })
  refuses.now = unsent
  await removeMissing(storage, null, list)
  refuses.now = () => false
  await removeMissing(storage, null, list)
  assert.deepEqual(words(), ['My message'])
  assert.ok([...box.keys()].every(key => key.endsWith('.files')))
})

test('clearing the text of others makes room for the unsent words', async () => {
  const saved = { 'legan.drafts.acct_1~acct_9': { composerDrafts: { work: 'My message' } }, 'legan.drafts.changes.acct_1~acct_9.tab': 'x'.repeat(100) }
  const full = Object.values(saved).reduce((sum, value) => sum + (typeof value === 'string' ? value : JSON.stringify(value)).length, 0)
  const { box, storage, words } = device(saved, full)
  await removeMissing(storage, null, list)
  assert.deepEqual(words(), ['My message'])
  assert.equal(box.size, 1)
})

test('words typed just before the removal are kept beside the stored ones that find no room', async () => {
  const { storage, all, words } = device({ 'legan.drafts.acct_1~acct_9': { composerDrafts: { 'comment:i': 'Stored comment' } } })
  const set = storage.setItem
  storage.setItem = (key, text) => { if (text === 'Stored comment') throw new Error('Full'); set(key, text) }
  await removeMissing(storage, null, list, { workspace: 'acct_9', drafts: { composerDrafts: { work: 'Still typing' } } })
  assert.deepEqual(words(), ['Still typing'])
  assert.match(all(), /Stored comment/)
})

test('a record the browser would not rewrite loses the text of others at the next start', async () => {
  const GONE = 'legan.drafts.acct_1~acct_9'
  const { storage, refuses, all, words } = device({ [GONE]: { composerDrafts: { work: 'My message', 'factory:edit:requirements:r': 'Secret edit' } } })
  refuses.now = () => true
  await removeMissing(storage, null, list)
  assert.match(all(), /My message/)
  refuses.now = unsent
  await removeMissing(storage, null, list)
  assert.doesNotMatch(all(), /Secret/)
  assert.match(all(), /My message/)
  refuses.now = () => false
  await removeMissing(storage, null, list)
  assert.deepEqual(words(), ['My message'])
  assert.equal(storage.getItem(GONE), null)
})

const FORM = { description: '', links: [], subs: [] }

test('only text a person typed is kept after a removal, and drafts without a mark count as typed', async () => {
  const mark = (filled: string, more = {}) => JSON.stringify({ sources: [], quote: null, filled, ...more })
  const { storage, words } = device({ 'legan.drafts.acct_1~acct_9': {
    composerDrafts: {
      work: 'Legan’s words', 'work:extras:unsent': mark('Legan’s words'),
      bot: 'Legan’s words, edited', 'bot:extras:unsent': mark('Legan’s words'),
      'session:s': 'With a source', 'session:s:extras:unsent': mark('Older words', { sources: ['doc-1'] }),
      'comment:i': 'Without a mark',
    },
    issueDrafts: { a: { ...FORM, title: 'From a comment', filled: true }, b: { ...FORM, title: 'Typed issue' } },
  } })
  await removeMissing(storage, null, list)
  assert.deepEqual(words(), ['Legan’s words, edited', 'Typed issue', 'Without a mark'])
})

test('the question at logout names a marked draft once, as it names any other', () => {
  const composerDrafts = { work: 'Legan’s words', 'work:extras:unsent': '{"sources":[],"quote":null,"filled":"Legan’s words"}' }
  const asked = (drafts: Record<string, string>) => unsavedIn({ composerDrafts: drafts, askedChanges: [], pendingWork: {}, pendingReplies: {} }, { waiting: () => [] }, null, false)
  assert.deepEqual(asked(composerDrafts), asked({ work: 'Legan’s words' }))
})
