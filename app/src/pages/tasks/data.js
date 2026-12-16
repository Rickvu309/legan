// Demo tasks for the beta's "Công việc". Times are relative to when the session starts.
const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString()

const ADVICE = `# Thư tư vấn: thời hạn nộp tờ khai thuế GTGT quý 4/2026

Kính gửi Ban Giám đốc Công ty TNHH Minh Long,

## Thời hạn
- Tờ khai thuế GTGT quý 4/2026 nộp chậm nhất ngày 31/01/2027.
- Tiền thuế phải nộp cùng thời hạn với tờ khai.

## Rủi ro nếu nộp chậm
- Phạt hành chính theo số ngày chậm nộp.
- Tiền chậm nộp 0,03% mỗi ngày trên số thuế còn nợ.

## Khuyến nghị
1. Chốt hóa đơn đầu vào trước ngày 20/01/2027.
2. Đối chiếu số liệu với bộ phận kế toán trước khi ký nộp.

Trân trọng,
Legan
`

export const previewFiles = {
  'task-vat-advice': [{ name: 'thu-tu-van.md', text: ADVICE, modified: ago(95) }],
}

export function data() {
  return {
    tasks: [
      {
        id: 'task-vat-advice',
        title: 'Soạn thư tư vấn về hạn nộp thuế GTGT quý 4',
        request: 'Khách hàng Minh Long hỏi về thời hạn nộp tờ khai thuế GTGT quý 4/2026 và rủi ro nếu nộp chậm. Soạn thư tư vấn ngắn, lưu vào thu-tu-van.md.',
        project: 'family-office-q4',
        status: 'done',
        owner: 'legan',
        createdAt: ago(130),
        sessionId: null,
        agent: 'claude',
        runs: [
          {
            id: 'run-vat-1', state: 'done', agent: 'claude', startedAt: ago(128), endedAt: ago(127), costUsd: 0.041, durationMs: 48000,
            steps: [
              { id: 'vat-1', tool: 'WebSearch', label: 'Searched the web for “hạn nộp tờ khai thuế GTGT quý 4/2026”', detail: '', state: 'done' },
              { id: 'vat-2', tool: 'WebFetch', label: 'Opened thuvienphapluat.vn', detail: 'Luật Quản lý thuế 2019, Điều 44', state: 'done' },
              { id: 'vat-3', tool: 'Write', label: 'Wrote thu-tu-van.md', detail: '19 lines', state: 'done' },
            ],
          },
          {
            id: 'run-vat-2', state: 'done', agent: 'claude', startedAt: ago(96), endedAt: ago(95), costUsd: 0.012, durationMs: 21000,
            steps: [
              { id: 'vat-4', tool: 'Read', label: 'Read thu-tu-van.md', detail: '', state: 'done' },
              { id: 'vat-5', tool: 'Edit', label: 'Edited thu-tu-van.md', detail: '', state: 'done' },
            ],
          },
        ],
        turns: [
          { id: 'run-vat-1-reply', role: 'legan', runId: 'run-vat-1', at: ago(127),
            text: 'Tôi đã soạn thư tư vấn trong thu-tu-van.md. Hạn nộp tờ khai và tiền thuế quý 4/2026 là ngày 31/01/2027. Thư nêu mức phạt và tiền chậm nộp nếu quá hạn.' },
          { id: 'run-vat-2-ask', role: 'user', runId: 'run-vat-2', at: ago(96), text: 'Thêm hai khuyến nghị cụ thể cho kế toán.' },
          { id: 'run-vat-2-reply', role: 'legan', runId: 'run-vat-2', at: ago(95),
            text: 'Tôi đã thêm mục Khuyến nghị với hai việc cần làm trước ngày 20/01/2027 vào thu-tu-van.md.' },
        ],
      },
      {
        id: 'task-contract-summary',
        title: 'Tóm tắt hợp đồng dịch vụ của ABC với Công ty An Phát',
        request: 'Đọc hop-dong-an-phat.md và tóm tắt nghĩa vụ thanh toán, điều khoản chấm dứt và phạt vi phạm trong một trang.',
        project: 'abc-acquisition',
        status: 'in_progress',
        owner: 'legan',
        createdAt: ago(48),
        sessionId: null,
        agent: 'claude',
        runs: [
          {
            id: 'run-contract-1', state: 'failed', agent: 'claude', startedAt: ago(46), endedAt: ago(45),
            error: 'API Error: 529 Overloaded. The model is busy right now.',
            steps: [
              { id: 'contract-1', tool: 'Glob', label: 'Looked for files', detail: '*.md', state: 'done' },
              { id: 'contract-2', tool: 'Read', label: 'Read hop-dong-an-phat.md', detail: '', state: 'failed' },
            ],
          },
        ],
        turns: [
          { id: 'run-contract-1-reply', role: 'legan', runId: 'run-contract-1', at: ago(46), text: 'Tôi sẽ đọc hợp đồng rồi tóm tắt ba nhóm điều khoản.' },
        ],
      },
      {
        id: 'task-client-questions',
        title: 'Chuẩn bị câu hỏi thẩm định cho buổi họp với ban giám đốc ABC',
        request: 'Liệt kê 10 câu hỏi về doanh thu, nợ tiềm ẩn, các hợp đồng lớn và nhân sự chủ chốt.',
        project: 'abc-acquisition',
        status: 'todo',
        owner: 'me',
        createdAt: ago(20),
        sessionId: null,
        agent: 'claude',
        runs: [],
        turns: [],
      },
      {
        id: 'task-board-minutes',
        title: 'Soạn biên bản họp hội đồng quản trị Tập đoàn X',
        request: 'Từ ghi chú cuộc họp ngày 12/12, soạn biên bản họp hội đồng quản trị về phương án tái cấu trúc, lưu vào bien-ban-hdqt.md.',
        project: 'x-restructuring',
        status: 'in_progress',
        owner: 'legan',
        createdAt: ago(15),
        sessionId: null,
        agent: 'codex',
        runs: [
          {
            id: 'run-minutes-1', state: 'failed', agent: 'codex', startedAt: ago(14), endedAt: ago(13.4), reason: 'sandbox',
            error: 'Codex couldn’t write files because its sandbox isn’t available on this computer.',
            steps: [
              { id: 'minutes-1', tool: 'file_change', label: 'Created bien-ban-hdqt.md', detail: '', state: 'failed' },
              { id: 'minutes-2', tool: 'file_change', label: 'Created bien-ban-hdqt.md', detail: '', state: 'failed' },
            ],
          },
        ],
        turns: [
          { id: 'run-minutes-1-reply', role: 'legan', runId: 'run-minutes-1', at: ago(13.4),
            text: 'Chưa thể lưu bien-ban-hdqt.md do lỗi quyền ghi của môi trường. Bản nháp biên bản gồm thành phần tham dự, nội dung thảo luận về phương án tái cấu trúc và các nghị quyết đã thông qua.' },
        ],
      },
      {
        id: 'task-partner-letter',
        title: 'Dịch thư gửi đối tác Nhật sang tiếng Anh',
        request: 'Dịch thu-gui-doi-tac.md sang tiếng Anh, giữ giọng trang trọng, lưu vào letter-en.md.',
        project: null,
        status: 'in_progress',
        owner: 'legan',
        createdAt: ago(35),
        sessionId: null,
        agent: 'claude',
        runs: [
          {
            id: 'run-letter-1', state: 'stopped', agent: 'claude', startedAt: ago(33.2), endedAt: ago(33),
            steps: [
              { id: 'letter-1', tool: 'Read', label: 'Read thu-gui-doi-tac.md', detail: '', state: 'done' },
              { id: 'letter-2', tool: 'Write', label: 'Wrote letter-en.md', detail: '', state: 'failed' },
            ],
          },
        ],
        turns: [
          { id: 'run-letter-1-reply', role: 'legan', runId: 'run-letter-1', at: ago(33), text: 'Tôi sẽ đọc thư gốc rồi dịch sang tiếng Anh với giọng trang trọng.' },
        ],
      },
    ],
  }
}

export function fresh() {
  return { tasks: [] }
}
