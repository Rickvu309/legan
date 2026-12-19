import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TOKENS, item, paint, whole } from '../fixtures/look.mjs'
import { LOOK_FORMAT, axisOf, compareLooks, describeLook, lengthNames, readCost, summarize, tokenIndex } from './look-text.mjs'

const toolbar = (gaps = [6, 6, 6]) => {
  let x = 1200
  const children = gaps.concat(null).map((gap, i) => {
    const child = { role: 'button', name: ['Filter', 'Display options', 'Group', 'More'][i], ...item({ x, y: 16 }) }
    x += 28 + (gap ?? 0)
    return child
  })
  return { format: LOOK_FORMAT, role: 'toolbar', name: 'View', target: whole({ x: 1200, y: 16, width: x - 1200, height: 28, lines: 0 }), neighbours: [], children, moreChildren: 0 }
}

const button = (fields = {}) => ({
  format: LOOK_FORMAT,
  role: 'button',
  name: 'Display options',
  target: whole({ x: 1234, y: 16, ...fields }),
  neighbours: [
    { role: 'button', name: 'Filter', side: 'before', ...item({ x: 1200, y: 16 }) },
    { role: 'button', name: 'Group', side: 'after', ...item({ x: 1268, y: 16 }) },
  ],
  children: [],
})

test('a token names a value only within a twentieth of a pixel, and spacing prefers the spacing scale', () => {
  const index = tokenIndex(TOKENS)
  assert.deepEqual(lengthNames(index, 8, 'space'), ['--space-2'])
  assert.deepEqual(lengthNames(index, 8, 'radius'), ['--r-md'])
  assert.deepEqual(lengthNames(index, 18, 'space'), ['--panel-title-inset'])
  assert.deepEqual(lengthNames(index, 7, 'space'), [])
  assert.deepEqual(lengthNames(index, 0, 'space'), [])
})

