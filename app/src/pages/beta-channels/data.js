// Email and Telegram channels: how requests reach Legan outside the app, and every message that arrived.
// channelMessages is newest first. A message's task is a { id, title } snapshot so the log still reads
// when state.tasks (owned by the Tasks area) is absent or does not know the id.

const REPLIES = { ack: true, updates: true, result: true }

export function data() {
  return {
    channels: {
      email: {
        status: 'connected',
        address: 'quan@in.legan.app',
        allowedSenders: ['quan@minhcorp.vn', 'quan.vu@gmail.com'],
        holdUnknown: true,
        replies: REPLIES,
        connectedAt: '2026-12-01T09:00:00+07:00',
        lastMessageAt: '2026-12-16T09:40:00+07:00',
        error: null,
      },
      telegram: {
        status: 'connected',
        username: 'quanvu',
        displayName: 'Quân Vũ',
        linkedAt: '2026-12-02T20:14:00+07:00',
        lastMessageAt: '2026-12-16T09:12:00+07:00',
        replies: REPLIES,
        code: null,
        error: null,
      },
    },
    channelMessages: [
      {
        id: 'msg-108', channel: 'email', from: 'lan.tran.law@gmail.com', fromName: 'Lan Trần',
        subject: 'Nhờ rà soát NDA với đối tác Singapore',
        text: 'Chào anh Quân,\n\nEm gửi bản NDA v2 với đối tác Singapore. Nhờ Legan rà soát điều khoản bảo mật và luật áp dụng, đánh dấu các điểm cần sửa giúp em.\n\nCảm ơn anh,\nLan',
        attachments: [{ name: 'NDA_SG_v2.docx', size: '84 KB' }],
        receivedAt: '2026-12-16T09:40:00+07:00', routing: 'held', match: 'unknown_sender', task: null, replies: [],
      },
      {
        id: 'msg-107', channel: 'telegram', from: '@quanvu', fromName: 'Quân Vũ',
        text: 'Thêm số liệu doanh thu Q3 vào trang 2 nhé',
        replyTo: 'Xong T-15. Bản tóm tắt 1 trang đính kèm.',
        attachments: [],
        receivedAt: '2026-12-16T09:12:00+07:00', routing: 'continued', match: 'reply',
        task: { id: 'T-15', title: 'Tóm tắt biên bản họp HĐQT ngày 12/12' },
        replies: [
          { at: '2026-12-16T09:12:00+07:00', kind: 'ack', text: 'Đã nhận. Mình sẽ cập nhật T-15 và gửi lại bản mới.' },
          { at: '2026-12-16T09:31:00+07:00', kind: 'result', text: 'Đã cập nhật T-15. Bản mới có doanh thu Q3 ở trang 2.', file: 'Tom tat HDQT 12-12 v2.docx' },
        ],
      },
      {
        id: 'msg-106', channel: 'telegram', from: '@quanvu', fromName: 'Quân Vũ',
        text: '/new Tóm tắt biên bản họp HĐQT ngày 12/12 thành 1 trang, giữ các quyết định chính',
        attachments: [{ name: 'Bien ban HDQT 12-12.pdf', size: '1.2 MB' }],
        receivedAt: '2026-12-16T08:47:00+07:00', routing: 'new_task', match: 'command',
        task: { id: 'T-15', title: 'Tóm tắt biên bản họp HĐQT ngày 12/12' },
        replies: [
          { at: '2026-12-16T08:47:00+07:00', kind: 'ack', text: 'Đã tạo T-15: Tóm tắt biên bản họp HĐQT ngày 12/12. Mình sẽ báo khi xong.' },
          { at: '2026-12-16T09:05:00+07:00', kind: 'result', text: 'Xong T-15. Bản tóm tắt 1 trang đính kèm.', file: 'Tom tat HDQT 12-12.docx' },
        ],
      },
      {
        id: 'msg-105', channel: 'email', from: 'quan@minhcorp.vn', fromName: 'Minh Quân Vũ',
        subject: '[T-12] Cập nhật số liệu thẩm định',
        text: 'Gửi Legan bảng số liệu mới từ phòng tài chính. Cập nhật mục 3 và phụ lục B của báo cáo thẩm định theo số liệu này.',
        attachments: [{ name: 'So lieu tham dinh v3.xlsx', size: '220 KB' }],
        receivedAt: '2026-12-15T17:20:00+07:00', routing: 'continued', match: 'task_id',
        task: { id: 'T-12', title: 'Báo cáo thẩm định dự án Long An' },
        replies: [
          { at: '2026-12-15T17:21:00+07:00', kind: 'ack', text: 'Đã nhận số liệu mới cho T-12. Mình sẽ cập nhật mục 3 và phụ lục B rồi gửi lại bản sửa.' },
        ],
      },
      {
        id: 'msg-104', channel: 'email', from: 'hai@minhcorp.vn', fromName: 'Hai Pham',
        subject: 'Trả lời tự động: Re: [T-14] Hợp đồng dịch vụ tư vấn An Phát',
        text: 'Tôi đang nghỉ phép đến hết ngày 18/12. Việc gấp xin liên hệ phòng tài chính.',
        attachments: [],
        receivedAt: '2026-12-15T14:39:00+07:00', routing: 'ignored', match: 'auto_reply', task: null, replies: [],
      },
      {
        id: 'msg-103', channel: 'email', from: 'quan@minhcorp.vn', fromName: 'Minh Quân Vũ',
        subject: 'Re: [T-14] Hợp đồng dịch vụ tư vấn An Phát',
        text: 'Bổ sung điều khoản bảo mật 24 tháng sau khi chấm dứt hợp đồng, và phạt vi phạm 8% giá trị hợp đồng.',
        attachments: [],
        receivedAt: '2026-12-15T14:05:00+07:00', routing: 'continued', match: 'thread',
        task: { id: 'T-14', title: 'Hợp đồng dịch vụ tư vấn An Phát' },
        replies: [
          { at: '2026-12-15T14:06:00+07:00', kind: 'ack', text: 'Đã nhận yêu cầu sửa cho T-14.' },
          { at: '2026-12-15T14:38:00+07:00', kind: 'result', text: 'Đã thêm Điều 9 về bảo mật 24 tháng và Điều 12 về phạt vi phạm 8%. Bản sửa đính kèm.', file: 'HD DV tu van An Phat v2.docx' },
        ],
      },
      {
        id: 'msg-102', channel: 'email', from: 'quan@minhcorp.vn', fromName: 'Minh Quân Vũ',
        subject: 'Soạn hợp đồng dịch vụ tư vấn cho Công ty An Phát',
        text: 'Legan ơi,\n\nSoạn giúp anh hợp đồng dịch vụ tư vấn chiến lược với Công ty An Phát theo mẫu đính kèm. Phí 450 triệu đồng, thời hạn 6 tháng, thanh toán 2 đợt. Gửi bản nháp trước 17h hôm nay.\n\nQuân',
        attachments: [{ name: 'Bao gia An Phat.pdf', size: '310 KB' }, { name: 'Mau hop dong DV.docx', size: '96 KB' }],
        receivedAt: '2026-12-14T10:15:00+07:00', routing: 'new_task', match: 'new_thread',
        task: { id: 'T-14', title: 'Hợp đồng dịch vụ tư vấn An Phát' },
        replies: [
          { at: '2026-12-14T10:15:00+07:00', kind: 'ack', text: 'Đã tạo T-14: Hợp đồng dịch vụ tư vấn An Phát. Mình sẽ gửi bản nháp trước 17h.' },
          { at: '2026-12-14T11:02:00+07:00', kind: 'result', text: 'Bản nháp hợp đồng T-14 đính kèm. Phí, thời hạn và 2 đợt thanh toán theo yêu cầu.', file: 'HD DV tu van An Phat.docx' },
        ],
      },
    ],
  }
}

export function fresh() {
  return {
    channels: {
      email: { status: 'not_connected', address: null, allowedSenders: [], holdUnknown: true, replies: REPLIES, connectedAt: null, lastMessageAt: null, error: null },
      telegram: { status: 'not_connected', username: null, displayName: null, linkedAt: null, lastMessageAt: null, replies: REPLIES, code: null, error: null },
    },
    channelMessages: [],
  }
}
