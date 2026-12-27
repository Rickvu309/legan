import assert from 'node:assert/strict'
import { test } from 'node:test'
import { automaticReasons, cloudflareDmarc, headerFields, namesRecipient } from './email.ts'

const verdict = (result: string) => cloudflareDmarc([{ name: 'authentication-results', value: `mx.cloudflare.net; ${result}` }], 'khachhang.vn')

test('spaces around an equals sign change nothing in the result of the check', () => {
  for (const result of ['dmarc=pass header.from=khachhang.vn', 'dmarc = pass header.from\t=  khachhang.vn', 'dkim=pass ; dmarc =pass header.from= khachhang.vn ']) assert.deepEqual(verdict(result), { pass: true }, result)
  assert.deepEqual(verdict('dmarc = fail header.from = khachhang.vn'), { pass: false, why: 'not_pass' })
  assert.deepEqual(verdict('dmarc = pass header.from = other.vn'), { pass: false, why: 'not_aligned' })
})

test('very long headers are read in step with their length', () => {
  for (const part of [' ', '\t', '= ', ' =', '\r\n ', 'a,']) {
    const long = part.repeat(240_000 / part.length)
    const raw = Buffer.from(['Authentication-Results: mx.cloudflare.net; dmarc=pass', 'To: An', 'Auto-Submitted: no'].map(line => `${line}${long}x`).join('\r\n').slice(0, 256 * 1024))
    const from = performance.now()
    const fields = headerFields(raw)
    cloudflareDmarc(fields, 'khachhang.vn')
    automaticReasons(fields)
    namesRecipient(fields, 'task@in.legan.app')
    assert.ok(performance.now() - from < 5000, JSON.stringify(part))
  }
})
