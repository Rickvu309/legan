import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chunks, hasReplyPrefix, inputPaths, namesInSentence, namesOf, replySubject, stripQuoted, titleFrom, withoutReplyPrefix } from './text.ts'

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
  for (const prefix of ['Re:', 'Re: Re:', 'R:', 'AW:', 'Antw:', 'SV:', 'VS:', 'Odp:', 'YNT:', 'Atb:', 'TL:', 'Trả lời:', '回复：', '回覆：', '答复：', '答覆：', 'Re[2]:', '[EXT] Re:', 'Re: [External] TL:']) for (const form of ['NFC', 'NFD'] as const) {
    const subject = `${prefix} Hợp đồng`.normalize(form)
    assert.equal(hasReplyPrefix(subject), true, subject)
    assert.equal(titleFrom(subject, '', ''), 'Hợp đồng', subject)
    assert.equal(withoutReplyPrefix(subject), 'Hợp đồng', subject)
  }
  for (const prefix of ['Fwd:', 'FW:', 'TR:', 'WG:', 'RV:', 'Enc:', 'Chuyển tiếp:', 'Re: Fwd:']) {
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
  for (const text of [`x${'😀'.repeat(5000)}`, '😀'.repeat(5000), `e${'\u0301'.repeat(10_000)}`, Array(5000).fill('👩').join('\u200D')]) {
    const parts = chunks(text)
    assert.ok(parts.every(part => part.isWellFormed() && part.length <= 4096))
    assert.equal(parts.join(''), text)
  }
})

test('a list of names ends after five', () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
  assert.deepEqual([1, 5, 6, 7].map(n => namesOf(names.slice(0, n))), ['a', 'a, b, c, d, e', 'a, b, c, d, e and 1 more', 'a, b, c, d, e and 2 more'])
})

test('names in a sentence have an “and” before the last one, and end after five', () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
  assert.deepEqual([1, 2, 3, 5, 7].map(n => namesInSentence(names.slice(0, n))), ['a', 'a and b', 'a, b and c', 'a, b, c, d and e', 'a, b, c, d, e and 2 more'])
})

test('the words of a reply stay as the person wrote them, also when they look like the start of a quote', () => {
  const replies = [
    'Vào thứ hai anh Nam đã viết: làm lại phần 2',
    'Vào thứ hai anh Nam đã viết:\nLàm lại phần 2',
    'Vào Th 3, 15 thg 12, 2026 vào lúc 13:40 tôi gọi anh Nam\nvà anh Nam <nam@khachhang.vn> đã viết: làm lại phần 2',
    'Vào Th 3, 15 thg 12, 2026 vào lúc 13:40 Nam <nam@khachhang.vn> đã viết:\n\nLàm lại phần 2',
    'Vào Th 3, 15 thg 12, 2026 vào lúc 13:40 Nam <\nnam@khachhang.vn> đã viết:\n\nLàm lại phần 2',
    'Theo thư Vào Th 3, 15 thg 12, 2026 vào lúc 13:40 Nam <nam@khachhang.vn> đã viết:\n\nLàm lại phần 2',
  ]
  for (const reply of replies) for (const form of ['NFC', 'NFD']) assert.equal(stripQuoted(reply.normalize(form)), reply.normalize(form))
})

const LEGAN_ADDRESS = 'Legan <task@in.legan.app>'
const QUOTE_HEADERS = [`Vào Th 3, 15 thg 12, 2026 vào lúc 13:40 ${LEGAN_ADDRESS} đã viết:`, `Vào Th 3, 15 thg 12, 2026 vào lúc 13:40 ${LEGAN_ADDRESS}\nđã viết:`, 'Vào Th 3, 15 thg 12, 2026 vào lúc 13:40 Legan\n<task@in.legan.app> đã viết:', 'Vào Th 3, 15 thg 12, 2026 vào lúc 13:40 Legan <\ntask@in.legan.app> đã viết:', `Vào 15 thg 12, 2026, lúc 13:40, ${LEGAN_ADDRESS} đã viết:`, 'Vào CN, 6 thg 12, 2026 lúc 9:05 Nguyễn Thị Ánh Tuyết <tuyet@khachhang.vn> đã viết:']

