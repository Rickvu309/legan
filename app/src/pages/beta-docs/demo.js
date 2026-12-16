// Demo content for the beta document editor. Plain data with no app imports, so the
// Word export test can load it in Node.

const HOUR = 3600e3
const DAY = 24 * HOUR

let seq = 0
export const block = (type, text = '', extra) => ({ id: 'bk' + ++seq, type, text, ...extra })
const p = (text, by) => block('p', text, by && { by })
const h = (text, by) => block('h', text, by && { by })
const li = (text, by) => block('li', text, by && { by })
const ol = (text, by) => block('ol', text, by && { by })
const table = (rows, by) => block('table', '', { rows, ...(by && { by }) })

// Page sizes in millimetres, type sizes in points. Margins follow each firm's house style;
// the Công văn margins and type follow Nghị định 30/2020/NĐ-CP, Phụ lục I.
export const docTemplates = [
  {
    id: 'cong-van',
    name: 'Công văn',
    summary: 'Official letter in the Vietnamese administrative format.',
    standard: 'Nghị định 30/2020/NĐ-CP',
    format: { paper: 'A4', width: 210, height: 297, margins: { top: 20, bottom: 20, left: 30, right: 15 }, font: 'Times New Roman', size: 14, line: 1.15, indent: 10, after: 6, align: 'justify' },
    fields: [
      { id: 'parentOrg', label: 'Parent body', placeholder: 'Parent body (optional)' },
      { id: 'org', label: 'Issuing body', required: true },
      { id: 'number', label: 'Number', required: true, placeholder: '01/2027/CV-AB' },
      { id: 'place', label: 'Place', required: true },
      { id: 'date', label: 'Date', required: true, placeholder: 'DD/MM/YYYY' },
      { id: 'subject', label: 'Subject', required: true, placeholder: 'V/v …' },
      { id: 'recipient', label: 'To', required: true },
      { id: 'signerTitle', label: 'Signer title', required: true },
      { id: 'signer', label: 'Signer', required: true },
      { id: 'cc', label: 'Copies to', multiline: true },
    ],
    guidelines: ['nd30', 'admin-style'],
    skeleton: () => [
      p('Căn cứ …;'),
      p('[Tên cơ quan] trân trọng đề nghị Quý cơ quan …'),
      p('Trân trọng cảm ơn./.'),
    ],
  },
  {
    id: 'legal-memo',
    name: 'Legal memo',
    summary: 'Privileged advice to a client, with issues, legal basis and recommendations.',
    standard: 'House style',
    format: { paper: 'A4', width: 210, height: 297, margins: { top: 25, bottom: 25, left: 30, right: 20 }, font: 'Times New Roman', size: 13, line: 1.3, indent: 0, after: 6, align: 'justify' },
    fields: [
      { id: 'to', label: 'To', required: true, placeholder: 'Client and contact person' },
      { id: 'from', label: 'From', required: true, placeholder: 'Lawyer and firm' },
      { id: 'date', label: 'Date', required: true, placeholder: 'DD/MM/YYYY' },
      { id: 're', label: 'Subject', required: true, placeholder: 'What the memo answers' },
    ],
    guidelines: ['legal-citation', 'answer-first', 'confidential'],
    skeleton: () => [
      h('I. Tóm tắt'), p(''),
      h('II. Vấn đề pháp lý'), p(''),
      h('III. Cơ sở pháp lý'), p(''),
      h('IV. Khuyến nghị'), li(''),
    ],
  },
  {
    id: 'consulting-memo',
    name: 'Consulting memo',
    summary: 'Recommendation first, then evidence and next steps, for a board or sponsor.',
    standard: 'House style',
    format: { paper: 'A4', width: 210, height: 297, margins: { top: 20, bottom: 20, left: 20, right: 20 }, font: 'Arial', size: 11, line: 1.15, indent: 0, after: 6, align: 'left' },
    fields: [
      { id: 'to', label: 'To', required: true, placeholder: 'Board, sponsor or client' },
      { id: 'from', label: 'From', required: true, placeholder: 'Team or author' },
      { id: 'date', label: 'Date', required: true, placeholder: 'DD/MM/YYYY' },
    ],
    guidelines: ['answer-first', 'limit-english'],
    skeleton: () => [
      h('Khuyến nghị'), p(''),
      h('Bối cảnh'), li(''),
      h('Phương án'), p(''),
      h('Bước tiếp theo'), ol(''),
    ],
  },
  {
    id: 'blank',
    name: 'Blank',
    summary: 'No fixed structure. Exports as a plain A4 document.',
    standard: 'Basic',
    format: { paper: 'A4', width: 210, height: 297, margins: { top: 25, bottom: 25, left: 25, right: 25 }, font: 'Arial', size: 11, line: 1.15, indent: 0, after: 6, align: 'left' },
    fields: [],
    guidelines: [],
    skeleton: () => [p('')],
  },
]

