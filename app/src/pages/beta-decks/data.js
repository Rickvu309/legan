// Decks: consulting slide decks that open from a task or project, with their saved versions.
// A slide is { id, layout, title, body, notes, source } plus `chart`, `columns` or `table` for the layouts that need them.
// `body` holds one bullet or subtitle per line.

const retailSlides = [
  {
    id: 'rt-1', layout: 'title',
    title: 'Chiến lược thâm nhập thị trường bán lẻ 2027',
    body: 'Tập đoàn Phúc An\nTài liệu thảo luận với Hội đồng quản trị\nTháng 12/2026',
    notes: 'Mở đầu: nhắc lại yêu cầu của HĐQT tại phiên họp tháng 10 và mục tiêu của buổi hôm nay là chốt phương án thí điểm.',
    source: '',
  },
  {
    id: 'rt-2', layout: 'action',
    title: 'Phúc An nên vào bán lẻ tiện lợi tại TP.HCM và Hà Nội trước, đạt 320 cửa hàng vào cuối 2027',
    body: [
      'Kênh hiện đại tăng 11%/năm, nhanh gấp đôi kênh truyền thống',
      'Cửa hàng tiện lợi có biên EBITDA 6-8%, cao nhất trong các mô hình bán lẻ thực phẩm',
      'Chuỗi cung ứng thực phẩm tươi là lợi thế khác biệt so với ba chuỗi dẫn đầu',
      'Tổng vốn đầu tư 1.450 tỷ đồng, hoàn vốn trong 4,5 năm',
    ].join('\n'),
    notes: 'Đây là slide quan trọng nhất. Nếu chỉ có 2 phút, trình bày slide này rồi chuyển sang đề xuất ở slide 8.',
    source: 'Nguồn: Tổng cục Thống kê (2025); phỏng vấn 14 chuyên gia ngành; phân tích của nhóm dự án',
  },
  {
    id: 'rt-3', layout: 'section',
    title: 'Thị trường và cạnh tranh',
    body: 'Quy mô, tốc độ tăng trưởng và vị thế của các chuỗi hiện có',
    notes: '',
    source: '',
  },
  {
    id: 'rt-4', layout: 'chart',
    title: 'Kênh hiện đại sẽ chiếm 38% doanh thu bán lẻ thực phẩm vào 2027, từ 27% năm 2023',
    body: 'Tăng trưởng kép 8,9%/năm, dẫn dắt bởi đô thị loại I và nhóm khách hàng dưới 35 tuổi',
    chart: {
      label: 'Tỷ trọng kênh hiện đại trong doanh thu bán lẻ thực phẩm, %',
      unit: '%',
      series: [
        { label: '2023', value: 27 }, { label: '2024', value: 29 }, { label: '2025', value: 32 },
        { label: '2026E', value: 35 }, { label: '2027E', value: 38 },
      ],
    },
    notes: 'Số liệu 2026 và 2027 là ước tính của nhóm dự án dựa trên kịch bản cơ sở.',
    source: 'Nguồn: Tổng cục Thống kê; Euromonitor (2025); E là ước tính của nhóm dự án',
  },
  {
    id: 'rt-5', layout: 'twoColumn',
    title: 'Cửa hàng tiện lợi hấp dẫn hơn siêu thị mini về biên lợi nhuận và tốc độ mở rộng',
    body: '',
    columns: [
      { heading: 'Cửa hàng tiện lợi', text: 'Biên EBITDA 6-8%\nVốn 2,5 tỷ đồng mỗi cửa hàng\nHoàn vốn sau 3-4 năm\nMở được 25-30 cửa hàng mỗi tháng' },
      { heading: 'Siêu thị mini', text: 'Biên EBITDA 3-5%\nVốn 6 tỷ đồng mỗi cửa hàng\nHoàn vốn sau 5-6 năm\nMở được 8-10 cửa hàng mỗi tháng' },
    ],
    notes: 'Nếu HĐQT hỏi về siêu thị mini: không loại trừ, nhưng để sau giai đoạn nhân rộng.',
    source: 'Nguồn: Báo cáo tài chính của 6 chuỗi niêm yết (2023-2025); phân tích của nhóm dự án',
  },
  {
    id: 'rt-6', layout: 'table',
    title: 'Ba chuỗi dẫn đầu nắm 61% số cửa hàng, nhưng chỉ một chuỗi mạnh về thực phẩm tươi',
    body: '',
    table: {
      columns: ['Chuỗi', 'Số cửa hàng', 'Thị phần', 'Thực phẩm tươi'],
      rows: [
        ['MiniMart Việt', '3.600', '34%', 'Trung bình'],
        ['Xanh Market', '1.700', '16%', 'Mạnh'],
        ['QuickStop', '480', '11%', 'Yếu'],
        ['Phúc An (mục tiêu 2027)', '320', '2%', 'Rất mạnh'],
      ],
    },
    notes: 'Tên chuỗi đã được ẩn danh theo yêu cầu của khách hàng.',
    source: 'Nguồn: Khảo sát cửa hàng tháng 11/2026; công bố của doanh nghiệp',
  },
  {
    id: 'rt-7', layout: 'action',
    title: 'Lộ trình ba giai đoạn: thí điểm 40 cửa hàng, nhân rộng tại hai thành phố, rồi mở nhượng quyền',
    body: [
      'Quý 1-2/2027: thí điểm 40 cửa hàng tại quận 1, 3, 7 và Cầu Giấy',
      'Quý 3-4/2027: nhân rộng lên 320 cửa hàng nếu doanh thu mỗi cửa hàng đạt 45 triệu đồng/ngày',
      '2028: mở nhượng quyền tại 5 tỉnh thành có hệ thống kho lạnh sẵn có',
    ].join('\n'),
    notes: 'Nhấn mạnh điểm dừng: chỉ nhân rộng khi đạt ngưỡng doanh thu.',
    source: 'Nguồn: Mô hình tài chính của nhóm dự án, phiên bản 3',
  },
  {
    id: 'rt-8', layout: 'action',
    title: 'Đề xuất HĐQT phê duyệt ngân sách thí điểm 180 tỷ đồng trong quý 1/2027',
    body: [
      'Phê duyệt ngân sách thí điểm và chỉ tiêu dừng',
      'Giao Ban điều hành chọn đối tác mặt bằng trước 15/01/2027',
      'Báo cáo kết quả thí điểm tại phiên họp tháng 7/2027',
    ].join('\n'),
    notes: 'Kết thúc bằng câu hỏi xin quyết định.',
    source: '',
  },
]

