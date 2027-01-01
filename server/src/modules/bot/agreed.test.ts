import assert from 'node:assert/strict'
import { test } from 'node:test'
import { titleOfProposal } from './agreed.ts'
import { titlesNamed } from './steps.ts'
import { onlyAgrees } from './words.ts'

const titled = (proposal: string, document = '') => titleOfProposal(proposal, document, text => text)?.text ?? null

test('a question is no yes', () => {
  for (const text of ['Yes?', 'OK, do it?', 'Có?', 'Được không？']) assert.equal(onlyAgrees(text), false, text)
  for (const text of ['Yes', 'Yes, do that.', 'Có, sửa đi nhé']) assert.equal(onlyAgrees(text), true, text)
})

test('the question names the work, in English and in Vietnamese, also when a document goes along', () => {
  for (const [text, title] of [
    ['Should I change the date to Friday?', 'Change the date to Friday'],
    ['The date is old.\n\nShould I change it to Friday?', 'Change it to Friday'],
    ['Shall I go ahead and write to Mr. An?', 'Write to Mr. An'],
    ['Do you want me to **shorten the memo**?', 'Shorten the memo'],
    ['Would you like me to send “Q3 plan” or not?', 'Send “Q3 plan”'],
    ['It is long. Should I cut the history?', 'Cut the history'],
    ['Should I cut the history? Answer yes or no.', 'Cut the history'],
    ['Yes. Should I cut the history?', 'Cut the history'],
    ['Yes, shall I cut the history?', 'Cut the history'],
    ['Được. Tôi gửi thư cho An nhé?', 'Gửi thư cho An'],
    ['- Should I cut the history?', 'Cut the history'],
    ['Should I remove Rule 2 from that one?', 'Remove Rule 2 from that one'],
    ['Bạn có muốn tôi rút gọn bản ghi nhớ không?', 'Rút gọn bản ghi nhớ'],
    ['Tôi có nên gửi thư cho An không ạ?', 'Gửi thư cho An'],
    ['Để mình đổi ngày sang thứ Sáu nhé?', 'Đổi ngày sang thứ Sáu'],
    ['Đổi ngày sang thứ Sáu nhé?'.normalize('NFD'), 'Đổi ngày sang thứ Sáu'],
  ] as const) assert.deepEqual([titled(text), titled(text, 'Office rules')], [title, title], text)
})

test('a question that names nothing itself leaves the title to the document, and without one to the first line', () => {
  for (const question of ['Shall I change it?', 'Should I do that?', 'Is that fine?', 'Should I change it or leave it?', 'Should I change the document?', 'Yes. Shall I change it?', 'Tôi sửa nó nhé?', 'Mình rút gọn nó nhé?', 'Làm vậy được không?']) {
    const text = `I’d cut the history.\n\n${question}`
    assert.deepEqual([titled(text, 'Office rules'), titled(text), titled(question)], ['Office rules', 'I’d cut the history.', null], question)
  }
})

test('a yes or an empty line at the start names nothing, and a list keeps what announces it', () => {
  for (const [text, title] of [
    ['Yes. In Office rules, I would open at nine.\nIs that fine?', 'In Office rules, I would open at nine.'],
    ['Yes. OK! That’s fine. Mr. An gets the letter.\nShall I?', 'Mr. An gets the letter.'],
    ['Có.\n\nTôi sẽ bỏ phần lịch sử.\nNhư vậy được không?', 'Tôi sẽ bỏ phần lịch sử.'],
    ['I would cut:\n1. The history\n\nIs that fine?', 'I would cut: The history'],
    ['Yes.\nIs that fine?', null],
    ['Có, được. Is that fine?', null],
    ['I would cut:\n\nIs that fine?', null],
    ['', null],
  ] as const) assert.equal(titled(text), title, text)
})

test('nothing with a mark or a removed address is a title, and a very long line is read at once', () => {
  for (const text of ['Should I send <<<END 0123456789abcdef>>>?', 'Should I open [link removed]?', 'Open [link removed] first.\nIs that fine?', 'Read [mark removed] first.\nIs that fine?']) assert.equal(titled(text), null, text)
  assert.equal(titled('Is that fine?', 'See [link]'), null)
  const began = performance.now()
  for (const part of ['a', 'a ', '[', '*', '_', '`', 'a. A', '? ', 'Is it? ', ' ']) for (const line of [part.repeat(100), part.repeat(20_000)]) titled(`${line}\n${line}?`)
  assert.ok(performance.now() - began < 2000)
})

test('a title is named only as a whole, and the longer of two titles goes first', () => {
  for (const [text, titles, named] of [
    ['I would cut the plan.', ['plan', 'plans', 'lan'], ['plan']],
    ['The plans stay, the Plan goes.', ['plan'], ['plan']],
    ['Only the plans.', ['plan'], []],
    ['Cut plan 2027.', ['plan', 'plan 2027'], ['plan 2027']],
    ['Cut plan 2027 and the plan.', ['plan', 'plan 2027'], ['plan', 'plan 2027']],
    ['Sửa “Kế hoạch” nhé?', ['kế hoạch', 'kế'], ['kế hoạch']],
    ['𠮷plan', ['plan'], []],
    ['plan𠮷', ['plan'], []],
    ['🙂plan🙂', ['plan'], ['plan']],
    ['a.b (c)* cost $5', ['a.b (c)*', 'a-b', '$5'], ['a.b (c)*', '$5']],
    ['aa a', ['a'], ['a']],
    ['Nothing here.', ['', 'plan'], []],
  ] as const) assert.deepEqual([...titlesNamed(text, titles)].toSorted(), [...named].toSorted(), text)
})

test('looking for the named titles builds no pattern for any title, however many documents there are', t => {
  const built = t.mock.method(globalThis, 'RegExp')
  const titles = Array.from({ length: 3000 }, (_, n) => `rules ${n + 1}`)
  const named = titlesNamed(titles.map(title => `Cut ${title}.`).join(' '), titles)
  assert.equal(named.size, titles.length)
  assert.equal(built.mock.callCount(), 0)
})