export const docGuidelines = [
  { id: 'nd30', name: 'Nghị định 30/2020 format', text: 'Khổ A4, lề trên và dưới 20 mm, lề trái 30 mm, lề phải 15 mm. Phông Times New Roman, nội dung cỡ 13 đến 14. Có quốc hiệu, tiêu ngữ, số và ký hiệu, trích yếu, nơi nhận.' },
  { id: 'admin-style', name: 'Administrative Vietnamese', text: 'Câu ngắn, rõ chủ thể và hành động. Không dùng từ địa phương hoặc khẩu ngữ. Viết hoa tên cơ quan theo Phụ lục II Nghị định 30.' },
  { id: 'legal-citation', name: 'Cite clauses and laws', text: 'Dẫn chiếu đầy đủ điều, khoản và tên văn bản, ví dụ: Điều 472 Bộ luật Dân sự 2015. Ghi rõ điều khoản hợp đồng được viện dẫn.' },
  { id: 'answer-first', name: 'Answer first', text: 'Nêu kết luận và khuyến nghị ngay đoạn đầu, sau đó mới trình bày phân tích và số liệu hỗ trợ.' },
  { id: 'limit-english', name: 'Limit English terms', text: 'Chỉ giữ thuật ngữ tiếng Anh khi chưa có từ tương đương. Giải thích nghĩa ở lần xuất hiện đầu tiên.' },
  { id: 'confidential', name: 'Confidential marking', text: 'Ghi “Bảo mật, đặc quyền luật sư và khách hàng” dưới tiêu đề. Không gửi kèm tài liệu nội bộ của khách hàng khác.' },
]

// Used only when the projects area has not supplied state.betaProjects.
export const docProjects = [
  { id: 'lease-renewal', name: 'Gia hạn thuê văn phòng Sông Hồng Tower', tasks: [{ id: 'LB-12', title: 'Rà soát rủi ro gia hạn hợp đồng thuê' }, { id: 'LB-14', title: 'Soạn thông báo gia hạn gửi bên cho thuê' }] },
  { id: 'pharma-entry', name: 'Thâm nhập thị trường dược phẩm', tasks: [{ id: 'LB-21', title: 'Soạn ghi nhớ khuyến nghị cho Hội đồng quản trị' }] },
  { id: 'investment-license', name: 'Điều chỉnh giấy chứng nhận đầu tư', tasks: [{ id: 'LB-30', title: 'Soạn công văn đề nghị gia hạn nộp hồ sơ' }] },
]

const clone = blocks => blocks.map(b => ({ ...b, ...(b.rows && { rows: b.rows.map(r => [...r]) }) }))