const retailV1 = [
  retailSlides[0],
  { ...retailSlides[1], title: 'Tóm tắt', source: '' },
  { ...retailSlides[3], title: 'Quy mô thị trường', source: '' },
  { ...retailSlides[4], title: 'So sánh mô hình' },
  { ...retailSlides[6], title: 'Lộ trình' },
  { ...retailSlides[7], title: 'Bước tiếp theo' },
]
const retailV2 = retailV1.map(s => s.id === 'rt-2' ? { ...retailSlides[1], source: '' } : s)
const retailV3 = [
  ...retailSlides.slice(0, 5), retailSlides[6], { ...retailSlides[7], title: 'Bước tiếp theo' },
]

const diligenceSlides = [
  {
    id: 'dd-1', layout: 'title',
    title: 'Báo cáo thẩm định Công ty CP Thực phẩm Sao Mai',
    body: 'Quỹ Đầu tư Hưng Thịnh\nKết quả thẩm định tài chính và thương mại\nBản nháp, tháng 12/2026',
    notes: '', source: '',
  },
  {
    id: 'dd-2', layout: 'action',
    title: 'Sao Mai đáng đầu tư ở mức định giá 6,5-7 lần EBITDA, với ba điều kiện đi kèm',
    body: [
      'Doanh thu tăng 14%/năm giai đoạn 2022-2025, chủ yếu từ kênh xuất khẩu',
      'Biên lợi nhuận gộp ổn định ở 22%, cao hơn trung bình ngành 4 điểm',
      'Rủi ro chính: 38% doanh thu đến từ hai khách hàng Nhật Bản',
    ].join('\n'),
    notes: 'Ba điều kiện được nêu cụ thể ở slide 6.',
    source: 'Nguồn: Báo cáo tài chính kiểm toán 2022-2025; phỏng vấn ban điều hành',
  },
  {
    id: 'dd-3', layout: 'chart',
    title: 'Doanh thu đạt 1.240 tỷ đồng năm 2025, tăng gần 1,5 lần sau ba năm',
    body: 'Xuất khẩu đóng góp 71% mức tăng',
    chart: {
      label: 'Doanh thu thuần, tỷ đồng',
      unit: '',
      series: [{ label: '2022', value: 835 }, { label: '2023', value: 940 }, { label: '2024', value: 1085 }, { label: '2025', value: 1240 }],
    },
    notes: '', source: 'Nguồn: Báo cáo tài chính kiểm toán 2022-2025',
  },
  {
    id: 'dd-4', layout: 'table',
    title: 'Hai khách hàng lớn nhất chiếm 38% doanh thu, mức tập trung cao so với ngành',
    body: '',
    table: {
      columns: ['Khách hàng', 'Thị trường', 'Tỷ trọng 2025', 'Hợp đồng đến'],
      rows: [['Khách hàng A', 'Nhật Bản', '24%', '2028'], ['Khách hàng B', 'Nhật Bản', '14%', '2027'], ['Còn lại (42 khách hàng)', 'Đa dạng', '62%', 'Theo năm']],
    },
    notes: '', source: 'Nguồn: Dữ liệu bán hàng do Sao Mai cung cấp',
  },
  {
    id: 'dd-5', layout: 'twoColumn',
    title: 'Điểm mạnh về vận hành bù đắp phần lớn rủi ro thương mại',
    body: '',
    columns: [
      { heading: 'Điểm mạnh', text: 'Nhà máy đạt chuẩn BRC và HACCP\nChi phí sản xuất thấp hơn đối thủ 9%\nĐội ngũ quản lý gắn bó trên 10 năm' },
      { heading: 'Rủi ro', text: 'Phụ thuộc hai khách hàng Nhật Bản\nGiá nguyên liệu biến động mạnh\nChưa có hệ thống ERP thống nhất' },
    ],
    notes: '', source: 'Nguồn: Khảo sát nhà máy ngày 02/12/2026; phỏng vấn ban điều hành',
  },
  {
    id: 'dd-6', layout: 'action',
    title: 'Đề xuất ba điều kiện tiên quyết trước khi ký hợp đồng mua bán cổ phần',
    body: 'Gia hạn hợp đồng với Khách hàng B đến 2029\nCơ chế điều chỉnh giá theo EBITDA năm 2026\nCam kết ở lại 3 năm của Tổng giám đốc và Giám đốc tài chính',
    notes: '', source: '',
  },
]

