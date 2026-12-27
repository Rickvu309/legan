import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fitSession, SESSION_BYTES, sessionForWrite } from './fit.ts'
import type { Activity } from './fold.ts'

const MAX = 100_000
const at = (i: number) => new Date(Date.UTC(2026, 11, 22, 9, 0, i)).toISOString()
const size = (list: readonly Activity[]) => Buffer.byteLength(JSON.stringify(list))
const step = (runId: string, i: number, tool = 'Read', state: 'active' | 'done' | 'failed' = 'done'): Activity =>
  ({ id: `${runId}:s${i}`, runId, at: at(i), type: 'action', action: { tool, label: 'Đọc hợp đồng thuê văn phòng', detail: `tệp/hợp-đồng-${i}.md`, state } })
const steps = (runId: string, n: number) => Array.from({ length: n }, (_, i) => step(runId, i))
const said = (runId: string, type: Activity['type'], body: string, id: string = type): Activity => ({ id: `${runId}-${id}`, runId, at: at(0), type, body })

test('a session under the limit is left exactly as it is', () => {
  const list = [said('a', 'prompt', 'Đọc'), ...steps('a', 100), said('a', 'response', 'Xong.')]
  assert.deepEqual(fitSession(list, MAX), list)
})

test('writing a session that fits reads the body only once to store and show it', () => {
  let reads = 0
  const reply: Activity = {
    ...said('a', 'response', ''),
    get body() {
      reads++
      return 'Đã đọc.'
    },
  }
  const { stored, shown } = sessionForWrite([reply])
  assert.equal(reads, 1)
  assert.equal(JSON.parse(stored)[0].body, 'Đã đọc.')
  assert.equal(shown[0], reply)
})

test('the full conversation is stored even when one more byte makes the visible reply shorter', () => {
  const reply = said('a', 'response', 'Đã đọc. 📖')
  const atLimit = { ...reply, body: reply.body + 'x'.repeat(SESSION_BYTES - size([reply])) }
  assert.equal(sessionForWrite([atLimit]).shown[0], atLimit)
  const over = [{ ...atLimit, body: atLimit.body + 'x' }]
  const { stored, shown } = sessionForWrite(over)
  assert.equal(Buffer.byteLength(stored), SESSION_BYTES + 1)
  assert.equal(stored, JSON.stringify(over))
  assert.deepEqual(shown, fitSession(over))
  assert.ok(size(shown) <= SESSION_BYTES)
})

test('the oldest finished steps become one line per run, and everything a person reads stays', () => {
  const kept = [
    said('a', 'prompt', 'Đọc tất cả'), said('a', 'elicitation', 'Năm nào?'), said('b', 'prompt', '2026'),
    said('b', 'thought', 'Đang đọc.'), said('b', 'error', 'Không mở được tệp.'), said('b', 'response', 'Tổng là 42.'),
  ]
  const made = step('a', 3, 'Write')
  const failed = step('b', 5, 'Read', 'failed')
  const now = step('b', 9999, 'Read', 'active')
  const fitted = fitSession([kept[0]!, ...steps('a', 300), made, kept[1]!, kept[2]!, kept[3]!, failed, ...steps('b', 900), kept[4]!, now, kept[5]!], MAX)
  assert.ok(size(fitted) <= MAX, `${size(fitted)} bytes`)
  for (const a of [...kept, made, failed, now]) assert.ok(fitted.includes(a), a.id)
  const lines = fitted.filter(a => a.action?.folded)
  assert.deepEqual(lines.map(a => [a.runId, a.action?.folded]), [['a', { tools: { Read: 300 }, failed: 0 }], ['b', { tools: { Read: Number(lines[1]?.action?.label.split(' ')[0]) }, failed: 0 }]])
  assert.equal(lines[0]?.action?.label, '300 earlier steps')
  assert.equal(fitted[1], lines[0])
  const left = fitted.filter(a => a.runId === 'b' && a.type === 'action' && !a.action?.folded && a !== failed && a !== now)
  assert.deepEqual(left, steps('b', 900).slice(900 - left.length), 'the newest steps stay')
  assert.equal(left.length + (lines[1]?.action?.folded?.tools['Read'] ?? 0), 900)
})

test('the limit counts bytes, so Vietnamese text is trimmed earlier than its length says', () => {
  const list = [said('a', 'prompt', 'Đọc'), ...steps('a', 600), said('a', 'response', 'Được rồi. '.repeat(100))]
  const max = JSON.stringify(list).length
  assert.ok(size(list) > max)
  const fitted = fitSession(list, max)
  assert.ok(size(fitted) <= max)
  assert.equal((fitted[1]?.action?.folded?.tools['Read'] ?? 0) > 0, true)
})

test('steps that wrote files or failed go only when the look-ups were not enough', () => {
  const writes = Array.from({ length: 900 }, (_, i) => step('a', i, i % 10 ? 'Edit' : 'Read', i % 100 === 1 ? 'failed' : 'done'))
  const fitted = fitSession(writes, MAX)
  assert.ok(size(fitted) <= MAX)
  assert.equal(fitted.filter(a => a.action?.tool === 'Read').length, 0)
  assert.ok((fitted[0]?.action?.folded?.failed ?? 0) > 0)
  assert.equal(fitted.at(-1), writes.at(-1))
})

test('long replies are shortened oldest first with a line that says so, and the newest answer stays whole', () => {
  const replies = Array.from({ length: 6 }, (_, i) => said(`r${i}`, 'response', 'Điều khoản thanh toán. '.repeat(1000)))
  const fitted = fitSession(replies, MAX)
  assert.ok(size(fitted) <= MAX)
  assert.equal(fitted.length, 6)
  assert.match(fitted[0]?.body ?? '', /^Điều khoản .*This text is shortened here/s)
  assert.equal(fitted.at(-1), replies.at(-1))
})

test('one text that is over the limit by itself is shortened, never cut inside a character, and nothing else is lost', () => {
  const list = [said('a', 'prompt', 'Viết'), said('a', 'response', '😀'.repeat(60_000))]
  const fitted = fitSession(list, MAX)
  assert.equal(fitted[0], list[0])
  assert.ok(size(fitted) < 20_000)
  assert.ok(fitted[1]?.body?.isWellFormed())
})

test('whatever the list holds, it fits', () => {
  const list = Array.from({ length: 5000 }, (_, i) => said(`r${i}`, i % 2 ? 'prompt' : 'response', `Câu hỏi số ${i}`))
  const fitted = fitSession(list, MAX)
  assert.ok(size(fitted) <= MAX)
  assert.equal(fitted.at(-1), list.at(-1))
})
