import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { STORES } from './onDevice.ts'
import { ASKS, FIELDS, FORMAT, OPS, SAID, SLICES } from './stored.ts'
import type { Content, KeptDocument } from './stored.ts'
import form from './storedForm.json' with { type: 'json' }

const loads = (file: string) => [...readFileSync(new URL(file, import.meta.url), 'utf8').matchAll(/^(?:import|export) (?!type ).*? from '([^']+)'/gm)].map(([, from]) => from)

test('reading what is stored loads nothing of sync, so the page of text left behind stays small', () => {
  assert.deepEqual([loads('./stored.ts'), loads('./leftText.ts')], [['./device.ts'], ['./device.ts', './stored.ts']])
  assert.deepEqual(loads('./device.ts'), [])
})

const DOCUMENT: Record<keyof KeptDocument, true> = { requestId: true, baseRev: true, content: true, base: true, conflict: true, at: true }
const CONTENT: Record<keyof Content, true> = { body: true, slides: true, title: true }

test('storedForm.json names every form of unsent text this version reads, so a rollback knows what an older one would delete', () => {
  const reads = { format: [String(FORMAT)], stores: STORES, drafts: SLICES, ops: OPS, fields: FIELDS, asks: ASKS, what: SAID.what, why: SAID.why, document: DOCUMENT, content: CONTENT }
  const names = (all: object) => (Array.isArray(all) ? all : Object.keys(all)).toSorted()
  const sorted = (all: Record<string, object>) => Object.fromEntries(Object.entries(all).map(([kind, one]) => [kind, names(one)]))
  assert.deepEqual(sorted(form), sorted(reads), 'Unsent text has a new form. Add the new name to storedForm.json in this change, and nothing else: see section 3 of docs/LEGAN-DEPLOY.md.')
})
