import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SaverApi, SaverClient } from './documents.ts'
import { createSaver } from './documents.ts'
import type { Data } from './records.ts'
import type { SaveStateClient } from './saveState.ts'
import { createSaveState, currentSaveState, showSaveState } from './saveState.ts'
import { fakeSaveState } from './testing/saveState.ts'

type FakeClient = SaverClient & SaveStateClient & {
  setStatus(next: string): void
  setPending(n: number): void
  setUnreachable(value: boolean): void
  edit(id: string, fields: Data): void
}

type Answer = Error | { status: string; rev: number; version: { n: number } }

const errorOf = (error: unknown) => error as { status?: number; code?: string }

function fakeClient(): FakeClient {
  const held = new Map<string, { fields: Data; baseRev: number }>()
  const heldFns = new Set<(collection: string, id: string) => void>()
  const statusFns = new Set<(status: string) => void>()
  const queueFns = new Set<() => void>()
  const data: Record<string, Data> = { d: { id: 'd', title: 'Doc', body: ['b1'] } }
  const fake = {
    status: 'live',
    pending: 0,
    unreachable: false,
    setStatus(next: string) {
      this.status = next
      for (const fn of statusFns) fn(next)
    },
    setPending(n: number) {
      this.pending = n
      for (const fn of queueFns) fn()
    },
    setUnreachable(value: boolean) {
      this.unreachable = value
      for (const fn of queueFns) fn()
    },
    edit(id: string, fields: Data) {
      held.set(id, { fields, baseRev: 7 })
      for (const fn of heldFns) fn('documents', id)
    },
    pendingCount() {
      return this.pending
    },
    onStatus: (fn: (status: string) => void) => (statusFns.add(fn), () => statusFns.delete(fn)),
    onQueue: (fn: () => void) => (queueFns.add(fn), () => queueFns.delete(fn)),
    onHeld: (fn: (collection: string, id: string) => void) => (heldFns.add(fn), () => heldFns.delete(fn)),
    busy: () => false,
    landing: () => null,
    sentText: () => () => {},
    mayLand: () => [],
    whenChecked: () => null,
    typing: () => false,
    idle: async () => {},
    parked: () => ({}),
    answering: () => false,
    held: (c: string, id: string) => (held.has(id) ? { fields: held.get(id)!.fields, baseRev: 7, data: { ...data[id], ...held.get(id)!.fields }, base: {} } : null),
    current: (c: string, id: string) => ({ data: { ...data[id], ...held.get(id)?.fields }, rev: 7 }),
    reached: async () => {},
    release: (c: string, id: string) => void held.delete(id),
  }
  return fake as unknown as FakeClient
}