// The current draft has unsaved edits on top of version 2: a sharper recommendation slide.
const diligenceDraft = diligenceSlides.map(s => s.id === 'dd-6' ? { ...s, title: 'Điều kiện tiên quyết' } : s)

export function data() {
  return {
    decks: [
      {
        id: 'retail-2027', project: 'phuc-an-retail', projectName: 'Phúc An: Mở rộng bán lẻ',
        task: 'PA-14', taskTitle: 'Dựng deck chiến lược cho phiên họp HĐQT',
        title: 'Chiến lược thâm nhập thị trường bán lẻ 2027', template: 'storyline', status: 'ready',
        updatedAt: '2026-12-16T09:40:00', updatedBy: 'mv', slides: retailSlides,
        versions: [
          { n: 4, at: '2026-12-16T09:40:00', by: 'mv', note: 'Ready for partner review', slides: retailSlides },
          { n: 3, at: '2026-12-15T17:05:00', by: 'legan', note: 'Added the market chart, competitor table and sources', slides: retailV3 },
          { n: 2, at: '2026-12-15T10:20:00', by: 'mv', note: 'Rewrote the executive summary', slides: retailV2 },
          { n: 1, at: '2026-12-14T16:30:00', by: 'legan', note: 'First draft from the task brief', slides: retailV1 },
        ],
      },
      {
        id: 'sao-mai-dd', project: 'sao-mai-dd', projectName: 'Sao Mai: Thẩm định mua lại',
        task: 'SM-6', taskTitle: 'Tổng hợp kết quả thẩm định cho Ban đầu tư',
        title: 'Báo cáo thẩm định Công ty CP Thực phẩm Sao Mai', template: 'diligence', status: 'ready',
        updatedAt: '2026-12-16T08:55:00', updatedBy: 'mv', slides: diligenceSlides,
        versions: [
          { n: 2, at: '2026-12-15T15:10:00', by: 'legan', note: 'Added the customer concentration table', slides: diligenceDraft },
          { n: 1, at: '2026-12-13T11:00:00', by: 'legan', note: 'First draft from the data room', slides: diligenceDraft.filter(s => s.id !== 'dd-4') },
        ],
      },
      {
        id: 'supply-chain', project: 'phuc-an-retail', projectName: 'Phúc An: Mở rộng bán lẻ',
        task: 'PA-17', taskTitle: 'Đề xuất tái cấu trúc chuỗi cung ứng lạnh',
        title: 'Đề xuất tái cấu trúc chuỗi cung ứng lạnh', template: 'storyline', status: 'building',
        build: { step: 2, prompt: 'Build a 7-slide proposal from the logistics interviews and the cost model in the project files' },
        updatedAt: '2026-12-16T09:10:00', updatedBy: 'legan', slides: [], versions: [],
      },
      {
        id: 'portfolio-q4', project: 'tran-family', projectName: 'Gia đình Trần: Danh mục 2026',
        task: 'FO-3', taskTitle: 'Cập nhật danh mục đầu tư quý 4',
        title: 'Cập nhật danh mục đầu tư quý 4/2026', template: 'board', status: 'failed',
        build: {
          step: 1, prompt: 'Summarize Q4 performance by asset class for the family council',
          error: 'Legan could not open Danh_muc_Q4.xlsx because the file is password protected.',
        },
        updatedAt: '2026-12-15T20:45:00', updatedBy: 'legan', slides: [], versions: [],
      },
    ],
    deckTemplates: templates(),
  }
}