function leaseMemo(now) {
  const v1 = [
    h('I. Tóm tắt', 'legan'),
    p('Hợp đồng thuê số 08/2021/HĐTVP hết hạn ngày 31/03/2027. Về cơ bản, quyền gia hạn của bên thuê chỉ phát sinh nếu bên thuê thông báo bằng văn bản trước ít nhất 90 ngày, tức là chậm nhất ngày 31/12/2026.', 'legan'),
    h('II. Các rủi ro chính', 'legan'),
    ol('Mất quyền gia hạn nếu thông báo được gửi sau ngày 31/12/2026, vì khi đó bên cho thuê có quyền từ chối gia hạn theo Điều 4.2 của hợp đồng thuê.', 'legan'),
    ol('Giá thuê có thể tăng đáng kể vì Điều 5.3 cho phép điều chỉnh theo “giá thị trường”.', 'legan'),
    ol('Chi phí hoàn trả mặt bằng theo Điều 9.1.', 'legan'),
    h('III. Cơ sở pháp lý', 'legan'),
    p('Hợp đồng thuê văn phòng được điều chỉnh bởi Bộ luật Dân sự 2015, các điều về hợp đồng thuê tài sản từ Điều 472, và Luật Kinh doanh bất động sản 2023. Thời hạn và điều kiện gia hạn do các bên thỏa thuận trong hợp đồng.', 'legan'),
    h('IV. Khuyến nghị', 'legan'),
    li('Gửi thông báo gia hạn bằng văn bản trước ngày 24/12/2026.', 'legan'),
    li('Đề xuất bổ sung mức trần điều chỉnh giá thuê.', 'legan'),
  ]
  const v2 = clone(v1)
  v2[1] = { ...v2[1], text: 'Hợp đồng thuê số 08/2021/HĐTVP hết hạn ngày 31/03/2027. Quyền gia hạn chỉ phát sinh nếu bên thuê thông báo bằng văn bản trước ít nhất 90 ngày, tức là chậm nhất ngày 31/12/2026. Chúng tôi khuyến nghị gửi thông báo trong tuần này và đồng thời đề xuất sửa điều khoản điều chỉnh giá thuê.', by: 'me' }
  v2[3] = { ...v2[3], text: 'Mất quyền gia hạn: nếu thông báo gửi sau ngày 31/12/2026, bên cho thuê có quyền từ chối gia hạn theo Điều 4.2 của hợp đồng.', by: 'me' }
  v2[4] = { ...v2[4], text: 'Tăng giá thuê không giới hạn: Điều 5.3 cho phép điều chỉnh theo “giá thị trường” mà không có mức trần.', by: 'me' }
  v2[5] = { ...v2[5], text: 'Chi phí hoàn trả mặt bằng: Điều 9.1 yêu cầu khôi phục nguyên trạng, ước tính 1,2 đến 1,8 tỷ đồng.', by: 'me' }
  v2.push(li('Yêu cầu lập biên bản hiện trạng mặt bằng làm căn cứ hoàn trả.'))
  const v3 = clone(v2)
  v3.splice(6, 0, table([
    ['Rủi ro', 'Mức độ', 'Hành động', 'Hạn'],
    ['Mất quyền gia hạn', 'Cao', 'Gửi thông báo gia hạn', '24/12/2026'],
    ['Tăng giá thuê', 'Trung bình', 'Đàm phán mức trần 5% mỗi năm', '15/01/2027'],
    ['Hoàn trả mặt bằng', 'Trung bình', 'Thỏa thuận danh mục hoàn trả', '28/02/2027'],
  ], 'legan'))
  v3[11] = { ...v3[11], text: 'Đề xuất bổ sung mức trần điều chỉnh giá thuê 5% mỗi năm.', by: 'legan' }
  return {
    id: 'lease-memo',
    project: 'lease-renewal',
    task: 'LB-12',
    title: 'Rủi ro khi gia hạn hợp đồng thuê văn phòng Sông Hồng Tower',
    template: 'legal-memo',
    guidelines: ['legal-citation', 'answer-first', 'confidential'],
    fields: {
      to: 'Ông Trần Minh Đức, Giám đốc Tài chính, Công ty Cổ phần Đầu tư Hưng Thịnh',
      from: 'Luật sư Nguyễn Thu Hà, Công ty Luật TNHH An Phúc',
      date: '16/12/2026',
      re: 'Rủi ro pháp lý khi gia hạn hợp đồng thuê văn phòng số 08/2021/HĐTVP',
    },
    updatedAt: now - 3 * HOUR,
    updatedBy: 'legan',
    blocks: clone(v3),
    versions: [
      { n: 3, at: now - 3 * HOUR, by: 'legan', note: 'Added a risk table and a 5% cap', blocks: v3 },
      { n: 2, at: now - DAY - 2 * HOUR, by: 'me', note: 'Tightened the summary and risks', blocks: v2 },
      { n: 1, at: now - 3 * DAY, by: 'legan', note: 'First draft from LB-12', blocks: v1 },
    ],
  }
}