test('only the quote goes, and what stands above, between and below stays in order', () => {
  for (const header of QUOTE_HEADERS) for (const form of ['NFC', 'NFD']) for (const eol of ['\n', '\r\n']) for (const gap of ['\n', '\n\n']) {
    const of = (...parts: string[]) => stripQuoted(parts.join('').normalize(form).replaceAll('\n', eol)).normalize('NFC')
    assert.equal(of('Hello\n\n', header, gap, '> Which year?\n>\n> For whom?'), 'Hello', header)
    assert.equal(of(header, gap, '> Which year?\n\nFor 2026'), 'For 2026', header)
    assert.equal(of('Hello\n\n', header, gap, '> Which year?\n2026\n> For whom?\nFor the board'), 'Hello\n\n2026\nFor the board', header)
    assert.equal(of('On Monday I wrote:\n\n', header, gap, '> Which year?\n\nFor 2026'), 'On Monday I wrote:\n\nFor 2026', header)
  }
})

const NAMED: Record<string, readonly string[]> = {
  'Plan the summer party': [
    'Start a new task called Plan the summer party',
    'start a new task called Plan the summer party.',
    'Start a new task called Plan the summer party. Ask An for the list.',
    'Start a new task called Plan the summer party\nAsk An for the list',
    '\n\n  Start  a new task\tcalled  Plan the summer party',
    'Create an issue named Plan the summer party',
    'Please create an issue titled Plan the summer party',
    'Please, add a task: Plan the summer party',
    'Add a task: Plan the summer party',
    'Create task: Plan the summer party',
    'Open new ticket: Plan the summer party',
    'Make me a to-do called: Plan the summer party',
    'Add another task for me called Plan the summer party',
    'Can you start a task called Plan the summer party?',
    'Could you please create a new issue named Plan the summer party?',
    'Start a new task called "Plan the summer party"',
    'Start a new task called "Plan the summer party" and invite everyone',
    'Start a new task called “Plan the summer party”. One page.',
    'Start a new task called “Plan the summer party.”',
    'Create an issue named \'Plan the summer party\', please',
    'Create an issue named ‘Plan the summer party’',
    'Create an issue named ”Plan the summer party”',
    'Create an issue named «Plan the summer party»',
    'Create an issue named « Plan the summer party »',
    'Create an issue named »Plan the summer party«',
    'Create an issue named „Plan the summer party“',
    'Add a task:"Plan the summer party"',
    'Add a task “Plan the summer party”',
    'Add a task: “Plan the summer party” please',
    'Add a task: "Plan the summer party", one page',
    'Add a task “Plan the summer party” - one page',
    'Add a task “Plan the summer party” — one page',
    'Can you add a task “Plan the summer party”?',
    'Add a task: “Plan the summer party”. One page.',
    'Add a task:\nPlan the summer party',
    'Add a task: \r\n\r\n  Plan the  summer party.\r\nAsk An for the list',
    'Please create an issue:\n\nPlan the summer party. One page.',
    'Start a new task called:\n“Plan the summer party”',
    'Can you add a task:\n- Plan the summer party',
    'Add a task:\n🎉\nPlan the summer party',
    'Add a task:\nPlan the summer party\n- ask An\n- book a room',
  ],
  'Mua vé máy bay': [
    'Tạo việc mới tên là Mua vé máy bay',
    'tạo một công việc mới tên là Mua vé máy bay. Đi thứ Sáu.',
    'Tạo việc mới tên là Mua vé máy bay'.normalize('NFD'),
    'Tạo task mới: Mua vé máy bay',
    'Tạo task: Mua vé máy bay\nĐi thứ Sáu',
    'Thêm công việc: Mua vé máy bay',
    'Thêm công việc “Mua vé máy bay”',
    'Thêm công việc “Mua vé máy bay” nhé',
    'Tạo task: “Mua vé máy bay” giúp mình',
    'Tạo việc mới:\nMua vé máy bay',
    'Thêm công việc giúp mình:\n\nMua vé máy bay\nĐi thứ Sáu',
    'Tạo việc mới tên là:\nMua vé máy bay'.normalize('NFD'),
    'Thêm việc tên “Mua vé máy bay” giúp mình',
    'Tạo giúp mình một việc mới có tên là "Mua vé máy bay" nhé',
    'Làm ơn tạo việc mới gọi là Mua vé máy bay',
    'Vui lòng tạo nhiệm vụ mới mang tên Mua vé máy bay',
    'Hãy mở một issue mới với tên là Mua vé máy bay',
    'Bắt đầu việc mới: Mua vé máy bay',
    'Bạn có thể tạo việc mới tên là Mua vé máy bay không?',
    'Bạn có thể tạo việc mới tên là Mua vé máy bay được không?',
  ],
  'For sale sign': ['Start a task called For sale sign', 'Start a task called “For sale sign”'],
  'for sale': ['Start a task called “for sale”', 'Add a task: for sale'],
  'An’s party': ['Start a task called ‘An’s party’', 'Start a task called An’s party'],
  'Dr': ['Start a task called Dr.', 'Start a task called “Dr.” and invite everyone'],
  'Budget': ['Start a task called Budget. One page.'],
  'Who pays?': ['Start a task called Who pays?', 'Start a task called “Who pays?”', 'Can you start a task called “Who pays?”', 'Can you add a task: Who pays?'],
  'Plan the party and invite Binh': ['Start a task called Plan the party and invite Binh'],
  'Plan the summer party...': ['Start a task called Plan the summer party...', 'Start a task called “Plan the summer party...”'],
  'Dr. Smith visits': ['Start a task called Dr. Smith visits', 'Add a task: Dr. Smith visits. One page.'],
  'TS. Nam đến thăm': ['Tạo việc mới tên là TS. Nam đến thăm'],
  'theo dõi đơn hàng': ['Tạo việc mới tên là theo dõi đơn hàng'],
}

