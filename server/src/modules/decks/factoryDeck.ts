export const FACTORY_NAME = 'Lúa Nắng Foods: preliminary view on the Long An factory'

const PARTS = `
const page = (notes, title, source) => {
  const s = insert({ kind: "slide", notes })
  insert({ parent: s, kind: "text", textStyle: "title", text: title, size: 52, box: { x: 120, y: 64, w: 1680, h: 61 } })
  insert({ parent: s, kind: "text", textStyle: "caption", text: "Source: " + source, size: 18, color: "text2", box: { x: 120, y: 994, w: 930, h: 24 } })
  insert({ parent: s, kind: "text", textStyle: "caption", text: "Kestrel Co · Preliminary, based on unaudited figures from the seller", size: 18, color: "text2", align: "right", box: { x: 1070, y: 994, w: 630, h: 24 } })
  return s
}
const words = (s, text, size, x, y, w, h, more = {}) => insert({ parent: s, kind: "text", textStyle: "body", text, size, box: { x, y, w, h }, ...more })
const bold = { weight: "Bold" }
const green = { weight: "Bold", color: "accent1" }
const white = { weight: "Bold", color: "#ffffff" }
const relabel = (block, look) => get({ target: block }).nodes.filter(n => n.text).forEach(n => {
  const strong = n.text.startsWith("**"), { text, ...rest } = look(n.text.replaceAll("**", ""), n)
  update({ target: n.id, ...rest, ...(text && { text: strong ? "**" + text + "**" : text }) })
})
const table = (s, box, rows, widths, sizes, focus) => {
  const block = insert({ parent: s, kind: "block", block: "table", box, title: "", rows, widths, source: "", ...(focus && { focus }) })
  if (sizes) relabel(block, t => ({ size: rows[0].includes(t) ? sizes[0] : sizes[1] }))
}
const comma = text => text.replace(/^([−\\d]+)[.](\\d)$/, "$1,$2")
const card = (s, x, y, w, h, fill = "background2") => insert({ parent: s, kind: "shape", shape: "rect", radius: 0, fill, stroke: "none", box: { x, y, w, h } })
`

