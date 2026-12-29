import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isStopAlone, shortReply } from './shortReplies.ts'

const MEANT = {
  stop: ['Stop', 'STOP.', 'stop, please', 'Dừng lại!', 'Dừng', 'dung lai', 'Please stop', 'Stop now', 'Dừng lại nhé', 'Xin dừng lại', 'Stop\nThanks', 'Dừng lại.\n\nCảm ơn!', '/stop', '/stop please'],
  thanks: ['Thanks!', 'Thank you.', 'Cảm ơn bạn!', 'Cám ơn', 'cam on nhe', 'Xin cảm ơn', 'Thanks 🙏'],
  how_far: ['Xong chưa?', 'xong chua', 'Done yet?', 'Any update?', 'Đến đâu rồi?', 'den dau roi'],
}

test('a whole short reply is known in English and in Vietnamese, with and without accents', () => {
  for (const [is, all] of Object.entries(MEANT)) for (const said of all) {
    assert.equal(shortReply(said), is, said)
    assert.equal(shortReply(said.normalize('NFD')), is, said)
  }
})

test('words that say more, or something else, are no short reply', () => {
  for (const said of ['', '👍', 'Stop?', 'Stop at clause 4', 'Stop the second part', 'Please', 'Thanks\nStop', 'Stop\nThanks\nAdd a deposit', '/stopping', 'Đừng dừng lại', 'dung lai phan hai', 'Dùng lại', 'Đúng lại', 'dung', 'Đúng', 'Thanks, add a deposit', 'Cảm ơn. Thêm mục tiền cọc', 'OK thanks', 'Phần hai xong chưa?', 'No thanks']) assert.equal(shortReply(said), null, said)
  assert.equal(isStopAlone('Dừng lại phần hai'), false)
})