const AS_BEFORE = [
  'Start a task called No. 5 is late',
  'Start a new task called for in the contract',
  'START A NEW TASK CALLED FOR IN THE CONTRACT',
  'Create a ticket named in the contract',
  'Create an issue named after the client',
  'Start a task called off last week',
  'Create a task called whatever you like',
  'Create a task called the same as the file',
  'What is a task called Plan the party?',
  'Is there a task called Plan the party?',
  'Create an issue in GitHub named Plan the party',
  'Create a GitHub issue named Plan the party',
  'Create an issue named “Plan the party” in GitHub',
  'Create a document called Plan the party',
  'Create a task list called Plan the party',
  'Create a task template: Plan the party',
  'Start the task called Plan the party',
  'Start task called Plan the party',
  'Open the issue named Plan the party',
  'Don’t start a task called Plan the party',
  'I started a task called Plan the party',
  'Add a task for An: call the bank',
  'Add tasks: call the bank, book a room',
  'Start a new task calledPlan the party',
  'Start a new task to plan the party',
  'Start a task "as discussed"',
  'Start a new task called',
  'Start a new task called it',
  'Start a new task called “this”',
  'Add a task: "Save" button is missing',
  'Create an issue "Save" button does nothing',
  'Add a task “Login” page is slow',
  'Add a task “Login”-page is slow',
  'Create an issue: “Plan B” needs a budget',
  'Thêm công việc: “Lưu” không hoạt động',
  'Thêm công việc “Lưu” cho khách hàng',
  'Create an issue named “”',
  'Create an issue named ...',
  'Add a task:',
  'Add a task :)',
  'Add a task: 1. Call the bank 2. Book a room',
  'Create an issue named “Plan the party',
  'Create an issue named "The "big" party"',
  'Create an issue named \'The kids\' party\'',
  'Create an issue named “Plan the party” and one named “Book a room”',
  'Tạo việc mới tên là gì?',
  'Tạo việc mới tên là nó',
  'Tạo việc mới tên là',
  'Tạo việc mới theo hợp đồng: phần hai',
  'Tạo việc mới tên là theo hợp đồng',
  'Tạo việc mới cho An: gọi ngân hàng',
  'Tạo việc làm mới: năm ý tưởng',
  'Tạo tài liệu mới tên là Mua vé',
  'Tạo issue mới trên GitHub tên là Mua vé',
  'Thêm công việc “gấp” vào lịch',
  'Thêm công việc mua vé máy bay',
  'Thêm công việc tên khách hàng',
  'Mở việc tên là Mua vé',
  'Bắt đầu công việc mới: lời khuyên cho ngày đầu',
  'Có việc nào tên là Mua vé không?',
  'Đừng tạo việc mới tên là Mua vé',
]

