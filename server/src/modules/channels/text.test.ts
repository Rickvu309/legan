import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chunks, hasReplyPrefix, inputPaths, namesOf, replySubject, stripQuoted, titleFrom, withoutReplyPrefix } from './text.ts'

const FALLBACK = 'Request from Telegram'
const title = (text: string) => titleFrom(null, text, FALLBACK)

test('a message title is its first sentence', () => {
  assert.equal(title('Write report.md, a three-sentence staff note. Keep it short.'), 'Write report.md, a three-sentence staff note')
  assert.equal(title('Can you check the lease? It ends Friday.'), 'Can you check the lease?')
  assert.equal(title('Làm báo cáo tháng 12'), 'Làm báo cáo tháng 12')
  assert.equal(title('Rà soát hợp đồng thuê nhà trước thứ Sáu. Gửi lại cho mình nhé.'), 'Rà soát hợp đồng thuê nhà trước thứ Sáu')
  assert.equal(title('\n\n  Soạn slide giới thiệu\nThêm số liệu quý 4'), 'Soạn slide giới thiệu')
})

test('a list sign or an abbreviation at the start is not taken for the title', () => {
  for (const [text, said] of Object.entries({
    '1. Call Bo\n2. Write the memo': 'Call Bo',
    '2) Call Bo': 'Call Bo',
    '- Call Bo. Then write': 'Call Bo',
    '• Gọi cho Bo': 'Gọi cho Bo',
    'Gửi giúp em ạ. Em cảm ơn': 'Gửi giúp em ạ',
    'The answer is no. Tell Bo': 'The answer is no',
    '2026. A new plan': '2026',
    'Mr. Bo asks for a memo. Write it': 'Mr. Bo asks for a memo',
    'Ask Dr. An about the lease. Then write': 'Ask Dr. An about the lease',
    'Compare prices, e.g. of paper. Then buy': 'Compare prices, e.g. of paper',
    'Tìm nhà ở TP. HCM. Gửi mình nhé': 'Tìm nhà ở TP. HCM',
    'Gửi ThS. An bản mới. Cảm ơn': 'Gửi ThS. An bản mới',
    'J. S. Bach concert': 'J. S. Bach concert',
    'Is it plan B. Or C?': 'Is it plan B. Or C?',
    '...': '...',
    'Wait... I have more': 'Wait...',
    'Call Bo.': 'Call Bo',
  })) assert.equal(title(text), said, text)
})

test('a reply always has a subject with words', () => {
  for (const subject of [null, '', '  ', 'Re:', 'RE: re :', 'AW: ', 'Re: Fwd: ']) assert.equal(replySubject(subject), 'Re: Your request to Legan', String(subject))
  assert.equal(replySubject('Lease'), 'Re: Lease')
  assert.equal(replySubject('Re:  Lease'), 'Re: Lease')
  assert.equal(replySubject('Fwd: Lease'), 'Re: Fwd: Lease')
})

test('a long first sentence is cut at a word with an ellipsis, never mid-word, on a comma or an open quote', () => {
  const english = title('Write report.md, a three-sentence staff note about the new travel policy, the expense limits and the approval steps for every team')
  assert.equal(english, 'Write report.md, a three-sentence staff note about the new travel policy…')
  const vietnamese = title('Lập danh sách khách mời cho hội thảo tháng một của công ty gồm khách hàng lớn đối tác chiến lược và đại diện báo chí')
  assert.equal(vietnamese, 'Lập danh sách khách mời cho hội thảo tháng một của công ty gồm khách hàng lớn…')
  const quoted = title('Summarize the attached contract and the clause called “early termination fees and penalties for both parties” please')
  assert.equal(quoted, 'Summarize the attached contract and the clause called…')
})

test('an email keeps its subject, and an empty message gets the fallback', () => {
  assert.equal(titleFrom('Re: Fwd: Hợp đồng thuê nhà', 'Xem giúp mình. Cảm ơn.', FALLBACK), 'Hợp đồng thuê nhà')
  assert.equal(title('   '), FALLBACK)
})

test('one list says which subjects reply and which forward, for the title and for an answer', () => {
  for (const prefix of ['Re:', 'AW:', 'SV:', 'VS:', 'Re: Re:']) {
    assert.equal(hasReplyPrefix(`${prefix} Hợp đồng`), true, prefix)
    assert.equal(titleFrom(`${prefix} Hợp đồng`, '', ''), 'Hợp đồng', prefix)
    assert.equal(withoutReplyPrefix(`${prefix} Hợp đồng`), 'Hợp đồng', prefix)
  }
  for (const prefix of ['Fwd:', 'FW:', 'TR:', 'WG:', 'RV:', 'Enc:', 'Re: Fwd:']) {
    assert.equal(titleFrom(`${prefix} Hợp đồng`, '', ''), 'Hợp đồng', prefix)
    assert.equal(hasReplyPrefix(`${prefix} Hợp đồng`), true, prefix)
    assert.notEqual(withoutReplyPrefix(`${prefix} Hợp đồng`), 'Hợp đồng', `${prefix} is no answer`)
  }
  for (const subject of ['Lease', 'Reply to Mai', 'Trả lời khách hàng', 'Review: lease', 'External audit: lease']) {
    assert.equal(hasReplyPrefix(subject), false, subject)
    assert.equal(titleFrom(subject, '', ''), subject)
  }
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

test('a list of names ends after five', () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
  assert.deepEqual([1, 5, 6, 7].map(n => namesOf(names.slice(0, n))), ['a', 'a, b, c, d, e', 'a, b, c, d, e and 1 more', 'a, b, c, d, e and 2 more'])
})

test('the words of a reply stay as the person wrote them, also when they look like the start of a quote', () => {
  const replies = [
    'Vào thứ hai anh Nam đã viết: làm lại phần 2',
    'Vào thứ hai anh Nam đã viết:\nLàm lại phần 2',
    'Vào Th 3, 15 thg 12, 2026 vào lúc 13:40 tôi gọi anh Nam\nvà anh Nam <nam@khachhang.vn> đã viết: làm lại phần 2',
    'Vào Th 3, 15 thg 12, 2026 vào lúc 13:40 Nam <nam@khachhang.vn> đã viết:\n\nLàm lại phần 2',
    'Theo thư Vào Th 3, 15 thg 12, 2026 vào lúc 13:40 Nam <nam@khachhang.vn> đã viết:\n\nLàm lại phần 2',
  ]
  for (const reply of replies) for (const form of ['NFC', 'NFD']) assert.equal(stripQuoted(reply.normalize(form)), reply.normalize(form))
})
