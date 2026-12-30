import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileAccess, mayAttachFile } from './fileAccess.ts'

const reader = { workspace: 'w', person: 'p', role: 'Member' } as const
const upload = { workspace: 'w', id: 'f', source: 'upload', binding: { kind: 'upload', uploader: 'other', everHeld: true } } as const
const issue = { kind: 'issue', id: 'i' } as const
const document = { kind: 'document', id: 'd' } as const
const readable = { ...issue, state: 'readable' } as const
const closed = { ...document, state: 'denied' } as const
const scoped = { workspace: 'w', person: 'p', file: 'f' }
const checked = { ...scoped, holders: [readable], original: null } as const
const none = { ...checked, holders: [] } as const
const self = { ...upload, binding: { kind: 'upload', uploader: 'p', everHeld: false } } as const
const destination = { ...scoped, target: document, writable: true } as const
const malformed = (value: unknown) => value as Parameters<typeof fileAccess>[1]

test('a draft file belongs to its uploader until it is attached', () => {
  assert.equal(fileAccess(reader, self, none), true)
  assert.equal(fileAccess(reader, { ...self, binding: { ...self.binding, uploader: 'other' } }, none), false)
  assert.equal(fileAccess(null, self, none), false)
  assert.equal(fileAccess(reader, self, checked), false)
})

test('an attached file opens through a record the reader can open', () => {
  assert.equal(fileAccess(reader, upload, none), false)
  assert.equal(fileAccess(reader, upload, checked), true)
  for (const state of ['deleted', 'denied'] as const) {
    const unavailable = { ...document, state }
    assert.equal(fileAccess(reader, upload, { ...checked, holders: [unavailable] }), false)
    assert.equal(fileAccess(reader, upload, { ...checked, holders: [unavailable, readable] }), true)
    assert.equal(fileAccess(reader, upload, { ...checked, holders: [readable, unavailable] }), true)
  }
})

test('file decisions follow the current issue and its attachment after undo', () => {
  const held = { ...self, binding: { ...self.binding, everHeld: true } }
  assert.equal(fileAccess(reader, held, none), false)
  for (const state of ['readable', 'denied', 'deleted', 'readable'] as const) {
    assert.equal(fileAccess(reader, held, { ...checked, holders: [{ ...issue, state }] }), state === 'readable')
  }
})

test('membership and evidence belong to the same person, workspace and file', () => {
  assert.equal(fileAccess(null, self, checked), false)
  assert.equal(fileAccess(reader, null, checked), false)
  assert.equal(fileAccess(reader, self, null), false)
  assert.equal(fileAccess({ ...reader, workspace: 'elsewhere' }, self, checked), false)
  assert.equal(fileAccess(reader, { ...self, workspace: 'elsewhere' }, checked), false)
  for (const mismatch of [{ workspace: 'other' }, { person: 'other' }, { file: 'other' }]) {
    assert.equal(fileAccess(reader, upload, { ...checked, ...mismatch }), false)
    assert.equal(mayAttachFile(reader, self, none, { ...destination, ...mismatch }), false)
  }
})

test('a file from before opens for whoever reads a living holder, and belongs to the workspace owner while it has none', () => {
  const legacy = { ...upload, binding: { kind: 'legacy' } } as const
  const deleted = { ...issue, state: 'deleted' } as const
  for (const role of ['Owner', 'Admin', 'Member', 'Guest'] as const) {
    const who = { ...reader, role }
    assert.equal(fileAccess(who, legacy, checked), true)
    assert.equal(fileAccess(who, legacy, { ...checked, holders: [closed, readable] }), true)
    assert.equal(fileAccess(who, legacy, { ...checked, holders: [closed] }), false)
    assert.equal(fileAccess(who, legacy, { ...checked, holders: [closed, deleted] }), false)
    for (const holders of [[], [deleted]]) assert.equal(fileAccess(who, legacy, { ...checked, holders }), role === 'Owner')
    assert.equal(mayAttachFile(who, legacy, none, destination), role === 'Owner')
    assert.equal(mayAttachFile(who, legacy, { ...checked, holders: [closed] }, destination), false)
  }
  assert.equal(fileAccess({ ...reader, role: 'Owner' }, upload, none), false)
})

test('a file that Legan made opens through what holds it', () => {
  const made = { ...upload, source: 'run', binding: { kind: 'held' } } as const
  for (const role of ['Owner', 'Member'] as const) {
    assert.equal(fileAccess({ ...reader, role }, made, checked), true)
    assert.equal(fileAccess({ ...reader, role }, made, none), false)
    assert.equal(fileAccess({ ...reader, role }, made, { ...checked, holders: [closed] }), false)
    assert.equal(fileAccess({ ...reader, role }, { ...made, source: 'upload' }, checked), false)
  }
})

test('finished results rely on their own holders after both source checks', () => {
  const binding = { kind: 'result', verifiedAtRequest: true, verifiedAtTake: true } as const
  const result = { ...upload, source: 'run', binding } as const
  const run = { kind: 'run', id: 'r', state: 'readable' } as const
  const held = { ...checked, holders: [run] }
  assert.equal(fileAccess(reader, result, held), true)
  const afterSourceDeletion = { ...held, holders: [run, { ...document, state: 'deleted' }] } as const
  assert.equal(fileAccess(reader, result, afterSourceDeletion), true)
  assert.equal(fileAccess(reader, result, none), false)
  assert.equal(fileAccess(reader, result, { ...held, holders: [{ ...run, state: 'deleted' }] }), false)
  assert.equal(fileAccess(reader, { ...result, binding: { ...binding, verifiedAtTake: false } }, held), false)
  assert.equal(fileAccess(reader, { ...result, binding: { ...binding, verifiedAtRequest: false } }, held), false)
})

