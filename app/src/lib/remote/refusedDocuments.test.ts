import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError } from './api.ts'
import { ASIDE, LEFT_PREFIX, createSaver } from './documents.ts'
import type { SaveEvent, SaveInput, SaverClient } from './documents.ts'
import { textLeft } from './leftText.ts'
import type { Data } from './records.ts'
import { takeOver } from './takeover.ts'

const account = 'a1'
const key = LEFT_PREFIX + account
const reason = 'This document is too large to save.'
const refused = new ApiError({ status: 413, code: 'too_large', message: reason })
const body = (text: string) => [{ type: 'p', text }]
const mine = body('My longer draft')
const base = body('Saved text')
const draft = { requestId: 'first', content: { body: mine }, baseRev: 7, base: [{ body: base }], at: 1 }

function device() {
  const items = new Map<string, string>()
  return {
    get length() { return items.size },
    key: (i: number) => [...items.keys()][i] ?? null,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, value: string) => items.set(k, value),
    removeItem: (k: string) => items.delete(k),
  }
}

type Notice = SaveEvent & { discard?: () => void; copyText?: string }

function page(storage: ReturnType<typeof device>, { tab = '', saved = base, fail = null, check = false }: { tab?: string; saved?: typeof base; fail?: Error | null; check?: boolean } = {}) {
  const events: Notice[] = []
  const calls: SaveInput[] = []
  const timers = new Set<unknown>()
  const copy = { rev: saved === base ? 7 : 8, data: { title: 'Plan', body: saved } }
  let fields: Data | null = null
  let notify: Parameters<SaverClient['onHeld']>[0] = () => {}
  const edit = (next: Data) => {
    fields = next
    notify('documents', 'd', true)
  }
  const client: SaverClient = {
    busy: () => false, landing: () => null, idle: async () => {}, undone: () => null, parked: () => ({}),
    answering: () => false, gone: () => false, typing: () => false, mayLand: () => [], reached: async () => {},
    sentText: () => () => {}, moveOnNow: async () => {}, whenChecked: () => check ? Promise.resolve() : null,
    copy: () => copy,
    current: () => ({ rev: copy.rev, data: { ...copy.data, ...fields } }),
    held: () => fields && { hold: 1, fields, baseRev: copy.rev, data: { ...copy.data, ...fields }, base: { body: saved }, passed: false },
    restore: (_, id, next) => {
      assert.equal(id, 'd')
      edit(next)
      return true
    },
    onHeld: fn => { notify = fn; return () => { notify = () => {} } },
    release: (_, id, sent, rev) => {
      if (sent && rev) Object.assign(copy.data, sent)
      fields = null
      notify('documents', id, false)
    },
  }
  const saver = createSaver({
    client, storage, account, tab, retries: [], emit: event => events.push(event),
    setTimer: fn => { timers.add(fn); return fn },
    clearTimer: timer => timers.delete(timer),
    api: { documents: { save: async (_, input) => {
      calls.push(input)
      if (fail) throw fail
      return { status: 'saved', rev: copy.rev + 1 }
    } } },
  })
  return { saver, events, calls, timers, edit, shown: () => client.current('documents', 'd').data?.['body'] }
}

async function turnedDown(tab = '', closing = false) {
  const storage = device()
  const first = page(storage, { tab, fail: refused })
  first.edit({ body: mine })
  await assert.rejects(first.saver.flush('d'), /too large/)
  if (closing) await first.saver.hide(true)
  assert.equal(first.calls.length, 1)
  first.saver.stop()
  return storage
}

test('a refused edit reopens with its reason and is never sent by a flush or a closing page', async () => {
  const storage = await turnedDown()
  for (const check of [true, false]) {
    const next = page(storage, { check })
    await next.saver.restore()
    assert.deepEqual(next.shown(), mine)
    assert.equal(next.saver.state('d').state, 'refused')
    assert.equal(next.timers.size, 0)
    assert.deepEqual(next.events.map(e => [e.status, e.title, (e.error as Error)?.message, e.copyText]), [['error', 'Plan', reason, undefined]])
    await assert.rejects(next.saver.stored('d')!, /too large/)
    await next.saver.flushAll()
    await next.saver.hide(true)
    assert.equal(next.calls.length, 0)
    next.saver.stop()
  }
})

test('another tab and the other address keep refused text without sending it', async () => {
  const storage = await turnedDown('one', true)
  const other = page(storage, { tab: 'two', fail: refused })
  await other.saver.restore()
  await other.saver.hide(true)
  other.saver.stop()
  const target = device()
  const value = JSON.stringify(JSON.parse(storage.getItem(key + '.two')!).d)
  const drafts = [{ place: JSON.stringify(['documents', 'd', 'two']), value }]
  const taken = await takeOver({ account, storage: target, locks: null, ask: async () => ({ drafts }), pause: async () => {} })
  assert.equal(taken.came, 1)
  const next = page(target, { tab: 'three' })
  await next.saver.restore()
  await next.saver.flushAll()
  assert.deepEqual([other.calls.length, next.calls.length], [0, 0])
  assert.deepEqual(next.shown(), mine)
  assert.equal(next.saver.state('d').state, 'refused')
})

test('a refused replay stays available to copy beside newer server text', async () => {
  const storage = device()
  storage.setItem(key, JSON.stringify({ d: draft }))
  const saved = body('Changed elsewhere')
  const first = page(storage, { saved, fail: refused })
  await first.saver.restore()
  assert.equal(first.calls.length, 1)
  first.saver.stop()
  const next = page(storage, { saved })
  await next.saver.restore()
  assert.equal(next.calls.length, 0)
  assert.deepEqual(next.shown(), saved)
  assert.equal(next.events.at(-1)?.copyText, 'My longer draft')
  assert.equal(textLeft(storage, account)[0]?.text, 'My longer draft')
})

