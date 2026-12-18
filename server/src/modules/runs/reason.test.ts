import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertLinearWork } from '../../platform/testing/index.ts'
import { shortReason } from './reason.ts'

test('a reason keeps plain words and file names, and drops folders, secrets and stack lines', () => {
  assert.equal(shortReason(null), null)
  assert.equal(shortReason('   \n  at x (/a/b.js:1:1)'), null)
  assert.equal(shortReason('No real agent in stand-in mode.'), 'No real agent in stand-in mode.')
  assert.equal(shortReason('Read and/or write failed'), 'Read and/or write failed')
  assert.equal(shortReason('Cannot read C:\\Users\\someone\\Desktop\\report.md'), 'Cannot read report.md')
  assert.equal(shortReason('Cannot read ~/work/notes.txt (denied)'), 'Cannot read notes.txt (denied)')
  assert.equal(shortReason('See https://docs.example.com/errors for help'), 'See https://docs.example.com/errors for help')
  assert.equal(shortReason('Auth failed: Bearer abc.def.ghi'), 'Auth failed: [hidden]')
  assert.equal(shortReason('Bad config token=abcdef123456'), 'Bad config token=[hidden]')
  assert.equal(shortReason('Traceback (most recent call last):\n  File "x.py", line 1\nValueError: bad year'), 'ValueError: bad year')
  const long = shortReason('word '.repeat(80)) ?? ''
  assert.ok(long.length <= 140 && long.endsWith('word…'), long)
})

test('a reason does bounded work on a long error', () => {
  assertLinearWork('shortReason', size => () => shortReason('/a'.repeat(size) + ' x'.repeat(size)), 2000)
})
