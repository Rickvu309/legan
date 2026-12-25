import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cloudflareDmarc } from './email.ts'

const verdict = (result: string) => cloudflareDmarc([{ name: 'authentication-results', value: `mx.cloudflare.net; ${result}` }], 'khachhang.vn')

test('spaces around an equals sign change nothing in the result of the check', () => {
  for (const result of ['dmarc=pass header.from=khachhang.vn', 'dmarc = pass header.from\t=  khachhang.vn', 'dkim=pass ; dmarc =pass header.from= khachhang.vn ']) assert.deepEqual(verdict(result), { pass: true }, result)
  assert.deepEqual(verdict('dmarc = fail header.from = khachhang.vn'), { pass: false, why: 'not_pass' })
  assert.deepEqual(verdict('dmarc = pass header.from = other.vn'), { pass: false, why: 'not_aligned' })
})
