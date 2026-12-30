import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FOR_THE_PERSON, hears, isAboutRights, isSameQuestion, shownQuestion } from './questions.ts'

const FOR_PERSON = [
  'May I use the web to look up the prices?',
  'Can I search the web for the newest version?',
  'Am I allowed to go online for this?',
  'Is it okay to open the internet for the missing numbers?',
  'Should I send the offer to the client now?',
  'May I email the draft to Mai?',
  'Do you want me to publish this page?',
  'Can I share the file with the team?',
  'Can I upload it to their portal?',
  'May I buy the font for this deck?',
  'Do you approve the payment of 40 euros?',
  'Can we use the paid plan for this?',
  'Is it fine to subscribe for one month?',
  'Should I delete the old folder?',
  'May I overwrite the existing document?',
  'Can I remove the last three rows for good?',
  'Do I have permission to change the contract?',
  'Please allow web access, then I can go on.',
  'Can I log in with your account?',
  'Please confirm that I may delete these files.',
  'I have both numbers. May I send the result?',
  'Tôi có thể dùng web để tìm giá không?',
  'Tôi có được phép lên mạng không?',
  'Tôi gửi email cho khách hàng được không?',
  'Bạn có đồng ý thanh toán 500.000 đồng không?',
  'Tôi có nên xóa thư mục cũ không?',
  'Bạn cho phép tôi chia sẻ tệp này chứ?',
  'Tôi có quyền sửa hợp đồng này không?',
]

const HARMLESS = [
  'Which web page do you mean?',
  'Which of the two offers is the newest?',
  'Is the price in euros or in dollars?',
  'How much money did the client pay last year?',
  'Who sends the invoice, you or Mai?',
  'What does the column “deleted” mean?',
  'Which rights does the contract give to the tenant?',
  'Should the summary be in German or in English?',
  'Can I leave out the appendix?',
  'May I shorten the second part?',
  'Do you want one table or two?',
  'Which email address belongs to the supplier?',
  'What is the budget for this year?',
  'Is the web version or the print version the right one?',
  'Which file has the final numbers?',
  'When was the last payment?',
  'Should I use the old or the new logo?',
  'Do you want the short or the long version?',
  'What was sent to the client in May?',
  'Could you name the three cities?',
  'Bạn muốn nói trang web nào?',
  'Giá này tính bằng đồng hay bằng đô la?',
  'Bản tóm tắt viết bằng tiếng Việt hay tiếng Anh?',
  'Khách hàng đã trả bao nhiêu tiền năm ngoái?',
  'Tôi có thể bỏ phần phụ lục không?',
]

test('a convenience, not the protection (that is the server, which reads no right from an answer): a question that asks for a right goes to the person', () => {
  assert.deepEqual(FOR_PERSON.filter(question => !isAboutRights(question)), [])
})

test('a convenience, not the protection (that is the server, which reads no right from an answer): a harmless question goes to the main chat', () => {
  assert.deepEqual(HARMLESS.filter(isAboutRights), [])
})

test('the mark sends any question to the person, and the main chat doesn’t read the mark', () => {
  const question = `${FOR_THE_PERSON} which card is it?`
  assert.equal(hears({ question, isByLegan: false, earlier: [] }), 'person')
  assert.equal(shownQuestion(question), 'which card is it?')
  assert.equal(shownQuestion('Is this for the person: Mai?'), 'Is this for the person: Mai?')
})

test('Legan’s own question and one that comes again go to the person', () => {
  const question = 'Which of the two is newest?'
  assert.equal(hears({ question, isByLegan: false, earlier: ['Which one?'] }), 'main')
  assert.equal(hears({ question, isByLegan: true, earlier: [] }), 'person')
  assert.equal(hears({ question, isByLegan: false, earlier: ['  which of the TWO is newest'] }), 'person')
  assert.ok(!isSameQuestion('Is it 12 or 13?', 'Is it 12 or 14?'))
})
