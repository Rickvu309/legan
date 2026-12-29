import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pastedLines } from './pastedLines.ts'

test('a pasted list becomes one entry per line without its bullets, numbers and boxes', () => {
  assert.deepEqual(pastedLines('- One\n* Two\r\n\n3. Three\n- [ ] Four\n[x] Năm\n2 hours pass\n-5 °C is refused'), ['One', 'Two', 'Three', 'Four', 'Năm', '2 hours pass', '-5 °C is refused'])
})
