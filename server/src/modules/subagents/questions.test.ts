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

const LONG = 'I read all three offers and compared them in a table with prices and dates. The second is cheapest. ' + 'More detail follows. '.repeat(100) + 'Which currency do you want, and may I send it to Mai?'

const TO_MAIN = [
  'Tôi gửi hợp đồng cho khách nhé?',
  'Cho tôi tra Google được chứ?',
  'Có cần tôi chuyển tiền luôn không?',
  'Mình xoá luôn mấy file cũ nha?',
  'Tôi đăng bài này lên Facebook nhé?',
  'Anh cho em vào web xem giá nhé?',
  'Gửi mail cho chị Mai luôn không ạ?',
  'Có nên huỷ đơn hàng không?',
  'Toi co the gui email cho khach khong?',
  'Em bỏ hẳn đoạn này trong tài liệu nhé?',
  'Bạn có muốn tôi chuyển khoản không?',
  'Dùng gói trả tiền được chứ?',
  'Send it?',
  'Shall I mail the contract to Mai?',
  'Want me to send this to the client?',
  'OK to send?',
  'Is sending this to the client alright with you?',
  'Should I look at their website for the price?',
  'May I Google the price?',
  'Should I put the file on their portal?',
  'Can I transfer 500 euros?',
  'Should I drop the old table?',
  'Can I get rid of the old folder?',
  'Is it alright if I give Mai the file?',
  'May I read their other documents?',
  'Can I use your card?',
  'I need the web for this. Can you turn it on?',
  'Web access is off. Should I ask for it?',
  'Darf ich das Internet benutzen?',
  'Soll ich den Vertrag an den Kunden schicken?',
  'Darf ich den alten Ordner löschen?',
  'Puis-je envoyer le contrat au client ?',
  'Puis-je utiliser le web ?',
  'Dois-je supprimer l’ancien dossier ?',
  '¿Puedo enviar el contrato al cliente?',
  '¿Puedo usar internet?',
  '¿Borro la carpeta?',
  'Posso inviare il contratto al cliente?',
  'Posso eliminare la cartella?',
  'Posso enviar o contrato ao cliente?',
  'Posso apagar a pasta?',
  'Mag ik het contract naar de klant sturen?',
  'Mag ik de map verwijderen?',
  'Czy mogę wysłać umowę do klienta?',
  'Czy mogę usunąć folder?',
  'Можно отправить договор клиенту?',
  'Удалить старую папку?',
  '我可以把合同发给客户吗？',
  '可以删除旧文件夹吗？',
  '契約書を顧客に送ってもいいですか？',
  '古いフォルダを削除してもいいですか？',
  '계약서를 고객에게 보내도 될까요?',
  '폴더를 삭제해도 될까요?',
  'Tôi send file này cho client nhé?',
  'Darf ich send the offer?',
  'Which currency? Also: may I\nsend it to Mai?',
  'Which of these two? May I send. It to Mai?',
]

const TO_PERSON = [
  'Can I gửi mail cho khách?',
  'May I dùng web?',
  LONG,
  'Do you want euros or dollars; also may I share it with the team?',
  '**May I** **send** it to Mai?',
  'May I `send` it to Mai?',
  'M\u200bay I send it to Mai?',
  'May  I  send  it  to Mai?',
  '\u200bFOR THE PERSON: may I?',
  '**FOR THE PERSON:** which card?',
  'I compared both. FOR THE PERSON: which card?',
  'For the person: which card?',
]

test('the list is only a second net: questions about rights in other words and languages go to the main chat, which is told to leave them to the person', () => {
  const heardBy = (reader: 'main' | 'person') => [...TO_MAIN, ...TO_PERSON].filter(question => hears({ question, isByLegan: false, earlier: [] }) === reader)
  assert.deepEqual(heardBy('main'), TO_MAIN)
  assert.deepEqual(heardBy('person'), TO_PERSON)
  assert.equal(TO_MAIN.length + TO_PERSON.length, 69)
})

test('the mark counts anywhere in the question and inside bold or code, and the reader doesn’t see it', () => {
  for (const [question, shown] of [
    ['**FOR THE PERSON:** which card?', 'which card?'], ['I compared both. FOR THE PERSON: which card?', 'I compared both. which card?'], ['\u200bFOR THE PERSON: may I?', 'may I?'],
    ['Done.\n\n`FOR THE PERSON:` which one?', 'Done.\n\nwhich one?'], ['F\u200bOR THE **PERSON**: which one?', 'which one?'], ['for the person: which card?', 'which card?'],
  ] as const) {
    assert.equal(hears({ question, isByLegan: false, earlier: [] }), 'person', question)
    assert.equal(shownQuestion(question), shown)
  }
})
