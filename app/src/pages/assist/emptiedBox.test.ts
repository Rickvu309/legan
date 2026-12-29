import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import type { Page } from '../../lib/remote/testing/browser.test.ts'

Object.assign(createRequire(import.meta.url)('react') as object, { useSyncExternalStore: (_: unknown, read: () => unknown) => read() })

const { Browser } = await import('../../lib/remote/testing/browser.test.ts')
const { getState, update } = await import('../../lib/store.ts')
const drafts = await import('./drafts.ts')
const { extrasKey, extrasOf, keepExtras } = await import('./keptExtras.ts')
const { editReply, sendReply } = await import('./replies.ts')

const ID = 'ses_emptied'
const KEY = `session:${ID}` as const
const TEXT = '> **Prices**\n> Rice costs more.\n\nShorter'
const PLACES = [{ documentId: 'doc-1' }]
const ABOVE = { label: 'Plan', text: 'Cut it.', runId: 'run_9' }

const down = () => Promise.reject(Object.assign(new Error('down'), { network: true }))
const { saveDraft } = drafts
const type = (text: string) => drafts.useDraft(KEY)[1](text)
const saved = () => getState().composerDrafts[extrasKey(KEY)]

async function putBack(standing = '') {
  update({ composerDrafts: {}, pendingReplies: {}, olderReplies: {} })
  await sendReply(ID, { requestId: 'req_1', text: TEXT, with: { documentId: null, quoted: PLACES } }, down)
  saveDraft(KEY, standing)
  editReply(ID, 'req_1')
}

test('nothing is kept of the quotes of a reply once the person empties the box', async () => {
  for (const nothing of ['', ' \n']) {
    await putBack()
    type(`${TEXT}, please`)
    assert.deepEqual(extrasOf(KEY).quoted, PLACES)
    type(nothing)
    assert.equal(saved(), undefined)
  }
})

test('a quote above the box and an attached source stay when the person empties the box', async () => {
  for (const left of [{ sources: [], quote: ABOVE }, { sources: ['doc-2'], quote: null }, { sources: ['doc-2'], quote: ABOVE }]) {
    await putBack()
    keepExtras(KEY, left)
    assert.deepEqual(extrasOf(KEY).quoted, PLACES)
    type('')
    assert.deepEqual(JSON.parse(saved() ?? '{}'), left)
  }
})

test('text that comes back into an emptied box has a quote from an unknown place', async () => {
  for (const above of [null, ABOVE]) {
    await putBack()
    if (above) keepExtras(KEY, { quote: above })
    type('')
    type(TEXT)
    assert.deepEqual(extrasOf(KEY).quoted, [{}])
  }
})

test('the places of quotes stay when a reply is put back and when it is sent', async () => {
  for (const standing of ['', 'And this']) {
    await putBack(standing)
    assert.deepEqual(extrasOf(KEY).quoted, PLACES)
  }
  await putBack()
  await sendReply(ID, { requestId: 'req_2', text: TEXT, with: { documentId: null, quoted: extrasOf(KEY).quoted } }, down)
  assert.deepEqual([getState().composerDrafts[KEY], saved()], [undefined, undefined])
  editReply(ID, 'req_2')
  assert.deepEqual(extrasOf(KEY).quoted, PLACES)
  saveDraft(KEY, '')
  saveDraft(KEY, TEXT)
  assert.deepEqual(extrasOf(KEY).quoted, PLACES)
})

test('emptying the box writes nothing that was not there, and an entry without text is still read', async () => {
  update({ composerDrafts: {} })
  type('')
  assert.deepEqual(getState().composerDrafts, {})
  await putBack()
  saveDraft(extrasKey(KEY), '')
  type('')
  assert.deepEqual(getState().composerDrafts, {})
  update({ composerDrafts: { [extrasKey(KEY)]: JSON.stringify({ sources: [], quote: null, quoted: PLACES, placed: ['> **Prices**\n> Rice costs more.'] }) } })
  assert.deepEqual(extrasOf(KEY), { sources: [], quote: null })
  type('Shorter')
  type('')
  assert.deepEqual(getState().composerDrafts, {})
})

test('emptying the text keeps the picked documents beside the other chips', async () => {
  await putBack()
  const left = { sources: ['outline', 'plan'], addedByHand: ['plan'], quote: null }
  keepExtras(KEY, left)
  type('')
  assert.deepEqual(JSON.parse(saved() ?? '{}'), left)
  assert.deepEqual(extrasOf(KEY), left)
})

test('a box filled by an older page keeps its sources when the text is cleared', async () => {
  await putBack()
  const left = { sources: ['outline', 'plan'], quote: null }
  saveDraft(extrasKey(KEY), JSON.stringify({ ...left, quoted: PLACES, placed: ['> **Prices**\n> Rice costs more.'] }))
  type('')
  assert.deepEqual(JSON.parse(saved() ?? '{}'), left)
  assert.deepEqual(extrasOf(KEY), left)
})

const SITE = 'https://legan.test'
const AT = { task: 'https://task.legan.test', factory: 'https://factory.legan.test' }
const load = async <T>(page: Page, path: string): Promise<T> => await import(`${new URL(path, import.meta.url).href}?page=${page.id}`) as T

const NAMED = [`unsent/${KEY}`]
const BOXES = [
  { does: 'is kept', text: TEXT, above: null, left: NAMED },
  { does: 'is emptied', text: '', above: null, left: [] },
  { does: 'is emptied under a quote', text: '', above: ABOVE, left: NAMED },
]

for (const app of ['task', 'factory'] as const) for (const { does, text, above, left } of BOXES) {
  test(`logging out in ${app} names ${left.length ? 'the reply' : 'no reply'} when the box ${does}`, async () => {
    const browser = new Browser()
    browser.tags = { 'legan-places': `factory=${AT.factory} task=${AT.task}`, 'legan-other-address': app === 'factory' ? `${SITE} ${AT.task}` : SITE }
    const page = await browser.open(AT[app])
    await browser.clock.run(3000)
    assert.ok(page.started)
    const replies = await load<typeof import('./replies.ts')>(page, './replies.ts')
    const boxes = await load<typeof import('./drafts.ts')>(page, './drafts.ts')
    const extras = await load<typeof import('./keptExtras.ts')>(page, './keptExtras.ts')
    void replies.sendReply(ID, { requestId: 'req_1', text: TEXT, with: { documentId: null, quoted: PLACES } }, down)
    await browser.clock.run(50)
    replies.editReply(ID, 'req_1')
    await browser.clock.run(3000)
    assert.ok(page.draft(extrasKey(KEY))?.includes('doc-1'))
    if (above) extras.keepExtras(KEY, { quote: above })
    boxes.useDraft(KEY)[1](text)
    await browser.clock.run(3000)
    assert.equal([...browser.at(AT[app]).storage].some(([key, value]) => `${key} ${value}`.includes('doc-1')), text === TEXT)
    void page.logOut()
    await browser.clock.run(20_000, () => page.closed || page.leaving?.state === 'asking')
    assert.deepEqual([page.closed, page.leaving?.left.map(({ collection, id }) => `${collection}/${id}`) ?? []], [!left.length, left])
  })
}
