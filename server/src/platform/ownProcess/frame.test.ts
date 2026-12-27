import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readRequest, requestHead, REQUEST_HEAD_BYTES } from './frame.ts'

test('the header counts UTF-8 bytes and the worker receives an independent file at every split', () => {
  const job = 0xffffffff
  for (const kind of ['', 'txt', 'Đọc 📖', 'a\0b']) {
    for (const body of [Buffer.alloc(0), Buffer.from([0, 255, 8, 127])]) {
      const head = requestHead(job, kind, body.length)
      const expected = Buffer.alloc(REQUEST_HEAD_BYTES)
      expected.writeUInt32LE(job, 0)
      expected.writeUInt32LE(Buffer.byteLength(kind), 4)
      expected.writeUInt32LE(body.length, 8)
      assert.deepEqual(head, Buffer.concat([expected, Buffer.from(kind)]))
      const message = Buffer.concat([head, body])
      for (let at = 0; at <= message.length; at++) {
        const parts = [message.subarray(0, at), message.subarray(at)]
        const read = readRequest(parts, message.length, head.length)
        assert.deepEqual(read, { job, kind, bytes: new Uint8Array(body) })
        assert.equal(read.bytes.buffer.byteLength, body.length)
        assert.notEqual(read.bytes.buffer, message.buffer)
      }
    }
  }
})

test('the worker only joins the header, even when a file spans many chunks', t => {
  const head = requestHead(1, 'docx', 64 * 1024)
  const chunks = [head, ...Array.from({ length: 64 }, (_, i) => Buffer.alloc(1024, i))]
  const joined = t.mock.method(Buffer, 'concat')
  const { bytes } = readRequest(chunks, head.length + 64 * 1024, head.length)
  joined.mock.restore()
  assert.equal(bytes.length, 64 * 1024)
  assert.deepEqual(bytes, new Uint8Array(Buffer.concat(chunks.slice(1))))
  assert.ok(joined.mock.calls.every(call => call.result!.length <= head.length))
})
