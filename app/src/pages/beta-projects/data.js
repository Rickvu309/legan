// Beta projects: personal projects with their context files, the one project list every beta area reads.
// Tasks, documents and decks belong to other beta areas and point at these ids.

const KB = 1024
const MB = 1024 * KB

const file = (id, name, kind, size, addedAt, addedBy = 'me', usedByLegan = true, excerpt) =>
  ({ id, name, kind, size: Math.round(size), addedAt, addedBy, usedByLegan, ...(excerpt ? { excerpt } : {}) })

const PROJECTS = [
  {
    id: 'abc-acquisition', name: 'Thẩm định mua lại Công ty ABC', client: 'Quỹ đầu tư Sao Việt', createdAt: '2027-01-04',
    description: 'Thẩm định tài chính và pháp lý trước khi Quỹ Sao Việt mua 65% cổ phần Công ty ABC. Báo cáo cho Ban đầu tư ngày 22/01.',
    files: [
      file('f-abc-1', 'Báo cáo tài chính kiểm toán 2025 - ABC.pdf', 'pdf', 4.8 * MB, '2027-01-05', 'me', true, [
        'Doanh thu thuần năm 2025 đạt 1.284 tỷ đồng, tăng 12,4% so với năm 2024.',
        'Lợi nhuận sau thuế 96,2 tỷ đồng. Biên lợi nhuận gộp giảm từ 21,8% xuống 19,6% do giá nguyên liệu tăng.',
        'Kiểm toán viên lưu ý khoản phải thu quá hạn trên 180 ngày của hai khách hàng lớn, tổng 41 tỷ đồng.',
      ]),
      file('f-abc-2', 'Thư bày tỏ ý định (LOI) - ABC.docx', 'docx', 186 * KB, '2027-01-06', 'me', true, [
        'Quỹ Sao Việt dự kiến mua 65% vốn điều lệ Công ty ABC với giá tham chiếu 780 tỷ đồng.',
        'Giá cuối cùng phụ thuộc kết quả thẩm định và điều chỉnh vốn lưu động tại ngày chốt.',
        'Thời hạn độc quyền đàm phán là 60 ngày kể từ ngày ký thư này.',
      ]),
      file('f-abc-3', 'Danh mục yêu cầu tài liệu DD.xlsx', 'xlsx', 92 * KB, '2027-01-07', 'legan', true),
      file('f-abc-4', 'Hợp đồng thuê đất KCN Bình Dương.pdf', 'pdf', 2.3 * MB, '2027-01-08', 'me', true, [
        'Thời hạn thuê 50 năm kể từ ngày 15/03/2008, tiền thuê trả một lần cho toàn bộ thời hạn.',
        'Bên thuê không được chuyển nhượng quyền thuê khi chưa có chấp thuận bằng văn bản của Ban quản lý KCN.',
      ]),
      file('f-abc-5', 'Biên bản họp HĐQT tháng 12-2026.pdf', 'pdf', 1.1 * MB, '2027-01-09', 'me', false),
      file('f-abc-6', 'Mô hình định giá DCF - ABC.xlsx', 'xlsx', 640 * KB, '2027-01-11', 'me', true),
      file('f-abc-7', 'Tóm tắt rủi ro pháp lý.md', 'md', 14 * KB, '2027-01-12', 'legan', true, [
        'Rủi ro cao: quyền thuê đất chưa được chấp thuận chuyển nhượng gián tiếp khi thay đổi cổ đông.',
        'Rủi ro trung bình: hai hợp đồng phân phối có điều khoản thay đổi quyền kiểm soát.',
        'Rủi ro thấp: giấy phép môi trường cần gia hạn trước tháng 06/2027.',
      ]),
      file('f-abc-8', 'Sơ đồ tổ chức ABC.png', 'img', 820 * KB, '2027-01-12'),
      file('f-abc-9', 'Trình bày sơ bộ cho Ban đầu tư.pptx', 'pptx', 7.6 * MB, '2027-01-13', 'legan', true),
    ],
  },
  {
    id: 'x-restructuring', name: 'Tư vấn tái cấu trúc Tập đoàn X', client: 'Tập đoàn X', createdAt: '2026-12-14',
    description: 'Đề xuất mô hình công ty mẹ và lộ trình gộp ba công ty con trong năm 2027.',
    files: [
      file('f-x-1', 'Sơ đồ sở hữu hiện tại - Tập đoàn X.pdf', 'pdf', 1.6 * MB, '2026-12-15', 'me', true),
      file('f-x-2', 'Phương án tái cấu trúc v3.docx', 'docx', 412 * KB, '2026-12-28', 'legan', true, [
        'Phương án đề xuất thành lập công ty mẹ nắm giữ 100% ba công ty con trong lĩnh vực bán lẻ.',
        'Lộ trình gồm ba giai đoạn, hoàn tất trước ngày 31/12/2027.',
      ]),
      file('f-x-3', 'Phân tích thuế chuyển nhượng.xlsx', 'xlsx', 236 * KB, '2027-01-04', 'me', true),
      file('f-x-4', 'Ý kiến sơ bộ của luật sư.pdf', 'pdf', 380 * KB, '2027-01-08', 'me', true),
      file('f-x-5', 'Họp với Ban điều hành 08-01.md', 'md', 9 * KB, '2027-01-08', 'legan', false),
    ],
  },
  {
    id: 'family-office-q4', name: 'Family office: báo cáo quý', client: 'Gia đình Trần', createdAt: '2026-12-02',
    description: 'Báo cáo hiệu quả danh mục quý IV/2026 và đề xuất phân bổ cho quý I/2027.',
    files: [
      file('f-fo-1', 'Sao kê danh mục 31-12-2026.pdf', 'pdf', 3.1 * MB, '2027-01-02', 'me', true),
      file('f-fo-2', 'Hiệu quả đầu tư Q4.xlsx', 'xlsx', 158 * KB, '2027-01-05', 'legan', true),
      file('f-fo-3', 'Chính sách đầu tư gia đình.docx', 'docx', 74 * KB, '2026-12-03', 'me', true, [
        'Tỷ trọng cổ phiếu niêm yết không vượt quá 40% tổng tài sản.',
        'Giữ tối thiểu 12 tháng chi tiêu dưới dạng tiền gửi và trái phiếu ngắn hạn.',
      ]),
      file('f-fo-4', 'Báo cáo quý III-2026.pptx', 'pptx', 5.2 * MB, '2026-12-03', 'me', false),
    ],
  },
  {
    id: 'phuc-an-retail', name: 'Phúc An: Mở rộng bán lẻ', client: 'Tập đoàn Phúc An', createdAt: '2026-12-05',
    description: 'Chiến lược vào bán lẻ tiện lợi tại TP.HCM và Hà Nội. Trình HĐQT phê duyệt ngân sách thí điểm 180 tỷ đồng.',
    files: [
      file('f-pa-1', 'Phỏng vấn chuyên gia ngành.docx', 'docx', 248 * KB, '2026-12-06', 'me', true, [
        'Kênh hiện đại tăng 11% mỗi năm, nhanh gấp đôi kênh truyền thống.',
        'Thực phẩm tươi là điểm yếu của hai trong ba chuỗi tiện lợi dẫn đầu.',
      ]),
      file('f-pa-2', 'Mô hình tài chính v3.xlsx', 'xlsx', 520 * KB, '2026-12-12', 'legan', true),
    ],
  },
  {
    id: 'sao-mai-dd', name: 'Sao Mai: Thẩm định mua lại', client: 'Quỹ Đầu tư Hưng Thịnh', createdAt: '2026-12-07',
    description: 'Thẩm định tài chính và thương mại Công ty CP Thực phẩm Sao Mai trước khi Quỹ Hưng Thịnh ký hợp đồng mua cổ phần.',
    files: [
      file('f-sm-1', 'Báo cáo tài chính kiểm toán 2022-2025 - Sao Mai.pdf', 'pdf', 6.2 * MB, '2026-12-08', 'me', true),
      file('f-sm-2', 'Dữ liệu bán hàng theo khách hàng.xlsx', 'xlsx', 310 * KB, '2026-12-09', 'me', true),
    ],
  },
  {
    id: 'pharma-entry', name: 'Thâm nhập thị trường dược phẩm', client: 'Tập đoàn Minh Phát', createdAt: '2026-12-08',
    description: 'So sánh tự xây chuỗi nhà thuốc với mua lại một chuỗi có sẵn ở miền Bắc, trình Hội đồng quản trị trong quý 1/2027.',
    files: [
      file('f-ph-1', 'Báo cáo thị trường dược phẩm 2026.pdf', 'pdf', 3.4 * MB, '2026-12-09', 'me', true, [
        'Quy mô thị trường dược phẩm Việt Nam ước đạt khoảng 8 tỷ USD năm 2026.',
        'Nhà thuốc chuỗi chiếm khoảng 20% doanh thu kênh bán lẻ.',
      ]),
      file('f-ph-2', 'Danh sách chuỗi nhà thuốc miền Bắc.xlsx', 'xlsx', 88 * KB, '2026-12-10', 'legan', true),
    ],
  },
  {
    id: 'lease-renewal', name: 'Gia hạn thuê văn phòng Sông Hồng Tower', client: 'Công ty Cổ phần Đầu tư Hưng Thịnh', createdAt: '2026-12-10',
    description: 'Rà soát rủi ro và gửi thông báo gia hạn hợp đồng thuê văn phòng số 08/2021/HĐTVP trước ngày 31/12/2026.',
    files: [
      file('f-lr-1', 'Hợp đồng thuê văn phòng 08-2021.pdf', 'pdf', 1.9 * MB, '2026-12-10', 'me', true, [
        'Điều 4.2: bên thuê thông báo gia hạn bằng văn bản trước ít nhất 90 ngày.',
        'Điều 5.3: giá thuê khi gia hạn được điều chỉnh theo giá thị trường.',
      ]),
    ],
  },
  {
    id: 'investment-license', name: 'Điều chỉnh giấy chứng nhận đầu tư', client: 'Công ty Cổ phần Đầu tư Hưng Thịnh', createdAt: '2026-12-11',
    description: 'Hồ sơ điều chỉnh Giấy chứng nhận đăng ký đầu tư dự án Tổ hợp văn phòng Hưng Thịnh tại Sở Tài chính Hà Nội.',
    files: [
      file('f-il-1', 'Văn bản 4521-STC-ĐT.pdf', 'pdf', 420 * KB, '2026-12-11', 'me', true),
    ],
  },
  {
    id: 'series-b-prep', name: 'Chuẩn bị hồ sơ gọi vốn Series B', client: 'Công ty Minh Long', createdAt: '2027-01-12',
    description: 'Dựng data room và bản trình bày cho vòng gọi vốn 20 triệu USD.',
    files: [],
  },
]

export function data() {
  return { betaProjects: PROJECTS, betaProjectUploads: [] }
}

export function fresh() {
  return { betaProjects: [], betaProjectUploads: [] }
}