export function fresh() {
  return { decks: [], deckTemplates: templates() }
}

function templates() {
  return [
    {
      id: 'storyline', name: 'Consulting storyline', description: 'Answer first, then the evidence and a clear ask.',
      slides: [
        { layout: 'title', title: 'Deck title', body: 'Client name\nPurpose of the meeting\nMonth and year' },
        { layout: 'action', title: 'State the answer in one sentence', body: 'First supporting reason\nSecond supporting reason\nThird supporting reason', source: 'Source: name the data and the year' },
        { layout: 'section', title: 'Section name', body: 'What this section proves' },
        {
          layout: 'chart', title: 'Say what the chart shows, not what it is', body: 'One-line takeaway',
          chart: { label: 'Metric, unit', unit: '', series: [{ label: '2024', value: 40 }, { label: '2025', value: 55 }, { label: '2026', value: 70 }] },
          source: 'Source: name the data and the year',
        },
        { layout: 'action', title: 'The decision we need today', body: 'Decision\nOwner and date\nNext checkpoint' },
      ],
    },
    {
      id: 'diligence', name: 'Due diligence', description: 'Recommendation, financials, risks and conditions.',
      slides: [
        { layout: 'title', title: 'Due diligence report', body: 'Target company\nPrepared for the investment committee\nDraft' },
        { layout: 'action', title: 'Recommendation and valuation range', body: 'Investment thesis\nKey risk\nConditions' },
        {
          layout: 'chart', title: 'Revenue trend in one sentence', body: 'Driver of growth',
          chart: { label: 'Revenue', unit: '', series: [{ label: 'Y1', value: 60 }, { label: 'Y2', value: 72 }, { label: 'Y3', value: 85 }] },
          source: 'Source: audited accounts',
        },
        { layout: 'twoColumn', title: 'Strengths outweigh the main risks', columns: [{ heading: 'Strengths', text: 'Strength\nStrength' }, { heading: 'Risks', text: 'Risk\nRisk' }] },
      ],
    },
    {
      id: 'board', name: 'Board update', description: 'Results against plan, issues and decisions needed.',
      slides: [
        { layout: 'title', title: 'Board update', body: 'Company\nQuarter' },
        { layout: 'table', title: 'Results against plan', table: { columns: ['Metric', 'Plan', 'Actual', 'Gap'], rows: [['Revenue', '', '', ''], ['EBITDA', '', '', '']] } },
        { layout: 'action', title: 'Decisions needed from the board', body: 'Decision one\nDecision two' },
      ],
    },
    { id: 'blank', name: 'Blank', description: 'One title slide. Add the rest yourself.', slides: [{ layout: 'title', title: 'Untitled deck', body: '' }] },
  ]
}
