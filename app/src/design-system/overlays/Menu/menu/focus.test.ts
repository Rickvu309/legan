import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { contrastRatio } from '../../../tokens/contrast.ts'

const menu = readFileSync(new URL('../Menu.css', import.meta.url), 'utf8')
const tokens = readFileSync(new URL('../../../tokens/tokens.css', import.meta.url), 'utf8')

for (const theme of ['light', 'dark']) {
  test(`the keyboard edge contrasts with the menu and the active row in ${theme} mode`, t => {
    const rule = menu.match(/\[data-focus=key\] \.menu-item:is\(\.active, :focus-visible\)\s*\{([^}]+)\}/)?.[1]
    assert.ok(rule, 'keyboard outline for active and focused menu items')
    assert.match(rule, /outline: 1px solid var\(--accent\);/)
    assert.match(rule, /outline-offset: -1px;/)
    assert.match(menu, /\.menu-inline\s*\{[^}]*background: var\(--raised\)/)
    assert.match(menu, /\.menu-item\.active, \.menu-item:focus-visible\s*\{[^}]*background: var\(--hover-raised\)/)
    const block = tokens.split('}').find(part => part.includes(`color-scheme: ${theme};`))
    assert.ok(block)
    const colors = new Map([...block.matchAll(/(--[\w-]+):\s*(#[\da-f]+);/gi)].map(([, name, value]) => [name, value]))
    for (const surface of ['--raised', '--hover-raised']) {
      const ratio = contrastRatio(colors.get('--accent'), colors.get(surface))
      assert.ok(ratio !== null && ratio >= 3, `--accent on ${surface} needs 3:1, got ${ratio}`)
      t.diagnostic(`--accent on ${surface} is ${ratio.toFixed(2)}:1`)
    }
  })
}
