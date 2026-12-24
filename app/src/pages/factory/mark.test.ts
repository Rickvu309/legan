import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { contentMark } from './mark.ts'

test('the app marks content exactly as the server does, so "Edited since revision 2" is never wrong', () => {
  const server = readFileSync(join(import.meta.dirname, '../../../../server/src/modules/factory/mark.ts'), 'utf8')
  assert.equal(readFileSync(join(import.meta.dirname, 'mark.ts'), 'utf8'), server)
})

test('the app and the server follow one rule for which criterion a work order carries', () => {
  const server = readFileSync(join(import.meta.dirname, '../../../../server/src/modules/factory/lasting.ts'), 'utf8')
  assert.equal(readFileSync(join(import.meta.dirname, 'lasting.ts'), 'utf8'), server)
})

test('a mark ignores the order of fields and missing fields, and sees every change of text', () => {
  const body = [{ id: 'a', type: 'p', text: 'Nhắc khách hàng' }]
  assert.equal(contentMark({ title: 'x', body }), contentMark({ body: [{ text: 'Nhắc khách hàng', type: 'p', id: 'a', html: undefined }], title: 'x' }))
  assert.notEqual(contentMark({ title: 'x', body }), contentMark({ title: 'x', body: [{ ...body[0], text: 'Nhắc khách hàng.' }] }))
  assert.notEqual(contentMark(['a', 'b']), contentMark(['b', 'a']))
})