function marketMemo(now) {
  const v1 = [
    h('Khuyến nghị', 'legan'),
    p('Sau khi xem xét nhiều yếu tố, chúng tôi cho rằng Tập đoàn nên cân nhắc việc thâm nhập thị trường bán lẻ dược phẩm, và phương án phù hợp hơn có lẽ là mua lại cổ phần chi phối của một chuỗi nhà thuốc hiện có tại miền Bắc thay vì tự xây dựng một chuỗi mới từ đầu.', 'legan'),
    h('Bối cảnh thị trường', 'legan'),
    li('Quy mô thị trường dược phẩm Việt Nam ước đạt khoảng 8 tỷ USD năm 2026, tăng trưởng 8 đến 10% mỗi năm.', 'legan'),
    li('Nhà thuốc chuỗi chiếm khoảng 20% doanh thu kênh bán lẻ, phần còn lại thuộc nhà thuốc độc lập.', 'legan'),
    h('So sánh phương án', 'legan'),
    table([
      ['Tiêu chí', 'Tự xây dựng', 'Mua lại 51%'],
      ['Thời gian đạt 200 điểm bán', '4 đến 5 năm', '12 đến 18 tháng'],
      ['Vốn đầu tư ban đầu', 'Khoảng 600 tỷ đồng', 'Khoảng 900 tỷ đồng'],
      ['Rủi ro cấp phép', 'Cao', 'Thấp'],
    ], 'legan'),
    h('Bước tiếp theo', 'legan'),
    ol('Phê duyệt ngân sách thẩm định 4 tỷ đồng trong tháng 01/2027.', 'legan'),
    ol('Lập danh sách ngắn ba mục tiêu mua lại.', 'legan'),
    ol('Trình Hội đồng quản trị phương án định giá trong quý 1/2027.', 'legan'),
  ]
  const blocks = clone(v1)
  return {
    id: 'market-entry',
    project: 'pharma-entry',
    task: 'LB-21',
    title: 'Khuyến nghị thâm nhập chuỗi nhà thuốc bán lẻ',
    template: 'consulting-memo',
    guidelines: ['answer-first', 'limit-english'],
    fields: { to: 'Hội đồng quản trị, Tập đoàn Minh Phát', from: 'Nhóm chiến lược tập đoàn', date: '15/12/2026' },
    updatedAt: now - 25 * 60e3,
    updatedBy: 'legan',
    blocks,
    // Legan revised the memo from the task thread and is waiting for review.
    review: {
      status: 'ready',
      prompt: 'Đưa con số và mốc thời gian vào đoạn khuyến nghị, viết ngắn hơn',
      scope: 'document',
      source: 'LB-21',
      at: now - 25 * 60e3,
      changes: [
        { id: 'c1', kind: 'replace', target: blocks[1].id, block: { ...blocks[1], text: 'Tập đoàn nên mua lại 51% một chuỗi nhà thuốc có 150 đến 250 điểm bán tại miền Bắc thay vì tự xây dựng. Phương án này đạt quy mô 200 điểm bán sớm hơn khoảng 3 năm và giảm rủi ro cấp phép, với vốn ban đầu khoảng 900 tỷ đồng.', by: 'legan' } },
        { id: 'c2', kind: 'insert', after: blocks[4].id, block: block('li', 'Biên lợi nhuận gộp của nhà thuốc chuỗi khoảng 22 đến 25%, cao hơn nhà thuốc độc lập nhờ lợi thế mua hàng tập trung.', { by: 'legan' }) },
        { id: 'c3', kind: 'replace', target: blocks[9].id, block: { ...blocks[9], text: 'Lập danh sách ngắn ba mục tiêu mua lại và tiếp cận sơ bộ trước ngày 28/02/2027.', by: 'legan' } },
      ],
    },
    versions: [
      { n: 1, at: now - 2 * DAY, by: 'legan', note: 'First draft from LB-21', blocks: v1 },
    ],
  }
}

