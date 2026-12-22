import test from 'node:test'
import assert from 'node:assert/strict'
import { chartLabels, deterministicScore, formatChartValue, rulesIn, runChecks } from './checks.mjs'
import { parseVerdict, CRITERIA } from './rubric.mjs'

const shape = (paragraphs, box = null, placeholder = null) => ({ name: 'Box', placeholder, box, paragraphs })
const slide = (n, title, ...shapes) => ({ n, title, shapes: [shape([title]), ...shapes], visuals: false })
const deck = (slides = [], extra = {}) => ({ kind: 'deck', lang: 'en', title: 'Deck', slideSize: { w: 1000, h: 500 }, slides, headings: [], blocks: slides.flatMap(s => s.shapes.flatMap(x => x.paragraphs).map(text => ({ where: `slide ${s.n}`, text }))), runs: [], fonts: [{ family: 'Inter', vietnamese: true }], pages: [], ...extra })
const report = (texts, extra = {}) => ({ kind: 'report', lang: 'en', title: 'Q1 review', slideSize: null, slides: [], headings: [], blocks: texts.map((text, i) => ({ where: `page ${i + 1}`, text })), runs: [], fonts: [], pages: [], ...extra })
const result = (model, id) => runChecks(model).find(c => c.id === id)
const fails = (model, id, detail) => {
  const r = result(model, id)
  assert.equal(r.pass, false, `${id} should fail`)
  assert.match(r.detail, detail)
}
const passes = (model, id) => assert.equal(result(model, id).pass, true, result(model, id).detail)

test('a labelled rail with no body fails, one with a body passes', () => {
  fails(deck([slide(4, 'Revenue rose', shape(['KEY TAKEAWAY', ' ']))]), 'empty-rail', /slide 4.*KEY TAKEAWAY/)
  passes(deck([slide(4, 'Revenue rose', shape(['KEY TAKEAWAY', 'March carried the quarter']))]), 'empty-rail')
})

test('empty placeholders and leftover template text fail', () => {
  fails(deck([slide(2, 'Plan', shape([''], null, 'body'))]), 'empty-placeholder', /slide 2/)
  fails(report(['Prepared for [insert client]']), 'empty-placeholder', /insert client/)
  passes(report(['Prepared for Harbor Tea']), 'empty-placeholder')
})

test('two slides with the same points fail, two different slides pass', () => {
  const points = 'Decide second cold brew batch and record daily sales from April'
  fails(deck([slide(6, 'Recommended next steps', shape([points])), slide(7, 'Next steps', shape([`${points} onward`]))]), 'duplicate-slides', /slides 6 and 7/)
  passes(deck([slide(6, 'Next steps', shape([points])), slide(7, 'Risks', shape(['Pastry queue blocks the till during busy weekend mornings'])) ]), 'duplicate-slides')
})

test('a first heading that repeats the title fails', () => {
  fails(report(['x'], { headings: [{ level: 1, text: 'Q1 Review', where: 'page 1' }] }), 'duplicate-headings', /repeats the title/)
  passes(report(['x'], { headings: [{ level: 1, text: 'March led', where: 'page 1' }] }), 'duplicate-headings')
})

test('units, separators and raw long numbers', () => {
  fails(report(['Revenue 131million VND']), 'unit-spacing', /131million/)
  fails(report(['Doanh thu 5tỷ']), 'unit-spacing', /5tỷ/)
  passes(report(['Revenue 131 million VND, up 12%']), 'unit-spacing')
  fails(report(['Margin 12.5%', 'Tăng 3,75 tỷ']), 'separators', /12\.5.*3,75/)
  passes(report(['Margin 12.5% on 1,234.50']), 'separators')
  passes(report(['Theo Nghị quyết 66.19 và Điều 4.1', 'Tăng 3,75 tỷ'], { lang: 'vi' }), 'separators')
  fails(report(['Chi phí 3.1 tỷ', 'Tăng 3,75 tỷ'], { lang: 'vi' }), 'separators', /3\.1/)
  fails(report(['131,200,000 then 128,050,000 then 171,850,000']), 'long-numbers', /131,200,000/)
  passes(report(['Penalty of 170,000,000 VND']), 'long-numbers')
  passes(report(['Total 131.2 million, 3,050 cups']), 'long-numbers')
})

test('fonts: too many families, and no Vietnamese glyphs under Vietnamese text', () => {
  fails(report(['x'], { fonts: ['A', 'B', 'C'].map(family => ({ family, vietnamese: true })) }), 'font-families', /3 families/)
  fails(report(['Tăng trưởng'], { fonts: [{ family: 'Futura', vietnamese: false }] }), 'font-vietnamese', /Futura/)
  passes(report(['Growth'], { fonts: [{ family: 'Futura', vietnamese: false }] }), 'font-vietnamese')
})

test('text past the page, text over text, and small text', () => {
  const line = (text, xMin, yMin, xMax, yMax) => ({ text, xMin, yMin, xMax, yMax })
  const page = lines => ({ pages: [{ n: 1, width: 100, height: 100, lines }] })
  fails(report(['x'], page([line('long line', 10, 10, 140, 20)])), 'overflow', /page 1.*long line/)
  fails(report(['x'], page([line('one', 10, 10, 50, 20), line('two', 12, 12, 52, 22)])), 'text-overlap', /one.*two/)
  passes(report(['x'], page([line('one', 10, 10, 50, 20), line('two', 10, 22, 50, 32)])), 'text-overlap')
  fails(report(['x'], { runs: [{ where: 'page 1', size: 8, text: 'tiny' }] }), 'small-text', /8 pt/)
})

