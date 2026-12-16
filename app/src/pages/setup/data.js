// Personal setup: the computer that runs tasks, connected accounts, templates and writing guidelines.
// The demo workspace has finished onboarding. A fresh account starts it from the first step.

export const STEPS = ['welcome', 'profile', 'computer', 'channels', 'project', 'task']

const demoRuns = () => [
  { id: 'run-41', task: 'Rà soát hợp đồng thuê văn phòng Lotte Center', project: 'Thẩm định pháp lý Dự án Sunrise', status: 'running', started: 'Started 09:38', duration: '4m so far' },
  { id: 'run-40', task: 'Tóm tắt Nghị định 13/2023 về bảo vệ dữ liệu cá nhân', project: 'Tư vấn tuân thủ An Phát', status: 'done', started: 'Today 08:52', duration: '6m 12s' },
  { id: 'run-39', task: 'Soạn bản ghi nhớ về điều kiện chuyển nhượng vốn', project: 'Thẩm định pháp lý Dự án Sunrise', status: 'done', started: 'Yesterday 16:20', duration: '11m 40s' },
  { id: 'run-38', task: 'Lập deck cập nhật HĐQT quý IV', project: 'Họp HĐQT quý IV', status: 'error', started: 'Yesterday 14:05', duration: '2m 05s', error: 'The template file was moved' },
  { id: 'run-37', task: 'Đối chiếu danh mục tài sản bảo đảm', project: 'Thẩm định pháp lý Dự án Sunrise', status: 'pending', started: 'Queued', duration: '' },
]

export const demoComputer = () => ({
  status: 'online',
  name: 'Quân’s MacBook Pro',
  os: 'macOS 15.2',
  worker: '0.4.2',
  // agent is the default for new tasks. A task can pick the other one.
  agent: 'claude',
  agents: { claude: { version: '2.1.4', state: 'ready' }, codex: { version: '0.71.0', state: 'ready' } },
  models: { claude: 'opus', codex: 'gpt-5-codex' },
  folder: '~/Legan',
  lastSeenAt: '2026-12-16T09:42:00',
  connectedAt: 'Dec 2, 2026',
  pairingCode: null,
  permissions: { files: true, web: true },
  runs: demoRuns(),
})

export const unchecked = () => ({ claude: { version: null, state: 'unknown' }, codex: { version: null, state: 'unknown' } })

export const emptyComputer = () => ({
  status: 'not_connected', name: null, os: null, worker: null,
  agent: 'claude', agents: unchecked(), models: { claude: 'opus', codex: 'gpt-5-codex' },
  folder: '~/Legan', lastSeenAt: null, connectedAt: null, pairingCode: null,
  permissions: { files: true, web: true }, runs: [],
})

const builtIn = () => [
  {
    id: 'tpl-legan-doc', name: 'Legan standard document', file: 'legan-standard.docx', format: 'docx', type: 'report', builtIn: true,
    size: '42 KB', uploaded: 'Included', font: 'Times New Roman', fontSize: '13 pt', layout: 'A4, margins 20, 20, 30, 15 mm',
    header: 'No letterhead', sections: ['Tiêu đề', 'Tóm tắt', 'Nội dung', 'Kết luận'],
  },
  {
    id: 'tpl-legan-deck', name: 'Legan standard deck', file: 'legan-standard.pptx', format: 'pptx', type: 'research-deck', builtIn: true,
    size: '1.2 MB', uploaded: 'Included', font: 'Inter', fontSize: 'Titles 24 pt', layout: '16:9, 12 column grid',
    header: 'Action titles', slides: 12, colors: ['#1F2A37', '#288164', '#B9BBBE'], sections: ['Trang bìa', 'Tóm tắt điều hành', 'Phân tích', 'Kiến nghị'],
  },
]

