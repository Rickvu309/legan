import type { Deck } from './model.ts'

export const SAMPLE: Deck = {
  slides: [
    { id: 's1', layout: 'title', title: 'Báo cáo thẩm định – Phúc An', body: 'Target company\nPrepared for the investment committee\nDraft', notes: '', source: '' },
    { id: 's2', layout: 'action', title: 'Bán lẻ tiện lợi là con đường nhanh nhất', body: 'Lý do một\nLý do hai', notes: 'Nhấn mạnh 320 cửa hàng.', source: 'Nguồn: Legan' },
    { id: 's3', layout: 'section', title: 'Thị trường', body: 'Phần này chứng minh điều gì', notes: '', source: '' },
    {
      id: 's4', layout: 'chart', title: 'Doanh thu tăng đều', body: 'Tăng 18% mỗi năm', notes: '', source: 'Nguồn: BCTC',
      chart: { label: 'Doanh thu, tỷ đồng', unit: '', series: [{ label: '2024', value: 1250 }, { label: '2025', value: 1480 }, { label: '2026E', value: 1720.5 }] },
    },
    { id: 's5', layout: 'twoColumn', title: 'Điểm mạnh và rủi ro', body: '', notes: '', source: '', columns: [{ heading: 'Điểm mạnh', text: 'Một\nHai' }, { heading: 'Rủi ro', text: 'Ba' }] },
    { id: 's6', layout: 'table', title: 'Kết quả so với kế hoạch', body: '', notes: '', source: '', table: { columns: ['Chỉ tiêu', 'Kế hoạch'], rows: [['Doanh thu', '1.480'], ['EBITDA', '148']] } },
    { id: 's7', layout: 'action', title: 'Bố cục cũ giữ lại', body: 'x', notes: '', source: '', chart: { label: 'cũ', unit: '%', series: [] }, columns: [{ heading: 'A', text: '' }] },
  ],
}