test('broken encoding and Vietnamese without diacritics fail', () => {
  fails(report(['TÄƒng trÆ°á»Ÿng']), 'encoding', /mojibake/)
  fails(report(['Tăng'.normalize('NFD')]), 'encoding', /NFC/)
  fails(report(['Doanh thu cua cac khach hang tang trong nam nay'], { lang: 'vi' }), 'vi-diacritics', /no diacritics/)
  passes(report(['11% doanh thu, 17% doanh thu, 25% doanh thu, 33% doanh thu, 50% doanh thu'], { lang: 'vi' }), 'vi-diacritics')
  passes(report(['Doanh thu của các khách hàng tăng trong năm nay'], { lang: 'vi' }), 'vi-diacritics')
})

test('an English label in a Vietnamese deck fails, in an English deck it passes', () => {
  const slides = [slide(3, 'Thị trường tăng', shape(['KEY TAKEAWAY', 'Cầu tăng 12%']))]
  fails(deck(slides, { lang: 'vi' }), 'foreign-label', /slide 3.*KEY TAKEAWAY/)
  assert.equal(result(deck(slides), 'foreign-label'), undefined)
})

test('work that drops most source facts fails, and the check is absent without facts', () => {
  const facts = [{ label: 'target', pattern: '420' }, { label: 'total', pattern: '431' }]
  fails(report(['Total 431'], { facts }), 'facts', /missing target/)
  passes(report(['431 against 420'], { facts }), 'facts')
  assert.equal(result(report(['431']), 'facts'), undefined)
})

test('text that runs over a table line fails; text beside it, under it or on a chart axis passes', () => {
  const on = (yMin, xMin = 700) => deck([{ ...slide(10, 'Decisions'), rules: [{ x: 60, y: 260.8, w: 600 }] }], { pages: [{ n: 10, width: 960, height: 540, lines: [{ text: 'date', xMin, xMax: xMin + 40, yMin, yMax: yMin + 17 }] }] })
  fails(on(258.2, 400), 'text-on-line', /slide 10.*date/)
  passes(on(258.2), 'text-on-line')
  passes(on(270.2, 400), 'text-on-line')
  passes(on(245, 400), 'text-on-line')
})

test('a line inside a scaled group is found where the page shows it', () => {
  const box = (x, y, cx, cy) => `<a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/>`
  const line = (inner = '') => `<p:sp><p:spPr><a:xfrm>${box(0, 127000, 2540000, 6350)}</a:xfrm><a:solidFill/>${inner}</p:spPr></p:sp>`.replace('<a:solidFill/>', '<a:solidFill><a:srgbClr val="000000"/></a:solidFill>')
  const [found, ...more] = rulesIn(`<p:grpSp><p:grpSpPr><a:xfrm>${box(1270000, 2540000, 5080000, 2540000)}<a:chOff x="0" y="0"/><a:chExt cx="2540000" cy="1270000"/></a:xfrm></p:grpSpPr>${line()}</p:grpSp>${line()}`)
  assert.deepEqual([found.x, found.w], [100, 400])
  assert.ok(Math.abs(found.y - 220.5) < 0.01, String(found.y))
  assert.equal(more[0].x, 0)
})

test('chart labels are read the way the number format prints them', () => {
  assert.equal(formatChartValue('131.2', '#,##0"million"'), '131million')
  assert.equal(formatChartValue('0.125', '0.0%'), '12.5%')
})

test('a chart label with its own text is read as that text, and a plain one through its number format', () => {
  const series = label => `<c:ser><c:dLbls><c:dLbl><c:idx val="0"/>${label}</c:dLbl><c:numFmt formatCode="0.0"/></c:dLbls><c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>214.5</c:v></c:pt><c:pt idx="1"><c:v>238.7</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser>`
  assert.deepEqual(chartLabels(series('<c:tx><c:rich><a:p><a:fld><a:t>214,5</a:t></a:fld></a:p></c:rich></c:tx>')), ['214,5', '238.7'])
  assert.deepEqual(chartLabels(series('')), ['214.5', '238.7'])
})

test('the score is the weighted share of passed checks', () => {
  assert.equal(deterministicScore([{ weight: 3, pass: true }, { weight: 1, pass: false }]), 75)
})

const verdict = (score, worst = 'page 2: a table splits') => `Here:\n${JSON.stringify({ criteria: CRITERIA.map(c => ({ id: c.id, worst, why: 'x', score })) })}`

test('a verdict maps levels 1..5 to 0..100', () => {
  assert.equal(parseVerdict(verdict(5, 'none')).score, 100)
  assert.equal(parseVerdict(verdict(3)).score, 50)
  assert.match(parseVerdict(verdict(3)).criteria[0].why, /page 2: a table splits/)
})

test('a malformed verdict is refused', () => {
  assert.throws(() => parseVerdict(verdict(9)), /not an integer/)
  assert.throws(() => parseVerdict(verdict(4, '')), /no worst fault/)
  assert.throws(() => parseVerdict('no'), /no JSON/)
})
