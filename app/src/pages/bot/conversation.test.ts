import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BotNews, BotPage } from '../../../../shared/index.ts'
import { createConversation, withChanges, type Source } from './conversation.ts'
import { entry, scripted, talk } from './testing/day.ts'

const settle = () => new Promise(resolve => setTimeout(resolve, 5))

function opened(source: Partial<Source> & Pick<Source, 'page'>) {
  let hear: { read(): void; news(news: BotNews): void } | null = null
  let open = 0
  const store = createConversation({
    ...scripted(),
    follow: (_, heard) => {
      hear = heard
      open++
      return () => { open-- }
    },
    ...source,
  })
  return { store, hear: () => hear!, open: () => open }
}

function held(page: Source['page']) {
  const waiting: Array<() => void> = []
  let hold = false
  return {
    page: async (before: string | null): Promise<BotPage> => {
      const read = await page(before)
      if (hold) await new Promise<void>(resolve => waiting.push(resolve))
      return read
    },
    hold: () => { hold = true },
    release: () => {
      hold = false
      for (const go of waiting.splice(0)) go()
    },
  }
}

test('pages of older messages join in order, once each, down to the first message', async () => {
  const all = talk(130)
  const { store } = opened(scripted({ entries: all, size: 50 }))
  store.start()
  await settle()
  assert.equal(store.get().entries.length, 50)
  await store.loadOlder()
  await store.loadOlder()
  assert.deepEqual(store.get().entries.map(one => one.id), all.map(one => one.id))
  assert.equal(store.get().more, false)
  await store.loadOlder()
  assert.equal(store.get().entries.length, 130)
})

test('a change to a message above what is loaded waits for its page, and a deleted one leaves', () => {
  const [old, first, second] = talk(3) as [ReturnType<typeof entry>, ReturnType<typeof entry>, ReturnType<typeof entry>]
  assert.deepEqual(withChanges([first, second], true, [{ id: old.id, entry: old }]), [first, second])
  assert.deepEqual(withChanges([first, second], false, [{ id: old.id, entry: old }]), [old, first, second])
  assert.deepEqual(withChanges([first, second], true, [{ id: first.id, entry: null }]), [second])
})

test('a message deleted while an older page is on its way does not come back with that page', async () => {
  const all = talk(60)
  const slow = held(scripted({ entries: all, size: 50 }).page)
  const { store, hear } = opened({ page: slow.page })
  store.start()
  await settle()
  slow.hold()
  const older = store.loadOlder()
  await settle()
  hear().news({ changes: [{ id: all[3]!.id, entry: null }] })
  slow.release()
  await older
  await settle()
  assert.equal(store.get().entries.length, 59)
  assert.equal(store.get().entries.some(one => one.id === all[3]!.id), false)
})

test('asking for older messages during another read waits for it and is not lost', async () => {
  const slow = held(scripted({ entries: talk(80), size: 50 }).page)
  const { store, hear } = opened({ page: slow.page })
  store.start()
  await settle()
  slow.hold()
  hear().read()
  const older = store.loadOlder()
  await settle()
  slow.release()
  await older
  assert.equal(store.get().entries.length, 80)
  assert.equal(store.get().older, 'idle')
})

test('reading again after a lost connection covers everything loaded and brings what was missed', async () => {
  const all = talk(120)
  let shown = all.slice(0, 118)
  const { store, hear } = opened({ page: before => scripted({ entries: shown, size: 50 }).page(before) })
  store.start()
  await settle()
  await store.loadOlder()
  shown = all.filter(one => one !== all[60])
  hear().read()
  await settle()
  const ids = store.get().entries.map(one => one.id)
  assert.equal(ids.at(-1), all.at(-1)!.id)
  assert.equal(ids.includes(all[60]!.id), false)
  assert.equal(ids.includes(all[30]!.id), true)
})

test('a page that is closed before its first read ends leaves no connection open', async () => {
  const slow = held(scripted().page)
  slow.hold()
  const { store, open } = opened({ page: slow.page })
  const stop = store.start()
  await settle()
  stop()
  slow.release()
  await settle()
  assert.equal(open(), 0)
  assert.equal(store.get().status, 'loading')
})

test('a first read that fails says so, and trying again opens the page', async () => {
  let fails = true
  const good = scripted()
  const { store, open } = opened({ page: before => (fails ? Promise.reject(new TypeError('offline')) : good.page(before)) })
  store.start()
  await settle()
  assert.equal(store.get().status, 'failed')
  fails = false
  await store.retry()
  assert.equal(store.get().status, 'ready')
  assert.equal(open(), 1)
})

test('an older page that fails can be asked for again', async () => {
  let fails = false
  const good = scripted({ entries: talk(60), size: 50 })
  const { store } = opened({ page: before => (fails ? Promise.reject(new TypeError('offline')) : good.page(before)) })
  store.start()
  await settle()
  fails = true
  await store.loadOlder()
  assert.equal(store.get().older, 'failed')
  fails = false
  await store.loadOlder()
  assert.equal(store.get().entries.length, 60)
})

test('a state read that began before an answer ended does not bring the answer back', async () => {
  const answering = { turn: 't-1', run: 'r-1' }
  const said = { account: 'story', on: true, until: null, answering }
  let release = () => {}
  let slow = false
  const { store, hear } = opened({ page: scripted().page, state: async () => {
    if (slow) await new Promise<void>(resolve => { release = resolve })
    return said
  } })
  store.start()
  await settle()
  assert.deepEqual(store.get().state?.answering, answering)
  slow = true
  const reading = store.readState()
  hear().news({ changes: [], answering: null })
  release()
  await reading
  assert.equal(store.get().state?.answering, null)
})