const uploaded = () => [
  {
    id: 'tpl-memo', name: 'Bản ghi nhớ pháp lý', file: 'ban-ghi-nho-phap-ly.docx', format: 'docx', type: 'legal-memo',
    size: '86 KB', uploaded: 'Dec 2', font: 'Times New Roman', fontSize: '13 pt', layout: 'A4, margins 20, 20, 30, 15 mm',
    header: 'Firm letterhead', sections: ['Tóm tắt vấn đề', 'Cơ sở pháp lý', 'Phân tích', 'Kết luận và kiến nghị'],
  },
  {
    id: 'tpl-letter', name: 'Công văn Minh Corp', file: 'cong-van-minh-corp.docx', format: 'docx', type: 'official-letter',
    size: '64 KB', uploaded: 'Dec 2', font: 'Times New Roman', fontSize: '14 pt', layout: 'A4, margins 20, 20, 30, 20 mm',
    header: 'National motto', sections: ['Trích yếu', 'Kính gửi', 'Nội dung', 'Nơi nhận'],
  },
  {
    id: 'tpl-minutes', name: 'Biên bản họp HĐQT', file: 'bien-ban-hop-hdqt.docx', format: 'docx', type: 'minutes',
    size: '58 KB', uploaded: 'Dec 5', font: 'Times New Roman', fontSize: '13 pt', layout: 'A4, margins 25, 20, 30, 15 mm',
    header: 'National motto', sections: ['Thành phần tham dự', 'Nội dung cuộc họp', 'Biểu quyết', 'Chữ ký'],
  },
  {
    id: 'tpl-ic', name: 'Tờ trình đầu tư', file: 'to-trinh-dau-tu.docx', format: 'docx', type: 'investment-memo',
    size: '112 KB', uploaded: 'Dec 9', font: 'Arial', fontSize: '11 pt', layout: 'A4, margins 25 mm',
    header: 'Firm letterhead', sections: ['Khuyến nghị', 'Tổng quan doanh nghiệp', 'Phân tích tài chính', 'Rủi ro chính'],
  },
  {
    id: 'tpl-board', name: 'Board update 2026', file: 'board-update-2026.pptx', format: 'pptx', type: 'board-deck',
    size: '3.4 MB', uploaded: 'Dec 5', font: 'Arial', fontSize: 'Titles 22 pt', layout: '16:9, 12 column grid',
    header: 'Action titles', slides: 18, colors: ['#1F3A5F', '#C8A24A', '#8A96A8'], sections: ['Trang bìa', 'Kết quả kinh doanh', 'Nội dung cần quyết định', 'Phụ lục'],
  },
  {
    id: 'tpl-proposal', name: 'Client proposal', file: 'client-proposal.pptx', format: 'pptx', type: 'proposal-deck',
    size: '2.1 MB', uploaded: 'Dec 11', font: 'Inter', fontSize: 'Titles 24 pt', layout: '16:9, 12 column grid',
    header: 'Action titles', slides: 14, colors: ['#22313F', '#288164', '#D9DDE2'], sections: ['Bối cảnh', 'Phạm vi công việc', 'Phương pháp', 'Phí và tiến độ'],
  },
]

const demoDefaults = {
  'legal-memo': 'tpl-memo', contract: 'tpl-legan-doc', 'official-letter': 'tpl-letter', minutes: 'tpl-minutes',
  'investment-memo': 'tpl-ic', report: 'tpl-legan-doc',
  'board-deck': 'tpl-board', 'proposal-deck': 'tpl-proposal', 'research-deck': 'tpl-legan-deck',
}

const freshDefaults = {
  'legal-memo': 'tpl-legan-doc', contract: 'tpl-legan-doc', 'official-letter': 'tpl-legan-doc', minutes: 'tpl-legan-doc',
  'investment-memo': 'tpl-legan-doc', report: 'tpl-legan-doc',
  'board-deck': 'tpl-legan-deck', 'proposal-deck': 'tpl-legan-deck', 'research-deck': 'tpl-legan-deck',
}

// Legan offers these three when an account has no guidelines yet.
export const suggestedGuidelines = () => [
  {
    id: 'g-tone', scope: 'all', title: 'Tone', enabled: true, updated: 'Dec 10',
    body: 'Viết trang trọng, rõ ràng và trực tiếp. Nêu kết luận trước, sau đó trình bày căn cứ. Không dùng từ ngữ cảm thán hoặc quảng cáo.',
    examples: [{ id: 'x1', avoid: 'Chúng tôi vô cùng vui mừng thông báo rằng giao dịch đã hoàn tất.', prefer: 'Giao dịch đã hoàn tất ngày 12/12/2026.' }],
  },
  {
    id: 'g-vn', scope: 'all', title: 'Vietnamese style', enabled: true, updated: 'Dec 10',
    body: 'Viết hoa tên văn bản và cơ quan theo Nghị định 30/2020/NĐ-CP. Dùng dấu chấm phân cách hàng nghìn và dấu phẩy thập phân. Số tiền xuất hiện lần đầu ghi thêm bằng chữ.',
    examples: [
      { id: 'x2', avoid: 'Bộ luật dân sự', prefer: 'Bộ luật Dân sự 2015' },
      { id: 'x3', avoid: '1,250.5 tỷ', prefer: '1.250,5 tỷ đồng' },
    ],
  },
  {
    id: 'g-cite', scope: 'all', title: 'Citations', enabled: true, updated: 'Dec 12',
    body: 'Trích dẫn đủ số hiệu, ngày ban hành và điều, khoản. Mỗi kết luận pháp lý có ít nhất một căn cứ. Nguồn trên web ghi kèm ngày truy cập.',
    examples: [{ id: 'x4', avoid: 'theo Luật Doanh nghiệp', prefer: 'khoản 2 Điều 17 Luật Doanh nghiệp 2020 (Luật số 59/2020/QH14)' }],
  },
]