test('a look of one control names its sizes, gaps and colours by token, and flags a raw value', () => {
  const text = describeLook(button({ padding: [0, 10, 0, 8], colour: '#5d5c60' }))
  assert.match(text, /^look button "Display options"$/m)
  assert.match(text, /^box {7}28×28 at 1234,16 \(\.btn\)$/m)
  assert.match(text, /^gaps {6}before button "Filter" 6 --space-1-5; after button "Group" 6 --space-1-5$/m)
  assert.match(text, /^align {5}shares top, centre y, bottom, baseline with all 2 on its row$/m)
  assert.match(text, /^font {6}Inter Variable, 12 --text-xs, weight 500 --weight-medium, line 16$/m)
  assert.match(text, /^colour {4}text #5d5c60 raw, near --muted \(2 off\) on #f9f9fa --panel; contrast 6\.\d+:1 AA$/m)
  assert.match(text, /^radius {4}9999 --r-pill$/m)
  assert.match(text, /^padding {3}0, 10 raw, 0, 8 --space-2$/m)
  assert.match(text, /^text {6}1 line, fits$/m)
  assert.match(text, /^covered {3}not covered$/m)
  assert.match(text, /^focus {5}not focused; look never focuses$/m)
  assert.ok(text.split('\n').length <= 30, text)
})

test('a look says when text is cut, the control is covered, or a neighbour sits a pixel low', () => {
  const look = button({ clipped: [{ where: 'span.label', kind: 'cut', by: 12, axis: 'x', ellipsis: true }], covered: { by: 'div.toast', role: 'status' } })
  look.neighbours[1] = { ...look.neighbours[1], ...item({ x: 1268, y: 17 }) }
  const text = describeLook(look)
  assert.match(text, /^text {6}1 line, span\.label is cut by 12px with an ellipsis$/m)
  assert.match(text, /^covered {3}covered at its centre by div\.toast \(role status\)$/m)
  assert.match(text, /^align {5}top button "Group" \+1, the rest same; centre y button "Group" \+1, the rest same; bottom button "Group" \+1, the rest same; baseline button "Group" \+1, the rest same$/m)
})

test('a focused control reports the ring it already has, and the font a fallback draws', () => {
  const look = button({ focus: { self: true, visible: true, outline: { style: 'solid', width: 1, colour: paint('#288164'), offset: 0 }, shadow: null } })
  look.target.font.loaded = false
  const text = describeLook(look)
  assert.match(text, /^focus {5}focused, focus-visible; outline 1 solid #288164 --accent$/m)
  assert.match(text, /NOT LOADED, a fallback draws it/)
})

test('a measured reference prints the difference in plain numbers, and a reference colour is compared by token', () => {
  const look = button({ height: 30 })
  look.references = [
    { part: 'Header label button', label: 'header.labelButton.height', check: 'height', expected: 28 },
    { part: 'Panel title', label: 'typography.pageTitle', check: 'type', expected: { size: 13, lineHeight: 16, weight: 500 } },
    { part: 'Triage row', label: 'not measured: a triage row holds a title', check: 'height', expected: null },
  ]
  look.referenceColours = { '--muted': '#5C5C5E', '--panel': '#F7F7F8' }
  const text = describeLook(look)
  assert.match(text, /^reference Header label button \(header\.labelButton\.height\): height 30, reference 28 \(\+2\)$/m)
  assert.match(text, /^ {10}Panel title \(typography\.pageTitle\): size 12, reference 13 \(-1\); same line 16, weight 500$/m)
  assert.match(text, /^ {10}Triage row: no reference value \(a triage row holds a title\)$/m)
  assert.match(text, /^ {10}text --muted #5c5c5e, reference #5c5c5e, same$/m)
  assert.match(text, /^ {10}background --panel #f9f9fa, reference #f7f7f8, same$/m)
  look.referenceColours = { '--muted': '#6B6B6E' }
  assert.match(describeLook(look), /^ {10}text --muted #5c5c5e, reference #6b6b6e \(16 off per channel\)$/m)
})

test('a look of a region lists its children as a table and names an uneven gap', () => {
  const text = describeLook(toolbar([6, 8, 6]))
  assert.match(text, /^children  4, left to right$/m)
  assert.match(text, /^ {2}control +at +w×h +gap +font +text +background +radius$/m)
  assert.match(text, /^ {2}button "Display options" +1234,16 +28×28 +6 --space-1-5 +12\/500 +--muted +9999 --r-pill$/m)
  assert.match(text, /^rhythm {4}gaps 6, 8, 6: uneven, 2 to 3 is 8 where most are 6$/m)
  assert.match(text, /^ {10}top shared by all$/m)
  assert.match(text, /^ {10}heights 28 ×4$/m)
  assert.match(describeLook(toolbar([6, 6, 6])), /^rhythm {4}gaps 6, 6, 6, even$/m)
})

test('a column of children reads top to bottom', () => {
  const kids = [0, 1, 2].map(i => item({ x: 0, y: i * 32 }))
  assert.equal(axisOf(kids), 'y')
  assert.equal(axisOf([item({ x: 0 }), item({ x: 40 })]), 'x')
})

test('comparing two looks prints only the facts that differ', () => {
  const same = compareLooks(button(), button())
  assert.equal(same.same, true)
  assert.match(same.text, /no difference in \d+ facts/)
  const wide = button()
  const narrow = button({ width: 24 })
  narrow.target.viewport = { width: 390, height: 900, scale: 2 }
  const { same: equal, text } = compareLooks(wide, narrow, { labels: ['03-look.json', '07-look.json'] })
  assert.equal(equal, false)
  assert.equal(text.split('\n')[0], 'compare button "Display options": A 03-look.json, B 07-look.json')
  assert.match(text, /^view\n {2}A 1440×900 light\n {2}B 390×900 light$/m)
  assert.match(text, /^box\n {2}A 28×28 at 1234,16 \(\.btn\)\n {2}B 24×28 at 1234,16 \(\.btn\)$/m)
  assert.doesNotMatch(text, /^font$/m)
  assert.match(text, /\d+ other facts the same$/)
})

test('comparing two region looks names the child whose gap changed', () => {
  const { text } = compareLooks(toolbar([6, 6, 6]), toolbar([6, 8, 6]))
  assert.match(text, /^button "Group" gap\n {2}A 6 --space-1-5\n {2}B 8 --space-2$/m)
  assert.match(text, /^rhythm gaps\n/m)
})

test('a dark look with no opaque background assumes black behind it and says so', () => {
  const look = button()
  look.target.theme = 'dark'
  look.target.backdrop = []
  assert.match(summarize(look).rows.find(r => r.key === 'colour').text, /no opaque background found; page default assumed/)
})

test('reading a 1x crop costs a few tokens where a 2x full window costs the most a picture can', () => {
  assert.equal(readCost({ width: 44, height: 44 }), 3)
  assert.equal(readCost({ width: 2880, height: 1800 }), readCost({ width: 1568, height: 980 }))
  assert.ok(readCost({ width: 2880, height: 1800 }) > 1400)
  assert.equal(readCost({ width: 0, height: 10 }), 0)
})

test('alignment compares a control with neighbours on its own row or column, never with one on another line', () => {
  const look = button()
  look.neighbours = [
    { role: 'heading', name: 'Marketing', side: 'before', ...item({ x: 300, y: 8 - 40, width: 200 }) },
    { role: 'button', name: 'Filter', side: 'before', ...item({ x: 1200, y: 16 }) },
  ]
  assert.match(describeLook(look), /^align {5}shares top, centre y, bottom, baseline with button "Filter"$/m)
  look.neighbours = [{ role: 'list', name: 'Results', side: 'after', ...item({ x: 1234, y: 60 }) }]
  assert.match(describeLook(look), /^align {5}shares left, centre x, text left with list "Results"$/m)
  look.neighbours = [{ role: 'heading', name: 'Far', side: 'after', ...item({ x: 10, y: 400 }) }]
  assert.match(describeLook(look), /^align {5}no neighbour on its row or in its column$/m)
})

test('children that wrap read line by line, and the gap starts again on each line', () => {
  const look = toolbar([6, 6, 6])
  look.children[2] = { ...look.children[2], ...item({ x: 1200, y: 50 }) }
  look.children[3] = { ...look.children[3], ...item({ x: 1234, y: 50 }) }
  const text = describeLook(look)
  assert.match(text, /^ {2}button "Group" +1200,50 +28×28 +line 2 /m)
  assert.match(text, /^ {2}button "More" +1234,50 +28×28 +6 --space-1-5 /m)
  assert.match(text, /^rhythm {4}wraps to 2 lines of 2, 2$/m)
  assert.match(text, /^ {10}gaps 6, 6, even$/m)
  assert.match(text, /^ {10}top shared by all on each line$/m)
})

test('a control with no text gets no text colour reference, a clear border says transparent, and a focus fill is named', () => {
  const look = button({ lines: 0, border: { width: [1, 1, 1, 1], style: 'solid', colour: paint('rgba(0, 0, 0, 0)') }, focus: { self: true, visible: true, outline: { style: 'none', width: 0, colour: paint('#000'), offset: 0 }, shadow: null, background: paint('#ececed') } })
  look.referenceColours = { '--muted': '#5C5C5E', '--panel': '#F9F9FA' }
  const text = describeLook(look)
  assert.doesNotMatch(text, /text --muted/)
  assert.match(text, /^reference background --panel #f9f9fa, reference #f9f9fa, same$/m)
  assert.match(text, /^surface {3}background none; border 1 solid transparent$/m)
  assert.match(text, /^focus {5}focused, focus-visible; no outline; background #ececed raw, near --rule \(11 off\)$/m)
})
