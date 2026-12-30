import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { STORES } from './onDevice.ts'
import { ASKS, FIELDS, FORMAT, OPS, SAID, SLICES } from './stored.ts'
import type { Content, KeptDocument, Slice, StoredDrafts } from './stored.ts'
import form from './storedForm.json' with { type: 'json' }

const loads = (file: string) => [...readFileSync(new URL(file, import.meta.url), 'utf8').matchAll(/^(?:import|export) (?!type ).*? from '([^']+)'/gm)].map(([, from]) => from)

test('reading what is stored loads nothing of sync, so the page of text left behind stays small', () => {
  assert.deepEqual([loads('./stored.ts'), loads('./leftText.ts'), loads('./typedText.ts')], [['./device.ts'], ['../activity/index.ts', './device.ts', './stored.ts', './typedText.ts'], ['./stored.ts']])
  assert.deepEqual([loads('./device.ts'), loads('../activity/index.ts')], [[], []])
})

const DOCUMENT: Record<keyof KeptDocument, true> = { requestId: true, baseRev: true, content: true, base: true, conflict: true, at: true, refused: true }
const CONTENT: Record<keyof Content, true> = { body: true, slides: true, title: true }
const BESIDE: Record<Exclude<keyof StoredDrafts, Slice>, true> = { over: true }
const WRAPPER = [...Object.keys(BESIDE), 'format', 'changes']
const NO_TEXT = ['back', 'sent']

test('every store the app writes under legan.drafts. is on the list, or holds no text', () => {
  const src = new URL('../../', import.meta.url)
  const files = globSync('**/*.{ts,tsx}', { cwd: src }).filter(file => !/\.test\.|\.stories\.|\/testing\//.test(file))
  const found = files.flatMap(file => [...readFileSync(new URL(file, src), 'utf8').matchAll(/(?:legan\.drafts\.|\$\{PREFIX\})([a-zA-Z]+)/g)].map(([, store]) => store!))
  assert.deepEqual([...new Set(found)].toSorted(), [...STORES, ...NO_TEXT].toSorted(), 'A new store of unsent text goes into STORES in onDevice.ts and into storedForm.json. One that holds no text goes into NO_TEXT here.')
})

test('storedForm.json names every form of unsent text this version reads, so a rollback knows what an older one would delete', () => {
  const reads = { format: [String(FORMAT)], stores: STORES, wrapper: WRAPPER, drafts: SLICES, ops: OPS, fields: FIELDS, asks: ASKS, what: SAID.what, why: SAID.why, document: DOCUMENT, content: CONTENT }
  const names = (all: object) => (Array.isArray(all) ? all : Object.keys(all)).toSorted()
  const sorted = (all: Record<string, object>) => Object.fromEntries(Object.entries(all).map(([kind, one]) => [kind, names(one)]))
  assert.deepEqual(sorted(form), sorted(reads), 'Unsent text has a new form. Add the new name to storedForm.json in this change, and nothing else: see section 3 of docs/LEGAN-DEPLOY.md.')
})