function congVan(now) {
  const v1 = [
    p('Căn cứ Luật Đầu tư số 61/2020/QH14 ngày 17 tháng 6 năm 2020;', 'legan'),
    p('Công ty Cổ phần Đầu tư Hưng Thịnh (sau đây gọi là Công ty) trân trọng cảm ơn Quý Sở đã hướng dẫn hoàn thiện hồ sơ điều chỉnh Giấy chứng nhận đăng ký đầu tư dự án Tổ hợp văn phòng Hưng Thịnh.', 'legan'),
    p('Do cần thêm thời gian để hoàn tất báo cáo đánh giá tác động môi trường điều chỉnh, Công ty kính đề nghị Quý Sở xem xét, cho phép gia hạn thời hạn nộp hồ sơ bổ sung đến hết ngày 31 tháng 01 năm 2027.', 'legan'),
    p('Trân trọng cảm ơn sự quan tâm, hỗ trợ của Quý Sở./.', 'legan'),
  ]
  const v2 = clone(v1)
  v2.splice(1, 0, p('Căn cứ Văn bản số 4521/STC-ĐT ngày 02 tháng 12 năm 2026 của Sở Tài chính Thành phố Hà Nội về việc bổ sung hồ sơ điều chỉnh dự án;'))
  v2.splice(4, 0, p('Công ty cam kết nộp đầy đủ hồ sơ trong thời hạn được gia hạn và chịu trách nhiệm về tính chính xác của các thông tin đã cung cấp.'))
  return {
    id: 'cong-van-gia-han',
    project: 'investment-license',
    task: 'LB-30',
    title: 'Công văn đề nghị gia hạn nộp hồ sơ điều chỉnh dự án',
    template: 'cong-van',
    guidelines: ['nd30', 'admin-style'],
    fields: {
      parentOrg: '',
      org: 'Công ty Cổ phần Đầu tư Hưng Thịnh',
      number: '126/2026/CV-HT',
      place: 'Hà Nội',
      date: '16/12/2026',
      subject: 'V/v đề nghị gia hạn thời hạn nộp hồ sơ điều chỉnh Giấy chứng nhận đăng ký đầu tư',
      recipient: 'Sở Tài chính Thành phố Hà Nội',
      signerTitle: 'Tổng Giám đốc',
      signer: 'Lê Hoàng Nam',
      cc: 'Như trên;\nLưu: VT, PC.',
    },
    updatedAt: now - 50 * 60e3,
    updatedBy: 'me',
    blocks: clone(v2),
    versions: [
      { n: 2, at: now - 50 * 60e3, by: 'me', note: 'Added the department letter and a commitment', blocks: v2 },
      { n: 1, at: now - 5 * HOUR, by: 'legan', note: 'Drafted from LB-30', blocks: v1 },
    ],
  }
}

export function demoDocs(now = Date.now()) {
  return [marketMemo(now), congVan(now), leaseMemo(now)]
}