export const FACTORY_SLIDES = [
  `
update({ target: "s:3", fill: "#0e4a2e", notes: "This is our view before the data room opens on 15 January. The draft report follows on 20 February." })
insert({ parent: "s:3", kind: "path", name: "Factory", d: "M0 1L0 0.55L0.16 0.25L0.16 0.55L0.32 0.25L0.32 0.55L0.48 0.25L0.48 0.55L0.64 0.25L0.64 0.55L0.72 0.55L0.735 0L0.785 0L0.8 0.55L1 0.55L1 1Z", fill: "accent1", stroke: "none", box: { x: 900, y: 700, w: 1020, h: 380 } })
update({ target: "s:4", text: "Lúa Nắng Foods should buy the Long An factory for no more than 135,2 tỷ đồng", color: "#ffffff", size: 88, lineHeight: 1.06, box: { x: 120, y: 140, w: 1560, h: 210 } })
update({ target: "s:5", text: "Preliminary due diligence view (Thẩm định sơ bộ) for the Hội đồng quản trị", color: "#ffffff", size: 40, box: { x: 120, y: 400, w: 1560, h: 56 } })
words("s:3", "6,8 times recurring EBITDA of 24,5 tỷ đồng, less 31,4 tỷ đồng of net debt", 32, 120, 476, 1560, 45, { color: "#ffffff" })
words("s:3", "Kestrel Co, 13 January 2027", 28, 120, 940, 700, 40, { color: "#ffffff" })
screenshot({ target: "s:3" })`,
  `
const s = page("Say the price first. Every number here is proved on one of the next slides.", "The factory is worth buying, at 19,0 tỷ đồng below the asking price", "Seller's information memorandum and management accounts 2024–2026, unaudited; Kestrel analysis")
const facts = [["11,5%", "", "revenue growth a year, 2024 to 2026"], ["24,5", "tỷ đồng", "recurring EBITDA in 2026"], ["135,2", "tỷ đồng", "the most to pay for the shares, against 154,2 asked"], ["8,0", "tỷ đồng", "to hold back until three gaps are closed"]]
const widths = [241, 171, 220, 123]
facts.forEach(([figure, unit, text], i) => {
  const x = 120 + i * 426, lit = i === 2
  card(s, x, 200, 402, 340, lit ? "accent1" : "background2")
  insert({ parent: s, kind: "text", textStyle: "bigNumber", text: figure, size: 96, color: lit ? "#ffffff" : "accent1", box: { x: x + 28, y: 252, w: widths[i], h: 96 } })
  if (unit) words(s, unit, 32, x + 40 + widths[i], 292, 104, 45, lit ? white : green)
  words(s, text, 30, x + 28, 376, 346, 84, lit ? { color: "#ffffff" } : {})
})
words(s, "- The business is growing, and the land term runs to 2046.\\n- The seller's profit includes 2,8 tỷ đồng that won't repeat.\\n- Three gaps in tax, fire safety and land rent could cost 8,0 tỷ đồng after closing.", 38, 120, 620, 1680, 290, { spaceAfter: 24 })
screenshot({ target: s })`,
  `
const s = page("We have asked for the audited accounts for 2024 to 2026 (CL-18, due 21 January). If they differ, this slide changes first.", "Revenue has grown 11,5% a year, and the factory still has room for 2.100 tấn", "Seller's management accounts 2024–2026, unaudited; production log 2026")
const chart = insert({ parent: s, kind: "block", block: "column", box: { x: 120, y: 190, w: 980, h: 750 }, title: "", subtitle: "Doanh thu thuần (net revenue), tỷ đồng", rows: [["2024", 142.0], ["2025", 158.5], ["2026", 176.4]], change: "Growth", source: "" })
relabel(chart, t => t.startsWith("Growth") ? { text: "+11,5% a year", size: 32 } : /^20/.test(t) ? { size: 28, color: "text" } : /^\\d/.test(t) ? { text: comma(t), size: 30 } : { size: 28 })
const boxes = ["Capacity is **1.250 tấn** a month, or **15.000\\u00a0tấn** a year.", "The factory made **12.900 tấn** in 2026, which is **86%** of capacity.", "The other **2.100 tấn** could take Lúa Nắng Foods' own orders without a new line."]
boxes.forEach((text, i) => {
  card(s, 1180, 210 + i * 240, 620, 220, i === 2 ? "accent1" : "background2")
  words(s, text, 34, 1200, 220 + i * 240, 584, 200, { alignV: "center", ...(i === 2 && { color: "#ffffff" }) })
})
screenshot({ target: s })`,
  `
const s = page("The insurance payment came once, in 2026. The owner runs the factory and takes no salary, so a new owner has to hire a director.", "Recurring EBITDA is 24,5 tỷ đồng, not the 27,3 the seller reports", "Seller's management accounts 2026, unaudited; Kestrel analysis")
const chart = insert({ parent: s, kind: "block", block: "waterfall", box: { x: 120, y: 180, w: 1680, h: 650 }, title: "", subtitle: "EBITDA 2026, tỷ đồng", start: ["EBITDA the seller reports", 27.3], steps: [["One-off insurance payment (bồi thường bảo hiểm)", -1.9], ["Market pay for the owner's role (lương giám đốc)", -0.9]], end: "Recurring EBITDA", source: "" })
relabel(chart, t => /^[−\\d]/.test(t) ? { text: comma(t), size: 34 } : t.startsWith("EBITDA 2026") ? { size: 28 } : { size: 26, color: "text", text: t.replace(" (", "\\n(") })
words(s, "The margin falls from 15,5% to 13,9% of revenue.", 36, 120, 876, 1680, 51, green)
screenshot({ target: s })`,
  `
const s = page("This is work item CL-19. Environmental testing and IT systems are outside our scope. Lúa Nắng Foods has hired specialists for both.", "The land is good to 2046, but two documents are still missing", "Land use certificate and lease, copies from the seller; land rights memo, Kestrel Co")
const side = (x, fill, color, heading, points) => {
  card(s, x, 190, 828, 570, fill)
  insert({ parent: s, kind: "text", textStyle: "heading", text: heading, size: 40, color, box: { x: x + 44, y: 226, w: 740, h: 48 } })
  words(s, points.map(p => "- " + p).join("\\n"), 34, x + 44, 310, 740, 400, { spaceAfter: 28 })
}
side(120, "background2", "accent1", "What we have seen (Đã xem)", ["The land use certificate (giấy chứng nhận quyền sử dụng đất) runs to 2046.", "The lease allows the land to pass to a new owner with the shares.", "The current land rent is 248 triệu đồng, due 15\\u00a0January 2027."])
side(972, "#f2e8e7", "#914237", "What is missing (Còn thiếu)", ["The 2024 land rent receipt (biên lai tiền thuê đất).", "The fire safety approval (nghiệm thu phòng cháy chữa cháy)."])
card(s, 120, 800, 1680, 120, "accent1")
words(s, "Lan Nguyễn is asking the seller for both, by 24 January.", 36, 164, 810, 1592, 100, { ...white, alignV: "center" })
screenshot({ target: s })`,
  `
const s = page("In a share purchase, the company keeps its old debts and taxes, so Lúa Nắng Foods would take them on. The land rent figure assumes that 2024 cost the same as the current 248 triệu đồng.", "Three gaps could cost 8,0 tỷ đồng, and one large customer could leave", "Seller's documents to 13 January 2027; Kestrel estimates, to be confirmed in the data room")
words(s, "the most each gap could cost, triệu đồng", 28, 120, 170, 1680, 40, { color: "text2" })
table(s, { x: 120, y: 232, w: 1680, h: 425 }, [["Gap", "Why it matters", "Most it could cost", "Who is checking"], ["Corporate income tax, 2024–2026", "Expenses without valid invoices could be refused", "4.500", "Hải Phạm"], ["Fire safety approval", "Without it, the factory may need new equipment", "3.250", "Lan Nguyễn"], ["Land rent for 2024", "No receipt, so it may still be owed", "248", "Lan Nguyễn"], ["Total", "", "7.998", ""]], [5, 7, 3, 3], [26, 31])
card(s, 120, 770, 1680, 150, "accent1")
words(s, "One customer brings in 31% of revenue, 54,7 tỷ đồng, and can end its contract if the factory changes owner.", 35, 164, 780, 1592, 130, { ...white, alignV: "center" })
screenshot({ target: s })`,
  `
const s = page("At the seller's price, Lúa Nắng Foods would pay 7,6 times recurring EBITDA. The 8,0 tỷ đồng on the previous slide is not taken off here. We advise holding it back instead.", "Our price keeps the seller's 6,8 times EBITDA and removes what won't repeat", "Seller's information memorandum; management accounts 2026, unaudited; Kestrel analysis")
words(s, "tỷ đồng", 28, 120, 170, 600, 40, { color: "text2" })
table(s, { x: 120, y: 226, w: 1680, h: 560 }, [["", "Seller asks", "We advise"], ["EBITDA 2026", "27,3", "24,5"], ["Multiple (hệ số)", "6,8 lần", "6,8 lần"], ["Value of the business", "185,6", "166,6"], ["Less net debt (nợ ròng)", "−31,4", "−31,4"], ["Price for the shares", "154,2", "135,2"]], [3, 2, 2], null, "Price for the shares")
words(s, "The whole difference, 19,0 tỷ đồng, comes from EBITDA. We don't dispute the multiple or the debt.", 36, 120, 860, 1680, 51)
screenshot({ target: s })`,
  `
const s = page("Ask for a clear yes or no on the ceiling. The escrow is 5,9% of the price, and it comes out of the 135,2 tỷ đồng, not on top of it.", "We ask the board to set a ceiling of 135,2 tỷ đồng and three conditions", "Slides 4, 6 and 7")
card(s, 120, 180, 1680, 210, "accent1")
words(s, "Decision (Quyết định)", 30, 164, 208, 1592, 42, { color: "#ffffff" })
words(s, "Continue to the full due diligence, and offer no more than 135,2 tỷ đồng for the shares.", 43, 164, 272, 1592, 80, white)
words(s, "Conditions before signing (Điều kiện trước khi ký)", 34, 120, 436, 1680, 48, green)
const terms = ["The seller agrees that 8,0 tỷ đồng of the price stays in escrow (tài khoản phong tỏa) until the three gaps are closed.", "The customer with 31% of revenue confirms in writing that it will stay.", "The audited accounts for 2024 to 2026 support the 24,5 tỷ đồng of recurring EBITDA."]
terms.forEach((text, i) => {
  const x = 120 + i * 568
  card(s, x, 508, 544, 330)
  insert({ parent: s, kind: "text", textStyle: "bigNumber", text: String(i + 1), size: 56, color: "accent1", box: { x: x + 32, y: 536, w: 80, h: 56 } })
  words(s, text, 32, x + 32, 612, 480, 180)
})
words(s, "If a condition fails, we come back to the board before anyone signs.", 34, 120, 882, 1680, 48)
screenshot({ target: s })`,
  `
const s = page("The dates are the due dates in the project. Close by asking who at Lúa Nắng Foods will answer data room questions.", "Six dated steps lead to the final report on 28 February", "Due diligence scope memo, 9 January 2027; Kestrel Co project plan")
table(s, { x: 120, y: 190, w: 1680, h: 606 }, [["Date", "Step", "Owner", "Work item"], ["20 January", "Review the share purchase agreement (hợp đồng mua bán cổ phần)", "Tuấn Đỗ", "CL-17"], ["21 January", "Request the audited accounts for 2024 to 2026", "Thảo Nguyễn", "CL-18"], ["24 January", "Check the land use rights and get the two missing documents", "Lan Nguyễn", "CL-19"], ["6 February", "Draft the outline of the due diligence report", "Lan Nguyễn", "CL-20"], ["20 February", "Send the draft report to Lúa Nắng Foods", "Thảo Nguyễn", "Milestone"], ["28 February", "Deliver the final report", "Thảo Nguyễn", "Milestone"]], [5, 18, 5, 4], [26, 30], "28 February")
words(s, "The data room opens on 15 January. No one signs before the final report.", 36, 120, 860, 1680, 51, green)
screenshot({ target: s })`,
].map((script, i) => (i ? PARTS : PARTS.slice(PARTS.indexOf('const words'))) + script)
