import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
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

type Notice = SaveEvent & { signal?: AbortSignal; partial?: boolean }

function page(storage: ReturnType<typeof device>, { tab = '', saved = base, fail = null, check = false, wait }: { tab?: string; saved?: typeof base; fail?: Error | null; check?: boolean | Promise<void>; wait?: Promise<void> } = {}) {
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
    sentText: () => () => {}, moveOnNow: async () => {}, whenChecked: () => check === true ? Promise.resolve() : check || null,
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
      if (wait) await wait
      if (fail) throw fail
      return { status: 'saved', rev: copy.rev + 1 }
    } } },
  })
  return { saver, events, calls, timers, edit, copy, shown: () => client.current('documents', 'd').data?.['body'] }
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

test('words typed beside a picture that the server refuses stay on the device with the reason, also after a reload', async () => {
  const sentence = 'A picture in this text can’t be opened. Remove it, or add it again from your device.'
  const typed = [{ type: 'p', text: 'Words of mine' }, { type: 'picture', text: '', file: 'file_gone' }]
  const storage = device()
  const first = page(storage, { fail: new ApiError({ status: 400, code: 'picture_unknown', message: sentence }) })
  first.edit({ body: typed })
  await assert.rejects(first.saver.flush('d'), { message: sentence })
  assert.deepEqual(first.shown(), typed)
  assert.deepEqual(first.events.filter(e => e.status === 'error').map(e => (e.error as Error).message), [sentence])
  await first.saver.flushAll()
  assert.equal(first.calls.length, 1)
  first.saver.stop()
  const next = page(storage)
  await next.saver.restore()
  assert.deepEqual(next.shown(), typed)
  assert.deepEqual(next.events.map(e => [e.status, e.title, (e.error as Error)?.message]), [['error', 'Plan', sentence]])
  await next.saver.hide(true)
  assert.equal(next.calls.length, 0)
  const notice = next.events[0]!
  assert.deepEqual([notice.signal?.aborted, next.timers.size], [false, 0])
  next.edit({ body: typed.slice(0, 1) })
  assert.equal(notice.signal?.aborted, true)
  Array.from(next.timers, fire => (fire as () => void)())
  await setImmediate()
  assert.deepEqual(next.calls.map(call => call.body), [typed.slice(0, 1)])
  assert.equal(next.saver.state('d').state, 'saved')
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
    if (Object.keys(JSON.parse(value)).length > 1) throw new DOMException('full', 'QuotaExceededError')
    return write(k, value)
  }
  next.edit({ body: body('New words') })
  await assert.rejects(next.saver.flush('d'), /too large/)
  assert.equal(next.events.find(event => event.status === 'full')?.title, 'Plan')
  assert.deepEqual(next.shown(), body('New words'))
  assert.deepEqual(textLeft(storage, account).map(item => item.text), ['My longer draft'])
})

