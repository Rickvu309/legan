import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chunks, inputPaths, titleFrom } from './text.ts'

const FALLBACK = 'Request from Telegram'
const title = (text: string) => titleFrom(null, text, FALLBACK)

test('a message title is its first sentence', () => {
  assert.equal(title('Write report.md, a three-sentence staff note. Keep it short.'), 'Write report.md, a three-sentence staff note')
  assert.equal(title('Can you check the lease? It ends Friday.'), 'Can you check the lease?')
  assert.equal(title('Làm báo cáo tháng 12'), 'Làm báo cáo tháng 12')
  assert.equal(title('Rà soát hợp đồng thuê nhà trước thứ Sáu. Gửi lại cho mình nhé.'), 'Rà soát hợp đồng thuê nhà trước thứ Sáu')
  assert.equal(title('\n\n  Soạn slide giới thiệu\nThêm số liệu quý 4'), 'Soạn slide giới thiệu')
})

test('a long first sentence is cut at a word with an ellipsis, never mid-word, on a comma or an open quote', () => {
  const english = title('Write report.md, a three-sentence staff note about the new travel policy, the expense limits and the approval steps for every team')
  assert.equal(english, 'Write report.md, a three-sentence staff note about the new travel policy…')
  const vietnamese = title('Lập danh sách khách mời cho hội thảo tháng một của công ty gồm khách hàng lớn đối tác chiến lược và đại diện báo chí')
  assert.equal(vietnamese, 'Lập danh sách khách mời cho hội thảo tháng một của công ty gồm khách hàng lớn…')
  const quoted = title('Summarize the attached contract and the clause called “early termination fees and penalties for both parties” please')
  assert.equal(quoted, 'Summarize the attached contract and the clause called…')
  for (const cut of [english, vietnamese, quoted]) {
    assert.ok(cut.length <= 80, cut)
    assert.doesNotMatch(cut, /[,;:“"'([«]…$/)
  }
})

test('an email keeps its subject, and an empty message gets the fallback', () => {
  assert.equal(titleFrom('Re: Fwd: Hợp đồng thuê nhà', 'Xem giúp mình. Cảm ơn.', FALLBACK), 'Hợp đồng thuê nhà')
  assert.equal(title('   '), FALLBACK)
})

test('a title and a file name are cut between whole characters', () => {
  assert.equal(titleFrom(`x${'😀'.repeat(100)}`, '', 'f'), `x${'😀'.repeat(39)}…`)
  assert.equal(titleFrom('😀'.repeat(100), '', 'f'), `${'😀'.repeat(39)}…`)
  assert.deepEqual(inputPaths([`x${'😀'.repeat(100)}.csv`]), [`inputs/x${'😀'.repeat(59)}`])
})

test('a long message is sent in parts of whole characters, and nothing of it is lost', () => {
  for (const text of [`x${'😀'.repeat(5000)}`, '😀'.repeat(5000)]) {
    const parts = chunks(text)
    assert.ok(parts.every(part => part.isWellFormed() && part.length <= 4096))
    assert.equal(parts.join(''), text)
  }
})