const FIRST_LINE_AS_BEFORE = [
  'Add a task:\n- Call the bank\n- Book a room',
  'Add a task:\n• Call the bank\n\n• Book a room',
  'Add a task:\n– Call the bank\n– Book a room',
  'Add a task:\n1. Call the bank\n2. Book a room',
  'Add a task:\nCall the bank,\nBook a room',
  'Add a task:\nFor An:\nCall the bank',
  'Add a task:\nthis',
  'Add a task:\n...\n🎉',
  'Add a task:\n“Save” button is missing',
  'Add a task\nPlan the party',
  'Add tasks:\nPlan the party',
  'Add a task for An:\nCall the bank',
  'What is a task called:\nPlan the party',
  'Tạo việc mới:\n- Mua vé\n- Đặt phòng',
  'Bắt đầu công việc mới:\nLời khuyên cho ngày đầu',
]

test('a message that names its task gives the task that name', () => {
  for (const [name, messages] of Object.entries(NAMED)) for (const message of messages) assert.equal(title(message), name, message)
})

test('a message that only looks as if it names a task has its first sentence as the title', () => {
  for (const message of AS_BEFORE) assert.equal(title(message), titleFrom(message.split('. ')[0] ?? '', '', FALLBACK).replace(/(?<!\.)\.$/, ''), message)
})

test('a message whose next lines are a list, or don’t name the task, has its first line as the title', () => {
  for (const message of FIRST_LINE_AS_BEFORE) assert.equal(title(message), message.split('\n')[0], message)
})

test('the name of a task is shortened like any title, and a mail keeps its subject', () => {
  const long = 'the new travel policy, the expense limits and the approval steps for every team and guest'
  assert.equal(title(`Start a task called “Check ${long}”`), title(`Check ${long}`))
  assert.equal(titleFrom('Summer', 'Start a task called Plan the party', FALLBACK), 'Summer')
  assert.equal(titleFrom('', 'Start a task called Plan the party', FALLBACK), 'Plan the party')
})

test('a task is named from the start of a message only, however long the message is', () => {
  assert.equal(title(`Start a task called ${'very '.repeat(80)}long`), title('very '.repeat(80)))
  assert.equal(title(`Start a task called “${'very '.repeat(80)}long”`), 'Start a task called…')
  assert.equal(title(`Add a task:${'\n'.repeat(5000)}Plan the ${'very '.repeat(80)}long`), title(`Plan the ${'very '.repeat(80)}`))
  assert.equal(title(`Add a task:\n- ${'Call the bank '.repeat(40)}\n- Book a room`), 'Add a task:')
  const [first, more] = ['Start a task called Plan the party. ', 'please can you “ ” \' : called '.repeat(30_000)]
  assert.equal(title(first + more), 'Plan the party')
})
