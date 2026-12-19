import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contrast, distance, hex, over, parseColour } from './colour.mjs'

test('the reference surfaces measured as lch read as the hex values the spec lists for them', () => {
  assert.equal(hex(parseColour('lch(97.94 0.5 282)')), '#f9f9fa')
  assert.equal(hex(parseColour('lch(94.44 0.5 282)')), '#efeff0')
})

test('every colour form the browser serialises parses to the same sRGB bytes', () => {
  const cases = {
    '#288164': '#288164',
    '#fff': '#ffffff',
    '#00000080': '#00000080',
    'rgb(40, 129, 100)': '#288164',
    'rgba(0, 0, 0, 0.5)': '#00000080',
    'rgb(40 129 100 / 50%)': '#28816480',
    'hsl(120 50% 50%)': '#40bf40',
    'color(srgb 0.5 0.5 0.5)': '#808080',
    'color(srgb 1 0 0 / 0.5)': '#ff000080',
    'oklch(1 0 0)': '#ffffff',
    'oklab(0 0 0)': '#000000',
    'lab(100 0 0)': '#ffffff',
    transparent: '#00000000',
  }
  for (const [input, want] of Object.entries(cases)) assert.equal(hex(parseColour(input)), want, input)
})

test('what is not a colour parses to nothing', () => {
  for (const input of ['', '8px', 'var(--x)', 'color-mix(in srgb, red, blue)', '#12', 'color(display-p3 1 0 0)']) assert.equal(parseColour(input), null, input)
})

test('contrast follows WCAG and composites a see-through text colour first', () => {
  const white = parseColour('#fff')
  assert.equal(contrast(parseColour('#000'), white), 21)
  assert.equal(contrast(white, white), 1)
  assert.equal(contrast(parseColour('#5c5c5e'), parseColour('#f9f9fa')), 6.34)
  assert.ok(contrast(parseColour('rgba(0, 0, 0, 0.5)'), white) < contrast(parseColour('#000'), white))
  assert.equal(hex(over(parseColour('rgba(0, 0, 0, 0.5)'), white)), '#808080')
  assert.equal(distance(parseColour('#5c5c5e'), parseColour('#5f5c5e')), 3)
})
