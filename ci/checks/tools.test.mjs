import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { COPY, LIST, render } from '../tools.mjs'
import { check } from './tools.mjs'

const TOOLS = [{ id: 'memo', name: 'Memo', result: 'Word', kind: 'document', template: 'house', inputs: [{ id: 'reader', label: 'Reader' }], rules: ['Secret rule'], checks: 'secret checks' }]

test('the app’s copy of the tools must match the list, and holds no rules', t => {
  const root = mkdtempSync(join(tmpdir(), 'legan-tools-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  write(LIST, JSON.stringify(TOOLS))
  assert.deepEqual(check({ root }), [`${COPY} is missing.`])
  write(COPY, render(TOOLS))
  assert.deepEqual(check({ root }), [])
  assert.doesNotMatch(render(TOOLS), /secret|"kind"|"template"/i)
  write(LIST, JSON.stringify([{ ...TOOLS[0], name: 'Client memo' }]))
  assert.deepEqual(check({ root }), [`${COPY} differs from ${LIST}.`])
})