function fakeBrowser(onLine = true) {
  const fns = new Map<string, () => void>()
  return {
    navigator: { onLine },
    addEventListener: (type: string, fn: () => void) => fns.set(type, fn),
    removeEventListener: (type: string) => fns.delete(type),
    go(state: string) {
      this.navigator.onLine = state === 'online'
      fns.get(state)?.()
    },
  }
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function setup(save: SaverApi['documents']['save']) {
  const client = fakeClient()
  const timers: (() => void)[] = []
  const gates: ((value?: unknown) => void)[] = []
  const saver = createSaver({
    client,
    api: { documents: { save } },
    setTimer: fn => (timers.push(fn), timers.length),
    clearTimer: () => {},
    wait: () => new Promise(resolve => gates.push(resolve)),
  })
  const browser = fakeBrowser()
  const source = createSaveState({ client, saver, browser })
  return { client, saver, browser, source, fire: () => timers.splice(0).forEach(fn => fn()), retry: () => gates.splice(0).forEach(fn => fn()) }
}

test('the app is online with nothing waiting until the browser loses its connection, and says so again when it comes back', () => {
  const { source, browser } = setup(async () => ({ status: 'saved', rev: 8 }))
  let heard = 0
  source.subscribe(() => heard++)
  assert.deepEqual(source.app(), { online: true, waiting: 0 })
  browser.go('offline')
  assert.equal(source.app().online, false)
  browser.go('online')
  assert.equal(source.app().online, true)
  assert.equal(heard, 2)
})

test('the sync queue failing to reach the server, and its changes still waiting, are read from the queue itself', () => {
  const { source, client } = setup(async () => ({ status: 'saved', rev: 8 }))
  client.setPending(2)
  client.setUnreachable(true)
  assert.deepEqual(source.app(), { online: false, waiting: 2 })
  client.setPending(0)
  client.setUnreachable(false)
  assert.deepEqual(source.app(), { online: true, waiting: 0 })
})

test('a sync queue retrying a server 5xx is not offline', () => {
  const { source, client } = setup(async () => ({ status: 'saved', rev: 8 }))
  client.setPending(1)
  client.setStatus('offline')
  assert.deepEqual(source.app(), { online: true, waiting: 1 })
})

test('a document reads saving while its edit waits to be sent, waiting while the server refuses for now, and saved once it lands', async () => {
  let answer: Answer = Object.assign(new Error(''), { code: 'http_500', status: 500 })
  const { source, client, fire, retry } = setup(async () => {
    if (answer instanceof Error) throw answer
    return answer
  })
  assert.equal(source.document('d').document, 'saved')
  client.edit('d', { body: ['b2'] })
  assert.equal(source.document('d').document, 'saving')
  assert.equal(source.app().waiting, 1)
  fire()
  await tick()
  assert.equal(source.document('d').document, 'waiting')
  assert.equal(errorOf(source.document('d').error).status, 500)
  assert.equal(source.app().online, true, 'a server that refuses for now is not the person being offline')
  answer = { status: 'saved', rev: 8, version: { n: 2 } }
  retry()
  await tick()
  await tick()
  assert.deepEqual(source.document('d'), { online: true, waiting: 0, document: 'saved', error: null })
})

test('a document waiting on a lost connection makes the app offline, and a refusal with a reason reads refused until the next edit', async () => {
  let answer: Answer = Object.assign(new Error('offline'), { code: 'network', status: 0 })
  const client = fakeClient()
  const timers: (() => void)[] = []
  let release: (value?: unknown) => void = () => {}
  const saver = createSaver({
    client,
    api: { documents: { save: async () => {
      if (answer instanceof Error) throw answer
      return answer
    } } },
    setTimer: fn => (timers.push(fn), timers.length),
    clearTimer: () => {},
    wait: () => new Promise(resolve => { release = resolve }),
  })
  const source = createSaveState({ client, saver, browser: fakeBrowser() })
  const fire = () => timers.splice(0).forEach(fn => fn())

  client.edit('d', { body: ['b2'] })
  fire()
  await tick()
  assert.equal(source.document('d').document, 'waiting')
  assert.equal(source.app().online, false)

  answer = Object.assign(new Error('This document is too large to save.'), { code: 'too_large', status: 413 })
  release()
  await tick()
  assert.equal(source.document('d').document, 'refused')
  assert.equal(errorOf(source.document('d').error).code, 'too_large')
  assert.equal(source.app().online, true)
  assert.equal(source.app().waiting, 1, 'the refused edit still waits')

  answer = { status: 'saved', rev: 8, version: { n: 2 } }
  client.edit('d', { body: ['b3'] })
  assert.equal(source.document('d').document, 'saving')
  fire()
  await tick()
  await tick()
  assert.deepEqual(source.document('d'), { online: true, waiting: 0, document: 'saved', error: null })
})

test('a reader gets the same object until something it shows changes', () => {
  const { source, client } = setup(async () => ({ status: 'saved', rev: 8 }))
  const first = source.app()
  const doc = source.document('d')
  client.setStatus('connecting')
  assert.equal(source.app(), first)
  assert.equal(source.document('d'), doc)
  client.setPending(1)
  assert.notEqual(source.app(), first)
  assert.notEqual(source.document('d'), doc)
})

test('code outside React reads the same state as the hook, and local mode is always online', () => {
  assert.deepEqual(currentSaveState(), { online: true, waiting: 0 })
  const { source, browser } = setup(async () => ({ status: 'saved', rev: 8 }))
  const restore = showSaveState(source)
  browser.go('offline')
  assert.deepEqual(currentSaveState(), { online: false, waiting: 0 })
  browser.go('online')
  assert.equal(currentSaveState().online, true)
  restore()
  assert.deepEqual(currentSaveState(), { online: true, waiting: 0 })
})

test('the story stand-in tells its readers when its state is set', () => {
  const fake = fakeSaveState({ online: false, waiting: 3, documents: { d: { state: 'waiting' } } })
  let heard = 0
  fake.subscribe(() => heard++)
  assert.deepEqual(fake.document('d'), { online: false, waiting: 3, document: 'waiting', error: null })
  fake.set({ online: true, waiting: 0, documents: {} })
  assert.equal(heard, 1)
  assert.deepEqual(fake.document('d'), { online: true, waiting: 0, document: 'saved', error: null })
})
