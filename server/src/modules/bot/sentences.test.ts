import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sentencesOf } from './sentences.ts'

const cut = (text: string) => sentencesOf(text).map(({ from, to }) => text.slice(from, to))

test('a message is cut where a sentence surely ends, in English, Vietnamese and Chinese', () => {
  assert.deepEqual(cut('  Always show me a draft first. Thanks!\nCan you do that? Yes  '), ['Always show me a draft first.', 'Thanks!', 'Can you do that?', 'Yes'])
  assert.deepEqual(cut('Luôn cho tôi xem bản nháp trước. Đừng gửi vào thứ Sáu nhé. Ạ thế thôi'), ['Luôn cho tôi xem bản nháp trước.', 'Đừng gửi vào thứ Sáu nhé.', 'Ạ thế thôi'])
  assert.deepEqual(cut('先给我看草稿。不要直接发送。'), ['先给我看草稿。', '不要直接发送。'])
  assert.deepEqual(cut(' \n '), [])
})

test('in doubt it stays one sentence, so that no part of it can say the opposite', () => {
  for (const text of [
    'never send without asking',
    'Never\nsend without asking',
    'Never send to Mr. An Without asking',
    'Never send to Assoc. Prof. Minh without asking',
    'Never send to ThS. Nam or TP. HCM without asking',
    'Never after 9 p.m. Send it later',
    'Never before 9. Send it later',
    'Never... Send without asking',
    'Never… Send without asking',
    'Never send to Yahoo! Japan without asking',
    'Never send. without asking',
    'Never write "Dear sir. Send it" to a client',
    'Never write “Dear sir. Send it” to a client',
    'Never write \'Dear sir. Send it\' to a client',
    'Never (I said it before. Twice) send without asking',
    'Never use approx. Numbers in a memo',
    'Never open legan.app. It is slow',
    'NEVER SEND. WITHOUT ASKING',
    'Do not:\n- Send without asking\n- Delete',
  ]) assert.deepEqual(cut(text), [text])
})

test('quotes and brackets keep a sentence whole until they are closed', () => {
  for (const [text, parts] of [
    ['Never write "stop. Go" there. Thanks', ['Never write "stop. Go" there.', 'Thanks']],
    ['Never write “stop. Go” there. Thanks', ['Never write “stop. Go” there.', 'Thanks']],
    ['Never write «stop. Go» there. Thanks', ['Never write «stop. Go» there.', 'Thanks']],
    ['Never write [stop. Go] there. Thanks', ['Never write [stop. Go] there.', 'Thanks']],
    ['Never write ‘stop. Go’ there. Thanks', ['Never write ‘stop. Go’ there.', 'Thanks']],
    ["Never write 'stop! Go' there. Thanks", ["Never write 'stop! Go' there.", 'Thanks']],
    ["'先给我看'。不要直接发送。", ["'先给我看'。", '不要直接发送。']],
    ["Don't send it there. Thanks", ["Don't send it there.", 'Thanks']],
    ['Stop there) now. Thanks', ['Stop there) now.', 'Thanks']],
    ['Send it. “Today” is fine. Thanks', ['Send it.', '“Today” is fine.', 'Thanks']],
    ['Go! (Now) it starts there. Thanks', ['Go!', '(Now) it starts there.', 'Thanks']],
  ] as const) assert.deepEqual(cut(text), parts, text)
})

test('a very long text is cut in step with its length', () => {
  const size = 100_000
  for (const part of ['. A', 'Send it there. ', 'Yes! “', "Send 'it there. ", '。“', 'a', '"', "'", ' ']) {
    const text = `${part.repeat(size / part.length)} there. Thanks`
    const from = performance.now()
    sentencesOf(text)
    assert.ok(performance.now() - from < 5000, JSON.stringify(part))
  }
})
