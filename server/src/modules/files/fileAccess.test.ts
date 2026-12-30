import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileAccess, mayAttachFile, mayRestorePicture, versionPictureAccess } from './fileAccess.ts'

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

test('a picture in history opens through its version', () => {
  const picture = { ...self, binding: { ...self.binding, everHeld: true } }
  const requested = { document: 'd', version: 3 }
  const version = { ...scoped, ...requested, state: 'readable', listing: 'checkedAtSave' } as const
  assert.equal(fileAccess(reader, picture, checked), true)
  assert.equal(fileAccess(reader, picture, none), false)
  assert.equal(mayAttachFile(reader, picture, none, destination), false)
  assert.equal(versionPictureAccess(reader, picture, requested, version), true)
  assert.equal(fileAccess(reader, picture, none), false)
  assert.equal(versionPictureAccess(reader, self, requested, version), false)
  assert.equal(versionPictureAccess(null, picture, requested, version), false)
  const hidden = { ...none, holders: [closed] }
  assert.equal(fileAccess(reader, picture, hidden), false)
  assert.equal(versionPictureAccess(reader, picture, requested, version), true)
  assert.equal(mayAttachFile(reader, picture, hidden, { ...destination, target: { kind: 'run', id: 'r' } }), false)
  for (const change of [{ state: 'deleted' }, { state: 'denied' }, { workspace: 'other' }, { file: 'other' }, { person: 'other' }, { document: 'other' }, { version: 2 }, { version: 0 }] as const) {
    assert.equal(versionPictureAccess(reader, picture, requested, { ...version, ...change }), false)
  }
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

test('history keeps the original file provenance', () => {
  const requested = { document: 'd', version: 3 }
  const proof = { ...scoped, ...requested, state: 'readable', listing: 'checkedAtSave' } as const
  const copy = { ...upload, source: 'export', binding: { kind: 'copy', original: document } } as const
  const result = { ...upload, source: 'run', binding: { kind: 'result', verifiedAtRequest: true, verifiedAtTake: false } } as const
  for (const file of [copy, result]) {
    assert.equal(versionPictureAccess(reader, file, requested, proof), false)
    assert.equal(versionPictureAccess(reader, { ...upload, source: file.source }, requested, proof), false)
    assert.equal(versionPictureAccess(reader, malformed({ ...file, binding: { kind: 'historyPicture' } }), requested, proof), false)
  }
})

const requestedVersion = { document: 'd', version: 3 }
const listed = { ...scoped, ...requestedVersion, state: 'readable', listing: 'checkedAtSave' } as const
const prior = { ...listed, listing: 'serverListed' } as const
const legacyPicture = { ...upload, binding: { kind: 'legacy' } } as const
const restore = { ...destination, version: 3, operation: 'restoreWholeVersion' } as const

test('a version shows the pictures it listed when it was saved', () => {
  assert.equal(versionPictureAccess(reader, legacyPicture, requestedVersion, prior), true)
  assert.equal(versionPictureAccess(reader, legacyPicture, requestedVersion, listed), false)
  assert.equal(versionPictureAccess(reader, upload, requestedVersion, prior), false)
  for (const listing of [undefined, null, 'client', true]) {
    const unverified = { ...listed, listing } as typeof listed
    assert.equal(versionPictureAccess(reader, upload, requestedVersion, unverified), false)
    assert.equal(versionPictureAccess(reader, legacyPicture, requestedVersion, unverified), false)
  }
  assert.equal(fileAccess(reader, legacyPicture, none), false)
})

test('a converted picture follows access to its original', () => {
  const copy = { ...upload, id: 'copy', source: 'export', binding: { kind: 'copy', original: { kind: 'file', id: 'f' } } } as const
  const conversion = { ...listed, file: copy.id }
  const historical = { record: upload, version: listed }
  const live = { record: upload, live: checked }
  assert.equal(versionPictureAccess(reader, copy, requestedVersion, conversion), false)
  assert.equal(versionPictureAccess(reader, copy, requestedVersion, conversion, historical), true)
  assert.equal(versionPictureAccess(reader, copy, requestedVersion, listed, historical), true)
  assert.equal(versionPictureAccess(reader, copy, requestedVersion, conversion, live), true)
  assert.equal(versionPictureAccess(reader, copy, requestedVersion, conversion, { ...live, live: none }), false)
  assert.equal(versionPictureAccess(reader, copy, requestedVersion, conversion, { ...live, record: { ...upload, id: 'different' } }), false)
  assert.equal(versionPictureAccess(reader, copy, requestedVersion, conversion, { ...live, live: { ...checked, person: 'other' } }), false)
  for (const change of [{ document: 'other' }, { version: 4 }, { file: 'other' }]) {
    assert.equal(versionPictureAccess(reader, copy, requestedVersion, conversion, { record: upload, version: { ...listed, ...change } }), false)
  }
  assert.equal(versionPictureAccess(reader, copy, requestedVersion, { ...conversion, state: 'deleted' }, live), false)
  assert.equal(fileAccess(reader, copy, { ...none, file: copy.id }), false)
  assert.equal(mayRestorePicture(reader, copy, conversion, { ...restore, file: copy.id }), false)
})

test('restoring a whole version returns its pictures to the same document', () => {
  assert.equal(mayRestorePicture(reader, upload, listed, restore), true)
  assert.equal(mayRestorePicture(reader, legacyPicture, prior, restore), true)
  assert.equal(mayRestorePicture(reader, legacyPicture, listed, restore), false)
  assert.equal(mayRestorePicture(reader, upload, { ...listed, state: 'denied' }, restore), false)
  assert.equal(mayRestorePicture(reader, upload, { ...listed, file: 'other' }, restore), false)
  assert.equal(mayRestorePicture(null, upload, listed, restore), false)
  assert.equal(mayAttachFile(reader, upload, none, destination), false)
  for (const change of [{ writable: false }, { person: 'other' }, { workspace: 'other' }, { target: { ...document, id: 'other' } }, { target: issue }, { file: 'other' }, { version: 4 }, { operation: 'undo' }, { operation: 'patch' }]) {
    assert.equal(mayRestorePicture(reader, upload, listed, { ...restore, ...change } as typeof restore), false)
  }
})