test('text and document conversions follow the original through deletion and restoration', () => {
  for (const original of [document, { kind: 'file', id: 'original' }] as const) {
    const copy = { ...upload, source: 'export', binding: { kind: 'copy', original } } as const
    assert.equal(fileAccess(reader, copy, checked), false)
    assert.equal(fileAccess(reader, copy, { ...checked, original: { ...original, id: 'different', state: 'readable' } }), false)
    for (const state of ['readable', 'deleted', 'denied', 'readable'] as const) {
      assert.equal(fileAccess(reader, copy, { ...checked, original: { ...original, state } }), state === 'readable')
    }
  }
})

test('a converted earlier version follows access to that version', () => {
  const original = { kind: 'version', id: 'd', version: 3 } as const
  const copy = { ...upload, source: 'export', binding: { kind: 'copy', original } } as const
  const allowed = { ...original, state: 'readable' } as const
  assert.equal(fileAccess(reader, copy, { ...none, original: allowed }), true)
  assert.equal(fileAccess(reader, copy, { ...checked, original: { ...allowed, version: 2 } }), false)
  assert.equal(fileAccess(reader, copy, { ...checked, original: { ...allowed, state: 'denied' } }), false)
  assert.equal(fileAccess(reader, copy, { ...checked, original: { ...document, state: 'readable' } }), false)
})

test('a picture that was held before opens only while a record that shows it is open', () => {
  const picture = { ...self, binding: { ...self.binding, everHeld: true } }
  const hidden = { ...none, holders: [closed] }
  assert.equal(fileAccess(reader, picture, checked), true)
  for (const now of [none, hidden]) {
    assert.equal(fileAccess(reader, picture, now), false)
    assert.equal(mayAttachFile(reader, picture, now, destination), false)
  }
  assert.equal(fileAccess(reader, { ...upload, binding: { kind: 'legacy' } }, none), false)
  assert.equal(fileAccess(reader, { ...upload, id: 'copy', source: 'export', binding: { kind: 'copy', original: { kind: 'file', id: 'f' } } }, { ...none, file: 'copy' }), false)
})

test('channel files require verified attribution and a current holder', () => {
  const file = { ...upload, source: 'channel', binding: { kind: 'channel', attributed: true } } as const
  assert.equal(fileAccess(reader, file, checked), true)
  assert.equal(fileAccess(reader, file, none), false)
  assert.equal(fileAccess(reader, { ...file, binding: { kind: 'channel', attributed: false } }, checked), false)
})

test('file decisions require complete and consistent server facts', () => {
  for (const binding of [null, undefined, {}, { kind: 'legacy', everHeld: true }, { kind: 'held' }, { kind: 'upload', uploader: '' }, { kind: 'unknown' }, { kind: 'run', sources: [document] }, { kind: 'legacy', uploader: 'p' }]) {
    assert.equal(fileAccess({ ...reader, role: 'Owner' }, malformed({ ...self, binding }), checked), false)
  }
  const other = { ...readable, state: 'denied' } as const
  assert.equal(fileAccess(reader, upload, { ...checked, holders: [readable, other] }), false)
  assert.equal(fileAccess(reader, upload, { ...checked, original: closed }), false)
  const cycle = { kind: 'file', id: 'f' } as const
  const derived = { ...self, source: 'export', binding: { kind: 'copy', original: cycle } } as const
  assert.equal(fileAccess(reader, derived, { ...checked, original: { ...cycle, state: 'readable' } }), false)
})

test('attaching a file uses access to the file and a writable destination', () => {
  assert.equal(mayAttachFile(reader, upload, none, destination), false)
  assert.equal(mayAttachFile(reader, upload, checked, destination), true)
  assert.equal(mayAttachFile(reader, self, none, destination), true)
  assert.equal(mayAttachFile(reader, self, none, null), false)
  assert.equal(mayAttachFile(reader, self, none, { ...destination, writable: false }), false)
  const proposed = { ...checked, holders: [{ ...document, state: 'readable' }] } as const
  assert.equal(mayAttachFile(reader, upload, proposed, destination), false)
})

test('restoring an attachment uses the access a person already has', () => {
  const gone = { ...document, state: 'deleted' } as const
  const before = { ...checked, holders: [gone] }
  assert.equal(mayAttachFile(reader, upload, before, destination), false)
  assert.equal(mayAttachFile(reader, upload, { ...before, holders: [gone, readable] }, destination), true)
  assert.equal(mayAttachFile(reader, upload, { ...before, holders: [gone, readable] }, { ...destination, writable: false }), false)
})

test('a new link is decided the same way for every kind of destination', () => {
  for (const kind of ['issue', 'chat', 'mail', 'document', 'project', 'run'] as const) {
    const target = { kind, id: 'new' }
    const change = { ...destination, target }
    const proposed = { ...checked, holders: [{ ...target, state: 'readable' }] } as const
    assert.equal(mayAttachFile(reader, upload, proposed, change), false, kind)
    assert.equal(mayAttachFile(reader, upload, checked, change), true, kind)
    assert.equal(mayAttachFile(reader, upload, checked, { ...change, writable: false }), false, kind)
  }
})
