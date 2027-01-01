import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test, { type TestContext } from 'node:test'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { EditPreview } from './editChoice.ts'

const said = Object.assign(globalThis as unknown as { said: string[] }, { said: [], IS_REACT_ACT_ENVIRONMENT: true })
const hooks = registerHooks({
  load(url, context, next) {
    return url.endsWith('/design-system/index.ts') ? { format: 'module', shortCircuit: true, source: 'export const toast = text => { globalThis.said.push(text) }' } : next(url, context)
  },
})
const { update } = await import('../../lib/store.ts')
const { useSendWhenChecked } = await import('./sendWhenChecked.ts')
const { keepExtras } = await import('./keptExtras.ts')
const { filesKey } = await import('./keptUploads.ts')
const { replyDraftKey } = await import('./replies.ts')
const { saveDraft } = await import('../../lib/drafts.ts')
hooks.deregister()

const original = { agent: 'claude', model: 'opus' } as const
const CHECKING: EditPreview = { original, problem: 'Still checking.', isChecking: true }
const SAME: EditPreview = { original, problem: null, asksAgain: null }
const OTHER: EditPreview = { original, problem: null, asksAgain: 'This message would now go elsewhere.' }
const BOX = replyDraftKey('chat-1')

async function open(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const listen = { addEventListener() {}, removeEventListener() {} }
  const document = { ...listen, activeElement: null, body: null }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { ...listen, document, HTMLIFrameElement: class {} } })
  const kept = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key), key: () => null, length: 0 } })
  said.said = []
  update({ composerDrafts: {} })
  for (const box of [BOX, replyDraftKey('chat-2')]) {
    saveDraft(box, 'Plan')
    keepExtras(box, { insteadOf: ['one'], original })
  }
  const sent: string[] = []
  let press = (): void => {}
  let now = { chat: 'chat-1', edit: CHECKING, shown: ['Plan'] as unknown[] }
  function Page() {
    press = useSendWhenChecked(now.chat, now.edit, now.shown, () => { sent.push(now.chat) })
    return null
  }
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: null, addEventListener() {} } as unknown as Element)
  const draw = (next: Partial<typeof now> = {}) => act(async () => { now = { ...now, ...next }; root.render(createElement(Page)) })
  await draw()
  t.after(() => act(async () => root.unmount()))
  return { sent, draw, press: () => act(async () => press()), change: (fn: () => void) => act(async () => fn()) }
}

test('a Send during the check goes once, by itself, when the choice is confirmed', async t => {
  const page = await open(t)
  await page.press()
  assert.deepEqual(page.sent, [])
  await page.draw({ edit: SAME })
  await page.draw()
  assert.deepEqual([page.sent, said.said], [['chat-1'], []])
})

test('a Send during the check stays when the choice is another one, says it, and goes with the next press', async t => {
  const page = await open(t)
  await page.press()
  await page.draw({ edit: OTHER })
  assert.deepEqual([page.sent, said.said], [[], ['This message would now go elsewhere.']])
  await page.press()
  assert.deepEqual(page.sent, ['chat-1'])
})

test('a Send during the check whose choice can not be used goes on to the sentence that says why', async t => {
  const page = await open(t)
  await page.press()
  await page.draw({ edit: { ...OTHER, problem: 'Choose another account.' } })
  assert.deepEqual([page.sent, said.said], [['chat-1'], []])
})

test('a slow check says that the message waits', async t => {
  const page = await open(t)
  await page.press()
  t.mock.timers.tick(1000)
  assert.equal(said.said.length, 1)
})

const changes: Record<string, (page: Awaited<ReturnType<typeof open>>) => Promise<unknown>> = {
  'the chat': page => page.draw({ chat: 'chat-2' }),
  'the quote': page => page.draw({ shown: ['Plan', { text: 'Quoted' }] }),
  'the text': page => page.change(() => saveDraft(BOX, 'Plan it')),
  'the model': page => page.change(() => keepExtras(BOX, { original: { ...original, model: 'haiku' } })),
  'a source': page => page.change(() => keepExtras(BOX, { sources: ['doc-1'] })),
  'a file': page => page.change(() => saveDraft(filesKey(BOX), '[{"fileId":"file-1"}]')),
}
for (const [name, change] of Object.entries(changes)) test(`a Send during the check is dropped when ${name} changes, also when it changes back`, async t => {
  const page = await open(t)
  await page.press()
  await change(page)
  await page.draw({ edit: SAME })
  await page.draw({ chat: 'chat-1', shown: ['Plan'] })
  assert.deepEqual(page.sent, [])
})
