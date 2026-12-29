import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { notOpened } from './agent.ts'
import { ConvertError } from './convert.ts'
import { OVER_LIMIT, TIMEOUT } from './files.ts'
import { setup } from './testing/documents.ts'

for (const [reason, status, code, message] of [
  [TIMEOUT, 503, 'document_open_timeout', 'It took too long to open this document. Try again. If it happens again, split it into two documents.'],
  [OVER_LIMIT, 422, 'document_over_limit', 'This document is too large for Legan to work on. Split it into two documents.'],
] as const) {
  test(`opening a document explains the converter’s ${reason} result`, () => {
    const error = notOpened(new ConvertError(reason))
    assert.ok(error instanceof HttpError)
    assert.deepEqual([error.status, error.code, error.message], [status, code, message])
  })
}

test('a download that took too long asks the person to try again', async t => {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  t.mock.method(s.records, 'get', async () => { throw new ConvertError(TIMEOUT) })
  await assert.rejects(s.documents.exportFor(accountId, 'doc-1'), {
    status: 422, code: 'document_too_slow', message: 'It took too long to make this file. Try again. If it happens again, split the document in two.',
  })
})
