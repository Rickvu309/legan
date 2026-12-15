import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { readThemes } from './token-contract.mjs'

const { measured: { typography } } = JSON.parse(readFileSync(new URL('./linear-spec.json', import.meta.url), 'utf8'))

test('text, control and navigation colors match the measured demo in each theme', () => {
  const css = readFileSync(new URL('../src/design-system/tokens/tokens.css', import.meta.url), 'utf8')
  const { roles } = readThemes(css)
  for (const [theme, expected] of Object.entries(typography.reference.colors)) {
    for (const [name, value] of Object.entries(expected)) {
      assert.equal(roles[theme].get(name)?.toUpperCase(), value, theme + ' ' + name)
    }
  }
})

// Derived from the two independently served public files. No network or
// signed-in workspace is needed to verify an installed copy.
for (const [filename, digest] of Object.entries(typography.reference.sha256)) {
  test(`${filename} matches Inter ${typography.reference.version} measured in the Linear demo`, () => {
    const font = readFileSync(new URL('../src/design-system/fonts/' + filename, import.meta.url))
    assert.equal(createHash('sha256').update(font).digest('hex'), digest)
  })
}
