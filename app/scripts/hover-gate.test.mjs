import assert from 'node:assert/strict'
import test from 'node:test'
import postcss from 'postcss'
import { hoverGate } from './hover-gate.mjs'

const build = css => postcss([hoverGate]).process(css, { from: undefined }).root
const gate = '(hover: hover) and (pointer: fine)'

test('keeps expanded selectors and the order of surrounding rules', () => {
  const root = build('.before {} .a:hover, .a[aria-expanded=true] { color: red } .after {}')
  assert.deepEqual(root.nodes.map(node => node.selector ?? node.params), ['.before', '.a[aria-expanded=true]', gate, '.after'])
  assert.equal(root.nodes[2].first.selector, '.a:hover')
  assert.equal(root.nodes[2].first.first.value, 'red')
})

test('keeps focus, active, open and nested alternatives with their specificity', () => {
  const root = build('.a:is(:hover, :active), .b:is(:hover, :focus-within, .is-open), .c:has(> :where(:hover, button)), .d:is(#id:hover, a) { color: red }')
  assert.deepEqual(root.first.selectors, ['.a:active', '.b:is(:focus-within, .is-open)', '.c:has( > :where(button))', '.d:is(a, #id:root:not(*))'])
  assert.equal(root.last.first.selectors.length, 4)
})

test('ignores negation, attribute strings and existing hover queries', () => {
  const css = '.a:not(:hover, :focus), [title=":hover"] {} @media (hover:hover) { a:hover {} } @media (any-hover: hover) and (any-pointer: fine) { b:hover {} }'
  assert.equal(build(css).toString(), css)
})

test('preserves nested rules, starting styles, layers and containers', () => {
  const root = build('@layer app { @container (width > 20em) { .row { @starting-style { &:hover { opacity: 1 } } > .child:is(:hover, :focus) { color: red } } } }')
  const row = root.first.first.first
  assert.equal(row.first.first.params, gate)
  assert.equal(row.first.first.first.selector, '&:hover')
  assert.equal(row.nodes[1].selector, '& > .child:focus')
  assert.equal(row.last.params, gate)
})

test('makes touch fallbacks cover every pointer outside the gate', () => {
  for (const query of ['(hover: none)', '(hover: none) and (pointer: coarse)', 'not (hover: hover)']) {
    assert.equal(build(`@media ${query} { .action { opacity: 1 } }`).first.params, 'not all and ' + gate)
  }
})
