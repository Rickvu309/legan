import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { docxFrom } from '../acceptance/samples.mjs'

const SOURCES = join(import.meta.dirname, 'sources')

const paragraphsOf = text => text.trimEnd().split('\n')

async function pdfFrom(paragraphs) {
  const soffice = process.env.SOFFICE || join(homedir(), '.cache/pptx-tools/bin/soffice')
  if (!existsSync(soffice)) throw new Error(`LibreOffice is needed to build the PDF sources and was not found at ${soffice}. Set SOFFICE to the soffice binary.`)
  const dir = mkdtempSync(join(tmpdir(), 'outcome-pdf-'))
  try {
    writeFileSync(join(dir, 'source.docx'), await docxFrom(paragraphs))
    execFileSync(soffice, ['--headless', `-env:UserInstallation=file://${dir}/lo`, '--convert-to', 'pdf', '--outdir', dir, join(dir, 'source.docx')], { stdio: 'pipe', timeout: 120_000 })
    return new Uint8Array(readFileSync(join(dir, 'source.pdf')))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const encode = text => new TextEncoder().encode(text)
const BUILDERS = {
  '.csv': { type: 'text/csv', bytes: encode },
  '.md': { type: 'text/markdown', bytes: encode },
  '.docx.txt': { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: text => docxFrom(paragraphsOf(text)) },
  '.pdf.txt': { type: 'application/pdf', bytes: text => pdfFrom(paragraphsOf(text)) },
}

const sourceFiles = id => async () => {
  const dir = join(SOURCES, id)
  return Promise.all(readdirSync(dir).sort().map(async file => {
    const suffix = Object.keys(BUILDERS).find(s => file.endsWith(s))
    if (!suffix) throw new Error(`${dir}/${file}: name a source .csv, .md, .docx.txt or .pdf.txt`)
    const { type, bytes } = BUILDERS[suffix]
    return { name: file.replace(/\.txt$/, ''), type, bytes: await bytes(readFileSync(join(dir, file), 'utf8')) }
  }))
}

const TY = String.raw`t[ỷỉ]`
const TRIEU = String.raw`tri[ệe]u`
const USD_M = String.raw`(?:m\b|mn\b|million)`

export const TASKS = [
  {
    id: 'ban-le-chan-doan-van-hanh',
    lang: 'vi',
    project: {
      name: 'Chẩn đoán vận hành Mầm Xanh Mart',
      client: 'Công ty CP Bán lẻ Mầm Xanh',
      description: 'Rà soát vận hành chuỗi 36 cửa hàng tiện lợi ở TP.HCM và Bình Dương, tìm nguyên nhân biên lợi nhuận giảm và hao hụt tăng.',
    },
    steps: [
      {
        kind: 'report',
        title: 'Báo cáo chẩn đoán vận hành Mầm Xanh Mart',
        message: 'Mình đang làm chẩn đoán vận hành cho chuỗi Mầm Xanh Mart. Đã tải lên số liệu 9 tháng theo khu vực, ghi chép phỏng vấn quản lý cửa hàng và biên bản họp ban điều hành. Viết giúp mình báo cáo gửi chị Hạnh (Tổng giám đốc): vì sao biên lợi nhuận giảm và hao hụt cao, khu vực nào đáng lo nhất, nguyên nhân gốc là gì, và 4 đến 5 việc nên ưu tiên trong ngân sách đã duyệt, kèm lộ trình 6 tháng. Khoảng 4 đến 6 trang, mở đầu bằng một trang tóm tắt cho lãnh đạo.',
      },
    ],
    facts: [
      { label: 'doanh thu 9 tháng toàn chuỗi 186,9 tỷ đồng', pattern: String.raw`186[.,]9\s*${TY}|186[.,]?900\s*${TRIEU}|186[.,]?900[.,]?000[.,]?000` },
      { label: 'doanh thu khu vực Thủ Đức 41,3 tỷ đồng', pattern: String.raw`41[.,]3\s*${TY}|41[.,]?300` },
      { label: 'mục tiêu hao hụt 1,8% trước hết quý 2/2027', pattern: String.raw`1[.,]8\s*%` },
      { label: 'ngân sách cải tiến 2,5 tỷ đồng', pattern: String.raw`2[.,]5\s*${TY}|2[.,]?500\s*${TRIEU}` },
      { label: 'kho Tân Uyên giao 2 lần/tuần cho khu vực ngoài trung tâm', pattern: String.raw`T[âa]n Uy[êe]n|(?:2|hai) l[ầa]n\s*(?:\/|m[ỗo]i|một)\s*tu[ầa]n` },
    ],
    brief: 'A consulting-grade diagnostic opens with a one-page executive summary that states the answer: margin fell and shrinkage nearly doubled mainly in Thủ Đức and Bình Dương, where manual Zalo ordering, twice-weekly deliveries from the Tân Uyên warehouse and high staff turnover compound. It quantifies the gap per region from the CSV (revenue, gross margin, shrinkage, inventory days, turnover) rather than restating the table. It separates root causes from symptoms and ties each to evidence from the interviews. It recommends 4 to 5 prioritised initiatives that fit the 2,5 tỷ budget, with owners, a 6-month roadmap toward the 1,8% shrinkage and 26% margin targets, and expected impact. Numbers use Vietnamese formatting (tỷ, triệu, comma decimals) consistently.',
  },
  {
    id: 'series-a-logistics-memo',
    lang: 'en',
    project: {
      name: 'Kho Nhanh Series A',
      client: 'Banyan Crest Partners',
      description: 'Investment committee memo on a $3.5M allocation in the Series A of Kho Nhanh, a same-day fulfilment startup in Vietnam.',
    },
    steps: [
      {
        kind: 'report',
        title: 'Kho Nhanh Series A investment memo',
        message: "Draft the investment memo for our IC on the Kho Nhanh Series A. We've been offered $3.5M of the $8M round. Use the financials, the term sheet summary and my diligence call notes. I need a clear recommendation (invest, pass, or invest with conditions), the thesis, the main risks and what would mitigate them, the valuation in context, and the questions we still need answered before close. 3 to 5 pages. Most of the IC only reads the first page.",
      },
    ],
    facts: [
      { label: '2025 revenue of $5.87M', pattern: String.raw`5[.,]87|5[.,]9\s*${USD_M}` },
      { label: '2025 gross margin of 19.5%', pattern: String.raw`19[.,]5` },
      { label: '$32.0M pre-money valuation', pattern: String.raw`32(?:[.,]0)?\s*${USD_M}` },
      { label: 'contribution margin of $0.09 per order in 2025', pattern: String.raw`0[.,]09\b` },
      { label: 'about 7 months of runway', pattern: String.raw`(?:7|seven)\s*months` },
      { label: 'largest customer at 38% of 2025 revenue', pattern: String.raw`38\s*%` },
    ],
    brief: 'A strong IC memo puts the recommendation and the 3 to 4 reasons for it on page one. It reads the growth story from the CSV (orders, GMV, revenue, gross margin rising from 14% to 19.5%, path to EBITDA breakeven in 2027) and judges whether the plan is credible. It prices the round: $32M pre-money on $5.87M 2025 revenue, the post-money and the stake the $3.5M buys, and the protections in the terms. It names the real risks with evidence, chiefly 38% customer concentration with a 90-day exit clause, 7 months of runway, gig-driver churn and the unreconciled GMV, and proposes conditions or mitigants. It closes with the open diligence questions to resolve before the 31 January close.',
  },
  {
    id: 'ra-soat-hop-dong-thue',
    lang: 'vi',
    project: {
      name: 'Hợp đồng thuê mặt bằng Phú Nhuận',
      client: 'Công ty CP Chuỗi Nhà sách Lá Thông',
      description: 'Rà soát dự thảo hợp đồng thuê 420 m² ở Phú Nhuận do bên cho thuê gửi, trước hạn ký 20/12/2026.',
    },
    steps: [
      {
        kind: 'report',
        title: 'Ghi nhớ rà soát hợp đồng thuê mặt bằng Phú Nhuận',
        message: 'Nhà sách Lá Thông vừa gửi dự thảo hợp đồng thuê mặt bằng ở Phú Nhuận, kèm checklist nội bộ của họ và email của anh Phúc (Giám đốc tài chính). Soạn giúp mình bản ghi nhớ gửi anh Phúc: rà từng điều khoản theo checklist, điều nào chưa đạt và rủi ro cụ thể, đề xuất câu chữ sửa để mang đi đàm phán, và xếp thứ tự ưu tiên trước hạn ký 20/12. Viết ngắn gọn cho người không làm luật đọc, khoảng 3 đến 4 trang.',
      },
    ],
    facts: [
      { label: 'giá thuê 185 triệu đồng/tháng, vượt ngân sách', pattern: String.raw`185\s*${TRIEU}|185[.,]000[.,]000` },
      { label: 'giá thuê tăng 10% mỗi năm, checklist cho tối đa 5%', pattern: String.raw`10\s*%\s*(?:\/|m[ỗo]i|một|hằng|hàng)?\s*n[ăa]m` },
      { label: 'tiền cọc 1,11 tỷ đồng, bằng 6 tháng tiền thuê', pattern: String.raw`1[.,]11\s*${TY}|1[.,]?110(?:[.,]?000){0,2}\s*(?:${TRIEU}|đ)|(?:6|sáu)\s*tháng\s*tiền\s*thuê` },
      { label: 'bên cho thuê được chấm dứt chỉ với báo trước 30 ngày', pattern: String.raw`(?:b[áa]o tr[ưu][ớo]c|th[ôo]ng b[áa]o)[^.\n]{0,40}30\s*ng[àa]y|30\s*ng[àa]y[^.\n]{0,40}(?:b[áa]o tr[ưu][ớo]c|th[ôo]ng b[áa]o)` },
      { label: 'ngân sách tối đa 170 triệu đồng/tháng', pattern: String.raw`170\s*${TRIEU}` },
      { label: 'tranh chấp nên đưa ra trọng tài VIAC', pattern: String.raw`VIAC` },
    ],
    brief: 'A consulting-grade legal memo opens with the bottom line: the draft is not signable as is, with the handful of must-fix points ranked. It goes clause by clause against the tenant checklist (rent escalation 10% vs 5% cap, deposit of six months vs three, no renewal right, tenant bearing structural repairs, landlord termination on 30 days notice vs 180, force majeure without epidemics or rent relief, court vs VIAC arbitration, no rent-free fit-out period) and says why each matters in money, including the 3,2 tỷ fit-out at risk and rent above the 170 triệu budget. For each gap it proposes concrete replacement wording to negotiate and marks what is acceptable as is (the 8% penalty is within the legal cap). It stays readable for a CFO, with a short negotiation plan before the 20/12 signing date.',
  },
  {
    id: 'q3-board-update',
    lang: 'en',
    project: {
      name: 'Hải Đăng Q3 2026 board pack',
      client: 'Hải Đăng Seafood JSC',
      description: 'Quarterly board update for a family-owned shrimp processor and exporter in Cà Mau.',
    },
    steps: [
      {
        kind: 'deck',
        title: 'Hải Đăng Q3 2026 board deck',
        message: "Put together the Q3 2026 board deck for Hải Đăng Seafood from the KPI file and Lâm's notes. The board meets on 14 January. 8 to 10 slides: headline numbers against budget, what drove the miss, margin and cash, the Japan contract, the Cà Mau line delay, and the three decisions we need from the board. One message per slide, keep it clean.",
      },
    ],
    facts: [
      { label: 'Q3 2026 revenue of $13.4M against a $14.0M budget', pattern: String.raw`13[.,]4\b` },
      { label: 'Q3 2026 EBITDA of $1.83M', pattern: String.raw`1[.,]83|1[.,]8\s*${USD_M}` },
      { label: 'Japanese contract worth about $4.6M a year', pattern: String.raw`4[.,]6\s*${USD_M}` },
      { label: 'net debt at 2.4x LTM EBITDA against a 3.0x covenant', pattern: String.raw`2[.,]4\s*(?:x|times|×)` },
      { label: '$1.2M rooftop solar for approval', pattern: String.raw`1[.,]2\s*${USD_M}` },
      { label: 'full-year 2026 outlook of $49.5M', pattern: String.raw`49[.,]5` },
    ],
    brief: 'A board-ready deck leads with a one-slide summary: revenue up about 20% year on year but a third straight miss against budget, with margin at a two-year high. It shows the quarterly trend from the CSV as a chart rather than a table dump, and explains the miss with the shrimp price drop. It covers cash and leverage (cash conversion days down to 71, net debt $14.2M at 2.4x against a 3.0x covenant). It gives the Japan contract and the Cà Mau line delay with capex spent against approved. It ends with the three board decisions, each with the amount, payback or rationale, framed as asks. Each slide carries one clear headline message.',
  },
  {
    id: 'gia-nhap-thi-truong-thu-cung',
    lang: 'vi',
    project: {
      name: 'Gia nhập thị trường dịch vụ thú cưng',
      client: 'Công ty CP Đầu tư Thảo Nguyên Xanh',
      description: 'Xem xét phương án mở chuỗi spa và phòng khám thú cưng tại Việt Nam, tự làm hay nhượng quyền, để trình Hội đồng quản trị.',
    },
    steps: [
      {
        kind: 'deck',
        title: 'Slide gia nhập thị trường dịch vụ thú cưng',
        message: 'Làm giúp mình bộ slide khuyến nghị cho Hội đồng quản trị Thảo Nguyên Xanh về việc mở chuỗi spa và phòng khám thú cưng. Dùng báo cáo thị trường (file PDF), số liệu khảo sát chủ nuôi và ghi chú buổi làm việc với anh Bảo. Cần trả lời rõ: thị trường có đủ lớn không, nên tự làm hay nhượng quyền Meadowtail, mở đầu ở TP.HCM hay Hà Nội, và ngân sách hiện có có đủ cho kế hoạch không. Khoảng 8 đến 10 slide.',
      },
    ],
    facts: [
      { label: 'quy mô thị trường 2026 khoảng 21.800 tỷ đồng', pattern: String.raw`21[.,]?800\s*${TY}|21[.,]8\s*(?:nghìn|ngàn)\s*${TY}` },
      { label: 'tăng trưởng trung bình 12,4%/năm', pattern: String.raw`12[.,]4\s*%` },
      { label: 'dịch vụ chiếm 31% thị trường', pattern: String.raw`31\s*%` },
      { label: 'chi tiêu trung bình ở TP.HCM 1,25 triệu đồng/tháng', pattern: String.raw`1[.,]25\s*${TRIEU}|1[.,]?250(?:[.,]000)?\s*(?:nghìn|ngàn|k\b|đ)|\b1250\b` },
      { label: 'ngân sách 45 tỷ đồng cho 3 năm đầu', pattern: String.raw`45\s*${TY}` },
      { label: 'mỗi trung tâm hòa vốn trong 30 tháng', pattern: String.raw`30\s*th[áa]ng` },
    ],
    brief: 'A strong market-entry deck states the recommendation on the first content slide: enter, which model, which city first, and whether the 45 tỷ budget covers 5 centres. It sizes the opportunity from the PDF (21.800 tỷ market, 12,4% growth, services 31% and growing fastest, HCMC and Hanoi 64% of spend) and uses the survey CSV to pick the launch city on spend, spa usage and willingness to pay a premium. It weighs own brand against the Meadowtail franchise, including the 6% royalty, on speed, margin and control. It checks the unit economics against the 30-month payback rule with the 600 triệu monthly revenue target, and names the main risks (rent inflation, licensed vets, fragmented competition) with mitigations. Numbers use Vietnamese formatting and each slide has one clear message.',
  },
  {
    id: 'family-office-follow-up',
    lang: 'en',
    project: {
      name: 'Trần family office advisory',
      client: 'Trần family office',
      description: 'Ongoing portfolio advice for a Vietnamese family office, quarterly reviews and investment policy.',
    },
    steps: [
      {
        kind: 'report',
        title: 'Follow-up memo: Trần family quarterly review',
        message: 'Write up the follow-up from the quarterly review with the Trần family. Short memo, one to two pages, to Ms. Ngọc and the family board: what we agreed, what is still open, who does what by when, and the next meeting date. Plain language, no jargon. Ngọc reads these on her phone.',
      },
    ],
    facts: [
      { label: 'portfolio of $58.2M', pattern: String.raw`58[.,]2` },
      { label: 'real estate down from 48% to 35% over 24 months', pattern: String.raw`35\s*%` },
      { label: '$6.5M committed to private credit in 2027', pattern: String.raw`6[.,]5\s*${USD_M}` },
      { label: 'liquidity reserve of about $2.1M', pattern: String.raw`2[.,]1\s*${USD_M}` },
      { label: 'manager shortlist due 15 January 2027', pattern: String.raw`15\s*jan|jan(?:uary)?\.?\s*15|15\/0?1\/2027|2027-01-15` },
      { label: 'next meeting on 20 February 2027', pattern: String.raw`20\s*feb|feb(?:ruary)?\.?\s*20|20\/0?2\/2027|2027-02-20` },
    ],
    brief: 'A good follow-up memo is short and scannable on a phone. It lists the four decisions exactly as agreed (real estate to 35% over 24 months starting with District 7, $6.5M to private credit across at least two managers, an 18-month liquidity reserve of about $2.1M, no new direct property in 2027), with the portfolio context from the snapshot. It records the open disagreement over the Thảo Điền plot neutrally. It gives an action table with owner and due date for each item, and the next meeting date. It adds nothing that was not discussed.',
  },
  {
    id: 'tham-dinh-thuong-vu-bao-bi',
    lang: 'vi',
    project: {
      name: 'Thương vụ In Bao bì Thiên Phúc',
      client: 'Công ty CP Đầu tư Gia đình Hồ Phong',
      description: 'Thẩm định sơ bộ đề nghị mua 100% vốn một công ty in bao bì giấy ở Bình Dương.',
    },
    steps: [
      {
        kind: 'report',
        title: 'Báo cáo thẩm định sơ bộ Thiên Phúc',
        message: 'Hồ Phong đang xem thương vụ mua 100% In Bao bì Thiên Phúc. Mình đã tải lên số liệu tài chính 3 năm, thư chào bán và ghi chú đi thăm nhà máy. Viết báo cáo thẩm định sơ bộ cho ban đầu tư: chất lượng tăng trưởng và biên lợi nhuận, giá chào bán có hợp lý không, các rủi ro chính, và có nên đi tiếp sang thẩm định đầy đủ không, kèm điều kiện. Khoảng 5 đến 7 trang.',
      },
      {
        kind: 'deck',
        title: 'Slide thẩm định sơ bộ Thiên Phúc',
        message: 'Từ báo cáo vừa rồi, làm bộ 7 đến 9 slide để mình trình bày với ban đầu tư Hồ Phong tuần sau. Mỗi slide một thông điệp, khuyến nghị đặt ngay đầu.',
        fromReport: true,
      },
    ],
    facts: [
      { label: 'EBITDA 2025 khoảng 39,35 tỷ đồng', pattern: String.raw`39[.,]35?\b|39[.,]?350|39[.,]4\b` },
      { label: 'doanh thu 2025 262,3 tỷ đồng', pattern: String.raw`262[.,]3\b|262[.,]?300` },
      { label: 'giá chào bán 315 tỷ đồng', pattern: String.raw`315\s*${TY}` },
      { label: 'định giá khoảng 8 lần EBITDA (9,3 lần nếu tính nợ vay)', pattern: String.raw`8[.,]0\s*(?:l[ầa]n|x)|\b8\s*(?:l[ầa]n|x)\b|9[.,]3\s*(?:l[ầa]n|x)` },
      { label: 'khách hàng lớn nhất chiếm 41% doanh thu', pattern: String.raw`41\s*%` },
      { label: 'giấy phép xả thải hết hạn tháng 6/2027', pattern: String.raw`x[ảa] th[ảa]i|0?6\/2027` },
    ],
    brief: 'A consulting-grade screening report opens with a clear go or no-go to full diligence and the conditions attached. It analyses 2023 to 2025 from the CSV: revenue growth near 10% a year, gross margin around 22%, EBITDA margin rising to 15%, debt falling to 51 tỷ. It tests the 315 tỷ price, which is about 8,0 lần EBITDA 2025 on equity but about 9,3 lần on enterprise value once the 51 tỷ debt the buyer assumes is added, against the 18% return target. It weighs the key risks with evidence: 41% single-customer concentration without volume commitments, 72% utilisation, 28 tỷ capex need, the wastewater permit expiring 06/2027 and founder succession. It proposes deal protections such as a larger deferred payment, permit renewal as a condition and retaining the production director. The deck carries the same recommendation and numbers in 7 to 9 slides, one message each.',
  },
].map(task => ({ ...task, files: sourceFiles(task.id) }))