test('A denied document draft write does not claim the browser is full', async () => {
  const storage = device()
  storage.setItem = () => { throw new DOMException('Denied', 'SecurityError') }
  const next = page(storage)
  next.edit({ body: mine })
  const closing = next.saver.hide()
  assert.deepEqual(next.events.map(event => [event.status, event.title]), [['unkept', 'Plan']])
  await closing
  assert.deepEqual(next.calls.map(input => input.body), [mine])
  assert.deepEqual(next.shown(), mine)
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

const signedOut = new ApiError({ status: 401, code: 'signed_out' })
const interrupted = [
  ['signing in again', signedOut],
  ['access returns', new ApiError({ status: 403, code: 'forbidden' })],
  ['an interrupted request', new TypeError('Interrupted')],
  ['a local error with a status', Object.assign(new Error('Local error'), { status: 413 })],
] as const

for (const [what, fail] of interrupted) test(`an edit resumes once after ${what}`, async () => {
  const storage = device()
  const first = page(storage, { fail })
  first.edit({ body: mine })
  await assert.rejects(first.saver.flush('d'), fail)
  await first.saver.hide(true)
  first.saver.stop()
  const kept = JSON.parse(storage.getItem(key)!).d
  const next = page(storage)
  await next.saver.restore()
  await next.saver.flushAll()
  assert.deepEqual([kept.refused, next.calls.map(input => input.body)], [undefined, [mine]])
  assert.deepEqual(textLeft(storage, account), [])
})

test('a replay interrupted by sign-out resumes once after signing in again', async () => {
  const storage = device()
  storage.setItem(key, JSON.stringify({ d: draft }))
  const saved = body('Changed elsewhere')
  const first = page(storage, { saved, fail: signedOut })
  await first.saver.restore()
  assert.equal(first.calls.length, 1)
  first.saver.stop()
  const kept = JSON.parse(storage.getItem(key)!).d
  const next = page(storage, { saved })
  await next.saver.restore()
  await next.saver.flushAll()
  assert.deepEqual([kept.refused, next.calls.map(input => input.body)], [undefined, [mine]])
})

test('a replay answered after the page stops leaves the stored draft alone', async () => {
  const storage = device()
  storage.setItem(key, JSON.stringify({ d: draft }))
  const gate = Promise.withResolvers<void>()
  const first = page(storage, { saved: body('Changed elsewhere'), fail: refused, wait: gate.promise })
  const replay = first.saver.restore()
  assert.equal(first.calls.length, 1)
  const before = storage.getItem(key)
  first.saver.stop()
  gate.resolve()
  await replay
  assert.equal(storage.getItem(key), before)
})

const marked = { ...draft, refused: reason }
for (const change of ['the title is saved separately', 'only the revision changes']) {
  const open = async () => {
    const storage = device()
    const titled = change === 'the title is saved separately'
    storage.setItem(key, JSON.stringify({ d: titled ? { ...marked, content: { body: mine, title: 'Plan' } } : marked }))
    const next = page(storage)
    await next.saver.restore()
    if (!titled) next.copy.rev++
    return { storage, next }
  }

  test(`refused words stay unsent when ${change}`, async () => {
    const { storage, next } = await open()
    const stored = next.saver.stored('d')
    const result = await stored?.then(() => 'saved', (error: Error) => error.message)
    await next.saver.flush('d')
    await next.saver.hide(true)
    assert.deepEqual([result, next.calls.length, next.shown()], [reason, 0, mine])
    assert.equal(JSON.parse(storage.getItem(key)!).d.refused, reason)
    await next.saver.save('d', { newVersion: true })
    assert.deepEqual(next.calls.map(input => [input.body, input.baseRev]), [[mine, next.copy.rev]])
  })

  test(`discard removes the refused words from storage when ${change}`, async () => {
    const { storage, next } = await open()
    if (change === 'only the revision changes') await next.saver.hide(true)
    const discard = next.events.find(event => event.discard)?.discard
    assert.ok(discard)
    discard()
    assert.deepEqual([next.calls.length, next.shown(), textLeft(storage, account)], [0, base, []])
    const reopened = page(storage)
    await reopened.saver.restore()
    assert.deepEqual(reopened.shown(), base)
  })
}

test('a refused version keeps its reason when only the revision changes before closing', async () => {
  const storage = device()
  const first = page(storage, { fail: refused })
  first.edit({ body: mine })
  await assert.rejects(first.saver.save('d', { newVersion: true }), /too large/)
  first.copy.rev++
  await first.saver.hide(true)
  assert.equal(first.calls.length, 1)
  assert.equal(JSON.parse(storage.getItem(key)!).d.refused, reason)
})

for (const place of ['the editor', 'a separate copy']) test(`a version saved after closing clears the refused draft in ${place}`, async () => {
  const storage = await turnedDown()
  const gate = Promise.withResolvers<void>()
  const first = page(storage, { wait: gate.promise })
  await first.saver.restore()
  const saving = first.saver.save('d', { newVersion: true })
  assert.deepEqual(first.calls.map(input => input.body), [mine])
  first.saver.stop()
  const kept = JSON.parse(storage.getItem(key)!).d
  if (place === 'a separate copy') storage.setItem(key, JSON.stringify({ ['d' + ASIDE + kept.requestId]: kept }))
  const next = page(storage, { saved: mine })
  await next.saver.restore()
  const after = [next.events.length, next.calls.length, next.saver.state('d').state, textLeft(storage, account)]
  gate.resolve()
  await saving
  assert.deepEqual(after, [0, 0, 'saved', []])
})

test('discarding the older of two refused copies keeps the newer words and reason', async () => {
  const storage = device()
  const newer = { ...marked, requestId: 'second', at: 2, content: { body: body('Second draft') } }
  storage.setItem(key, JSON.stringify({ ['d' + ASIDE + 'first']: marked, ['d' + ASIDE + 'second']: newer }))
  const next = page(storage)
  await next.saver.restore()
  assert.deepEqual(next.events.map(e => e.copyText), ['My longer draft', 'Second draft'])
  assert.equal(textLeft(storage, account).length, 2)
  next.events[0]!.discard!()
  assert.deepEqual(textLeft(storage, account).map(item => item.text), ['Second draft'])
  assert.equal((next.saver.state('d').error as Error).message, reason)
  next.events[1]!.discard!()
  assert.deepEqual(textLeft(storage, account), [])
  assert.equal(next.saver.state('d').state, 'saved')
})

const picture = { type: 'picture', file: 'picture', alt: '' }
for (const [what, content, words, partial] of [
  ['words alone', { body: mine }, 'My longer draft', false],
  ['a picture alone', { body: [picture] }, '', true],
  ['words and a picture', { body: [...mine, picture] }, 'My longer draft', true],
  ['a slide layout', { slides: [{ layout: 'title', title: 'My slide' }] }, 'My slide', true],
] as const) test(`a separate copy with ${what} identifies which words can be copied and what stays behind`, async () => {
  const storage = device()
  storage.setItem(key, JSON.stringify({ ['d' + ASIDE + 'first']: { ...marked, content } }))
  const next = page(storage)
  await next.saver.restore()
  const notice = next.events[0]!
  assert.deepEqual([notice.copyText, notice.partial], [words, partial])
  assert.ok(storage.getItem(key))
  notice.discard!()
  assert.equal(storage.getItem(key), null)
})

for (const action of ['saving a version', 'discarding', 'editing']) test(`the refusal notice closes after ${action}`, async () => {
  const storage = await turnedDown()
  const next = page(storage)
  await next.saver.restore()
  const notice = next.events[0]!
  const before = notice.signal?.aborted
  if (action === 'saving a version') await next.saver.save('d', { newVersion: true })
  else if (action === 'discarding') notice.discard!()
  else next.edit({ body: body('Short') })
  assert.deepEqual([before, notice.signal?.aborted], [false, true])
})

test('refused words and the reason reopen offline before the server check finishes', async () => {
  const storage = await turnedDown()
  const gate = Promise.withResolvers<void>()
  const next = page(storage, { check: gate.promise })
  const restoring = next.saver.restore()
  const early = [next.shown(), next.saver.state('d').state, (next.events[0]?.error as Error | undefined)?.message]
  gate.resolve()
  await restoring
  assert.deepEqual(early, [mine, 'refused', reason])
  assert.equal(next.events.length, 1)
  assert.equal(next.calls.length, 0)
})
