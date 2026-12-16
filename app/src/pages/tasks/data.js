// Demo tasks for the beta, the one task list every beta area reads. Times are relative to when the session starts.
// Documents, decks and channel messages point at these ids, and each task's project is a betaProjects id.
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
  'T-3': [{ name: 'thu-tu-van.md', text: ADVICE, modified: ago(95) }],
}

// A task Legan finished in one run: its steps and the reply it ended with.
function finished({ id, title, request, project, at, steps, reply, status = 'done', agent = 'claude' }) {
  const runId = 'run-' + id.toLowerCase()
  return {
    id, title, request, project, status, owner: 'legan', createdAt: ago(at + 3), sessionId: null, agent,
    runs: [{
      id: runId, state: 'done', agent, startedAt: ago(at + 2), endedAt: ago(at), costUsd: 0.034, durationMs: 96000,
      steps: steps.map(([tool, label], i) => ({ id: `${runId}-${i + 1}`, tool, label, detail: '', state: 'done' })),
    }],
    turns: [{ id: runId + '-reply', role: 'legan', runId, at: ago(at), text: reply }],
  }
}

// The tasks behind the demo documents, decks and channel messages.
const linked = () => [
  finished({
    id: 'T-12', project: 'abc-acquisition', at: 1480,
    title: 'Báo cáo thẩm định tài chính Công ty ABC',
    request: 'Soạn báo cáo thẩm định tài chính Công ty ABC từ báo cáo tài chính kiểm toán 2025 và danh mục tài liệu DD. Mục 3 phân tích công nợ, phụ lục B là bảng số liệu.',
    steps: [['Read', 'Read Báo cáo tài chính kiểm toán 2025 - ABC.pdf'], ['Read', 'Read Danh mục yêu cầu tài liệu DD.xlsx'], ['Write', 'Wrote bao-cao-tham-dinh.md']],
    reply: 'Tôi đã soạn báo cáo thẩm định trong bao-cao-tham-dinh.md. Mục 3 nêu khoản phải thu quá hạn 41 tỷ đồng của hai khách hàng lớn.',
  }),
  finished({
    id: 'T-14', project: null, at: 3060,
    title: 'Hợp đồng dịch vụ tư vấn An Phát',
    request: 'Soạn hợp đồng dịch vụ tư vấn chiến lược với Công ty An Phát theo mẫu đính kèm. Phí 450 triệu đồng, thời hạn 6 tháng, thanh toán 2 đợt.',
    steps: [['Read', 'Read Mau hop dong DV.docx'], ['Read', 'Read Bao gia An Phat.pdf'], ['Write', 'Wrote hop-dong-an-phat.md']],
    reply: 'Bản nháp hợp đồng đã xong. Phí, thời hạn và 2 đợt thanh toán theo yêu cầu. Lần sửa sau đã thêm Điều 9 về bảo mật 24 tháng và Điều 12 về phạt vi phạm 8%.',
  }),
  finished({
    id: 'T-15', project: 'x-restructuring', at: 95,
    title: 'Tóm tắt biên bản họp HĐQT ngày 12/12',
    request: 'Tóm tắt biên bản họp HĐQT ngày 12/12 thành 1 trang, giữ các quyết định chính.',
    steps: [['Read', 'Read Bien ban HDQT 12-12.pdf'], ['Write', 'Wrote tom-tat-hdqt.md']],
    reply: 'Bản tóm tắt 1 trang đã xong, gồm ba quyết định về phương án tái cấu trúc. Lần cập nhật sau có thêm doanh thu Q3 ở trang 2.',
  }),
  finished({
    id: 'T-16', project: 'lease-renewal', at: 4320,
    title: 'Rà soát rủi ro gia hạn hợp đồng thuê',
    request: 'Đọc hợp đồng thuê 08/2021/HĐTVP và soạn bản ghi nhớ về các rủi ro khi gia hạn, kèm khuyến nghị.',
    steps: [['Read', 'Read Hợp đồng thuê văn phòng 08-2021.pdf'], ['WebSearch', 'Searched the web for “Bộ luật Dân sự 2015 thuê tài sản”'], ['Write', 'Drafted the memo in Documents']],
    reply: 'Tôi đã soạn bản ghi nhớ “Rủi ro khi gia hạn hợp đồng thuê văn phòng Sông Hồng Tower”. Rủi ro lớn nhất là mất quyền gia hạn nếu thông báo gửi sau ngày 31/12/2026.',
  }),
  {
    id: 'T-17', title: 'Soạn thông báo gia hạn gửi bên cho thuê', project: 'lease-renewal', status: 'todo', owner: 'me',
    request: 'Thông báo gia hạn hợp đồng thuê bằng văn bản, gửi trước ngày 24/12/2026.',
    createdAt: ago(1500), sessionId: null, agent: 'claude', runs: [], turns: [],
  },
  finished({
    id: 'T-18', project: 'pharma-entry', at: 2880,
    title: 'Soạn ghi nhớ khuyến nghị cho Hội đồng quản trị',
    request: 'Soạn ghi nhớ khuyến nghị về phương án thâm nhập thị trường bán lẻ dược phẩm, so sánh tự xây dựng và mua lại.',
    steps: [['Read', 'Read Báo cáo thị trường dược phẩm 2026.pdf'], ['Read', 'Read Danh sách chuỗi nhà thuốc miền Bắc.xlsx'], ['Write', 'Drafted the memo in Documents']],
    reply: 'Tôi đã soạn ghi nhớ khuyến nghị mua lại 51% một chuỗi nhà thuốc miền Bắc. Bản sửa với con số và mốc thời gian đang chờ bạn duyệt.',
  }),
  finished({
    id: 'T-19', project: 'investment-license', at: 300,
    title: 'Soạn công văn đề nghị gia hạn nộp hồ sơ',
    request: 'Soạn công văn gửi Sở Tài chính Hà Nội đề nghị gia hạn nộp hồ sơ điều chỉnh dự án đến hết ngày 31/01/2027.',
    steps: [['Read', 'Read Văn bản 4521-STC-ĐT.pdf'], ['Write', 'Drafted the letter in Documents']],
    reply: 'Công văn đề nghị gia hạn đã xong theo thể thức Nghị định 30/2020/NĐ-CP.',
  }),
  finished({
    id: 'T-20', project: 'phuc-an-retail', at: 2600,
    title: 'Dựng deck chiến lược cho phiên họp HĐQT',
    request: 'Dựng deck 8 slide về chiến lược thâm nhập bán lẻ 2027 cho phiên họp HĐQT, nêu khuyến nghị trước rồi đến số liệu.',
    steps: [['Read', 'Read Phỏng vấn chuyên gia ngành.docx'], ['Read', 'Read Mô hình tài chính v3.xlsx'], ['Write', 'Built the deck in Decks']],
    reply: 'Deck “Chiến lược thâm nhập thị trường bán lẻ 2027” đã sẵn sàng với 8 slide, khuyến nghị ở slide 2.',
  }),
  finished({
    id: 'T-21', project: 'phuc-an-retail', at: 40, status: 'in_progress',
    title: 'Đề xuất tái cấu trúc chuỗi cung ứng lạnh',
    request: 'Dựng đề xuất 7 slide từ các buổi phỏng vấn logistics và mô hình chi phí trong thư mục dự án.',
    steps: [['Read', 'Read Mô hình tài chính v3.xlsx']],
    reply: 'Tôi đang dựng deck đề xuất trong Decks. Bạn có thể xem tiến độ ở đó.',
  }),
  finished({
    id: 'T-22', project: 'sao-mai-dd', at: 4400,
    title: 'Tổng hợp kết quả thẩm định cho Ban đầu tư',
    request: 'Tổng hợp kết quả thẩm định tài chính và thương mại Sao Mai thành deck 6 slide cho Ban đầu tư.',
    steps: [['Read', 'Read Báo cáo tài chính kiểm toán 2022-2025 - Sao Mai.pdf'], ['Read', 'Read Dữ liệu bán hàng theo khách hàng.xlsx'], ['Write', 'Built the deck in Decks']],
    reply: 'Deck thẩm định đã xong. Rủi ro chính là 38% doanh thu đến từ hai khách hàng Nhật Bản.',
  }),
  {
    id: 'T-23', title: 'Cập nhật danh mục đầu tư quý 4', project: 'family-office-q4', status: 'in_progress', owner: 'legan',
    request: 'Tóm tắt hiệu quả quý 4 theo loại tài sản cho hội đồng gia đình, dựng thành deck.',
    createdAt: ago(800), sessionId: null, agent: 'claude',
    runs: [{
      id: 'run-t-23', state: 'failed', agent: 'claude', startedAt: ago(798), endedAt: ago(797),
      error: 'Legan could not open Danh_muc_Q4.xlsx because the file is password protected.',
      steps: [{ id: 'run-t-23-1', tool: 'Read', label: 'Read Danh_muc_Q4.xlsx', detail: '', state: 'failed' }],
    }],
    turns: [],
  },
]

export function data() {
  return {
    tasks: [
      {
        id: 'T-3',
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
        id: 'T-5',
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
        id: 'T-7',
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
        id: 'T-9',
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
        id: 'T-10',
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
      ...linked(),
    ],
  }
}

export function fresh() {
  return { tasks: [] }
}