const typeGuidelines = () => [
  {
    id: 'g-memo', scope: 'legal-memo', title: 'Legal memo structure', enabled: true, updated: 'Dec 12',
    body: 'Mở đầu bằng phần Tóm tắt không quá 5 dòng. Tách rõ Sự kiện, Vấn đề pháp lý, Phân tích và Kiến nghị. Xếp rủi ro theo mức Cao, Trung bình, Thấp.',
    examples: [],
  },
  {
    id: 'g-ic', scope: 'investment-memo', title: 'Investment memo', enabled: true, updated: 'Dec 9',
    body: 'Trang đầu nêu khuyến nghị, quy mô khoản đầu tư và 3 rủi ro chính. Số liệu tài chính tính bằng tỷ đồng, làm tròn 1 chữ số thập phân. Ghi rõ nguồn và kỳ báo cáo.',
    examples: [{ id: 'x5', avoid: 'Doanh thu tăng mạnh', prefer: 'Doanh thu 2025 đạt 1.284,6 tỷ đồng, tăng 18,2% (BCTC kiểm toán 2025)' }],
  },
  {
    id: 'g-board', scope: 'board-deck', title: 'Board deck', enabled: true, updated: 'Dec 5',
    body: 'Mỗi slide một thông điệp, viết thành tiêu đề hành động không quá 2 dòng. Tối đa 3 ý mỗi slide. Slide cuối liệt kê các nội dung cần HĐQT quyết định.',
    examples: [{ id: 'x6', avoid: 'Doanh thu quý III', prefer: 'Doanh thu quý III tăng 18% nhờ kênh doanh nghiệp' }],
  },
  {
    id: 'g-letter', scope: 'official-letter', title: 'Official letters', enabled: false, updated: 'Nov 28',
    body: 'Trích yếu ngắn gọn, bắt đầu bằng "V/v". Nơi nhận ghi đủ đơn vị và lưu văn thư. Không quá 2 trang.',
    examples: [],
  },
]

export function data() {
  return {
    betaSetup: {
      profile: { role: 'Partner', firmType: 'law' },
      computer: demoComputer(),
      accounts: {
        signIn: { provider: 'Google', email: 'quan@minhcorp.vn' },
        email: { status: 'connected', address: 'quan@minhcorp.vn', inbox: 'quan@tasks.legan.app' },
        telegram: { status: 'not_connected', handle: null },
      },
      onboarding: {
        step: 'task', done: [...STEPS], skipped: [], finished: true,
        project: 'Thẩm định pháp lý Dự án Sunrise', task: 'Rà soát hợp đồng thuê văn phòng Lotte Center',
      },
    },
    setupTemplates: { items: [...uploaded(), ...builtIn()], defaults: demoDefaults },
    setupGuidelines: [...suggestedGuidelines(), ...typeGuidelines()],
  }
}

export function fresh(state, info) {
  const email = info?.email || state.people?.[0]?.email || ''
  return {
    betaSetup: {
      profile: { role: '', firmType: null },
      computer: emptyComputer(),
      accounts: {
        signIn: { provider: 'Email', email },
        email: { status: 'not_connected', address: email, inbox: null },
        telegram: { status: 'not_connected', handle: null },
      },
      onboarding: { step: 'welcome', done: [], skipped: [], finished: false, project: '', task: '' },
    },
    setupTemplates: { items: builtIn(), defaults: { ...freshDefaults } },
    setupGuidelines: [],
  }
}
