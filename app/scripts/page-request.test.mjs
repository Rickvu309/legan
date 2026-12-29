import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { decodePart, pageRequest } from './page-request.mjs'

test('a bad path gets 400 and the same handler can still serve a file', () => {
  const handle = pageRequest((path, res) => {
    assert.equal(path, '/page-request.mjs')
    res.writeHead(200)
    res.end(readFileSync(new URL('.' + path, import.meta.url), 'utf8'))
  })
  const request = url => {
    const reply = {}
    handle({ url }, {
      writeHead(status) { reply.status = status },
      end(body) { reply.body = body },
    })
    return reply
  }
  for (const path of ['/%', '/%E0%A4', '/%00']) assert.equal(request(path).status, 400)
  const file = request('/page%2Drequest.mjs?cache=%')
  assert.equal(file.status, 200)
  assert.match(file.body, /export function pageRequest/)
})

test('paths and heading names decode once and invalid escapes leave no decoded value', () => {
  for (const value of ['/%', '/%E0%A4', '/%00', '50%']) assert.equal(decodePart(value), null)
  assert.equal(decodePart('/50%25'), '/50%')
  assert.equal(decodePart('/%2520'), '/%20')
  assert.equal(decodePart('%C4%90%E1%BB%81'), 'Đề')
})

test('the guide can still listen for a reload request closing', () => {
  const request = { url: '/__reload' }
  const handle = pageRequest((path, response, original) => {
    assert.equal(path, '/__reload')
    assert.equal(original, request)
  })
  handle(request, {})
})