test('a refused draft stays separate when the saved text changes before reload', async () => {
  const storage = await turnedDown()
  const saved = body('Changed elsewhere')
  const next = page(storage, { saved })
  await next.saver.restore()
  assert.equal(next.calls.length, 0)
  assert.deepEqual(next.shown(), saved)
  const notice = next.events.at(-1)
  assert.equal(notice?.copyText, 'My longer draft')
  assert.ok(notice?.discard)
  notice.discard()
  assert.deepEqual(next.shown(), saved)
  assert.deepEqual(textLeft(storage, account), [])
})

test('shortening a refused edit saves the new words even if the earlier discard action is clicked', async () => {
  const storage = await turnedDown()
  const next = page(storage)
  await next.saver.restore()
  const discard = next.events.at(-1)?.discard
  assert.ok(discard)
  next.edit({ body: body('Short') })
  discard()
  await next.saver.flushAll()
  assert.deepEqual(next.calls.map(input => input.body), [body('Short')])
  assert.equal(next.saver.state('d').state, 'saved')
  assert.deepEqual(textLeft(storage, account), [])
})

test('discarding a refused edit shows the saved text and leaves another copy alone', async () => {
  const storage = await turnedDown()
  const other = { ...draft, requestId: 'other', content: { body: body('Other words') } }
  const next = page(storage)
  await next.saver.restore()
  storage.setItem(key, JSON.stringify({ ...JSON.parse(storage.getItem(key)!), ['d' + ASIDE + 'other']: other }))
  const discard = next.events.at(-1)?.discard
  assert.ok(discard)
  discard()
  await next.saver.hide(true)
  assert.deepEqual(next.shown(), base)
  assert.equal(next.calls.length, 0)
  assert.deepEqual(textLeft(storage, account).map(item => item.text), ['Other words'])
})

test('a full device warns about a new edit and keeps the separate refused copy', async () => {
  const storage = await turnedDown()
  const next = page(storage, { saved: body('Changed elsewhere'), fail: refused })
  await next.saver.restore()
  const write = storage.setItem
  storage.setItem = (k, value) => {
    if (Object.keys(JSON.parse(value)).length > 1) throw new Error('QuotaExceededError')
    return write(k, value)
  }
  next.edit({ body: body('New words') })
  await assert.rejects(next.saver.flush('d'), /too large/)
  assert.ok(next.events.some(event => event.status === 'full'))
  assert.deepEqual(next.shown(), body('New words'))
  assert.deepEqual(textLeft(storage, account).map(item => item.text), ['My longer draft'])
})

test('a late refusal leaves a newer edit free to save', async () => {
  const storage = device()
  const first = page(storage, { fail: refused })
  first.edit({ body: mine })
  const saving = first.saver.flush('d')
  assert.equal(first.calls.length, 1)
  first.edit({ body: body('New words') })
  await assert.rejects(saving, /too large/)
  assert.equal(first.events.at(-1)?.discard, undefined)
  await first.saver.hide(true)
  assert.deepEqual(first.calls.map(input => input.body), [mine, body('New words')])
})

test('a temporary refusal leaves the draft ready to send after reload', async () => {
  const storage = device()
  const first = page(storage, { fail: new ApiError({ status: 503, code: 'busy' }) })
  first.edit({ body: mine })
  await assert.rejects(first.saver.flush('d'), /busy/)
  first.saver.stop()
  const next = page(storage)
  await next.saver.restore()
  await next.saver.flushAll()
  assert.deepEqual(next.calls.map(input => input.body), [mine])
})

test('a refused version keeps unsaved words but never turns saved words into a draft', async () => {
  for (const edited of [true, false]) {
    const storage = device()
    const first = page(storage, { fail: refused })
    if (edited) first.edit({ body: mine })
    await assert.rejects(first.saver.save('d', { newVersion: true }), /too large/)
    await first.saver.hide(true)
    assert.equal(first.calls.length, 1)
    first.saver.stop()
    const next = page(storage)
    await next.saver.restore()
    await next.saver.flushAll()
    assert.equal(next.calls.length, 0)
    assert.deepEqual(next.shown(), edited ? mine : base)
    assert.equal(next.saver.state('d').state, edited ? 'refused' : 'saved')
  }
})

test('a kept edit without a reason is tried once more, and its words survive the next reload', async () => {
  const storage = await turnedDown()
  const entry = JSON.parse(storage.getItem(key)!).d
  delete entry.refused
  storage.setItem(key, JSON.stringify({ d: entry }))
  const again = page(storage, { fail: refused })
  await again.saver.restore()
  await again.saver.flushAll()
  assert.equal(again.calls.length, 1)
  again.saver.stop()
  const next = page(storage)
  await next.saver.restore()
  await next.saver.flushAll()
  assert.equal(next.calls.length, 0)
  assert.deepEqual(next.shown(), mine)
})

test('a draft kept by an earlier version of Legan resumes its original save', async () => {
  const storage = device()
  storage.setItem(key, JSON.stringify({ d: draft }))
  const next = page(storage)
  await next.saver.restore()
  assert.equal(next.events[0]?.status, 'restored')
  await next.saver.flushAll()
  assert.deepEqual(next.calls, [{ requestId: 'first', baseRev: 7, body: mine }])
  assert.deepEqual(textLeft(storage, account), [])
})
