import test from 'node:test'
import assert from 'node:assert/strict'
import { SCALED_BELOW, measureScaledText, scaledTextFault, unusedAllowed } from './scaled-text.mjs'

function element({ tag = 'div', className = '', text = '', width = 200, height = 20, scale = 1, display = 'block', rendering = 'auto', shown = true, svg = false, children = [] }) {
  const el = {
    tagName: tag.toUpperCase(),
    namespaceURI: svg ? 'http://www.w3.org/2000/svg' : 'http://www.w3.org/1999/xhtml',
    classList: className ? className.split(' ') : [],
    attributes: {},
    getAttribute: name => el.attributes[name] ?? null,
    childNodes: [...(text ? [{ nodeType: 3, nodeValue: text }] : []), ...children],
    style: { display, textRendering: rendering, boxSizing: 'border-box', width: width + 'px', height: height + 'px' },
    getBoundingClientRect: () => ({ width: width * scale, height: height * scale }),
    checkVisibility: () => shown,
    contains: other => other === el || children.some(child => child.contains(other)),
    closest: selector => {
      for (let at = el; at; at = at.parentElement) if (at.classList.includes(selector.slice(1))) return at
      return null
    },
    parentElement: null,
  }
  for (const child of children) child.parentElement = el
  return el
}

function page(...roots) {
  const all = []
  const walk = el => { all.push(el); el.childNodes.filter(n => n.nodeType === 1).forEach(walk) }
  roots.forEach(walk)
  return {
    document: { body: { querySelectorAll: () => all }, getAnimations: () => [] },
    getComputedStyle: el => el.style,
  }
}
const withNodeType = el => Object.assign(el, { nodeType: 1 })
const node = options => withNodeType(element(options))
const measure = (...roots) => measureScaledText(SCALED_BELOW, [], page(...roots))

test('scaled text without geometricPrecision is a fault naming the part, its words and its scale', () => {
  const { checked, found } = measure(node({ className: 'thumb-title', text: 'Quarterly revenue grew by twelve percent this year', scale: 0.18 }))
  assert.equal(checked, 1)
  assert.deepEqual(found, [{ part: 'div.thumb-title', words: 'Quarterly revenue grew by twelve percent', scale: 0.18, allow: null }])
  assert.match(scaledTextFault(found), /div\.thumb-title "Quarterly revenue grew by twelve percent" at 0\.18\. Set text-rendering: geometricPrecision on the scaled layer \(allow list: SCALED_ALLOWED in app\/scripts\/scaled-text\.mjs\)\.$/)
})

test('scaled text with geometricPrecision is no fault', () => {
  assert.deepEqual(measure(node({ text: 'Revenue', scale: 0.18, rendering: 'geometricPrecision' })).found, [])
})

test('text at scale 0.95 is no fault', () => {
  const { checked, found } = measure(node({ text: 'Revenue', scale: 0.95 }))
  assert.equal(checked, 1)
  assert.deepEqual(found, [])
})

test('an element with no text of its own is skipped, and its text child is measured', () => {
  const label = node({ tag: 'span', text: 'Title', scale: 0.2 })
  const { checked, found } = measure(node({ className: 'slide', text: '  \n ', scale: 0.2, children: [label] }))
  assert.equal(checked, 1)
  assert.equal(found[0].part, 'span')
})

test('a hidden element is skipped', () => {
  assert.deepEqual(measure(node({ text: 'Revenue', scale: 0.2, shown: false })), { checked: 0, found: [] })
})

test('an inline element is measured on the box that holds it', () => {
  const inline = node({ tag: 'b', text: 'Bold', display: 'inline', width: 0, height: 0 })
  const { checked, found } = measure(node({ tag: 'p', scale: 0.25, children: [inline] }))
  assert.equal(checked, 1)
  assert.deepEqual(found, [{ part: 'b', words: 'Bold', scale: 0.25, allow: null }])
})

test('SVG text is measured by the CSS scale of its outermost svg, not by its viewBox', () => {
  const label = node({ tag: 'text', text: 'Axis', svg: true, width: NaN, height: NaN })
  const inner = node({ tag: 'g', svg: true, children: [label] })
  const root = node({ tag: 'svg', svg: true, scale: 0.2, children: [inner] })
  label.ownerSVGElement = root
  inner.ownerSVGElement = root
  assert.deepEqual(measure(root).found, [{ part: 'text', words: 'Axis', scale: 0.2, allow: null }])
  root.getBoundingClientRect = () => ({ width: 200, height: 20 })
  assert.deepEqual(measure(root).found, [])
})

test('the report groups a part by element with its scale range', () => {
  const found = [0.2, 0.18, 0.2].map(scale => ({ part: 'div.thumb', words: 'Title', scale }))
  assert.match(scaledTextFault(found), /div\.thumb "Title" at 0\.18 to 0\.20 \(3 elements\)\. /)
  assert.equal(scaledTextFault([]), '')
})

test('text inside an allowed layer is marked with its entry, and an entry that matched nothing is named for deletion', () => {
  const title = node({ tag: 'h2', text: 'Title' })
  const layer = node({ className: 'dk-slide-canvas', scale: 0.11, children: [title] })
  title.getBoundingClientRect = () => ({ width: 22, height: 2.2 })
  const { found } = measureScaledText(SCALED_BELOW, ['.dk-slide-canvas', '.gone'], page(layer))
  assert.deepEqual(found, [{ part: 'h2', words: 'Title', scale: 0.11, allow: '.dk-slide-canvas' }])
  assert.equal(scaledTextFault(found.filter(f => !f.allow)), '')
  const lines = unusedAllowed(['.dk-slide-canvas', '.gone'], new Set(found.map(f => f.allow)))
  assert.deepEqual(lines, ['Scaled text: allow entry .gone matched nothing in a run of the whole catalog, so it can be deleted from SCALED_ALLOWED in app/scripts/scaled-text.mjs'])
})

test('an element plainly at scale 1 is counted without reading its styles', () => {
  const plain = node({ text: 'Revenue', width: 200, height: 20 })
  plain.offsetWidth = 200
  const styles = page(plain)
  styles.getComputedStyle = () => { throw new Error('read a style') }
  assert.deepEqual(measureScaledText(SCALED_BELOW, [], styles), { checked: 1, found: [] })
})
