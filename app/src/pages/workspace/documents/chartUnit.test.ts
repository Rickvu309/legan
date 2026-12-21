import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chartValueText } from './deckSlides.ts'
import chartValues from './chartValues.json' with { type: 'json' }

for (const { value, unit, locale, text } of chartValues.vectors) {
  test(`${value} with ${JSON.stringify(unit)} in ${locale} reads ${JSON.stringify(text)}`, () => {
    assert.equal(chartValueText(value, unit, locale), text)
  })
}
