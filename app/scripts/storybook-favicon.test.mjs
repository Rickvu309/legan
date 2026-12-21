import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadAllPresets, resolvePackageDir } from 'storybook/internal/common'
import { vesselBody, vesselRing } from '../src/design-system/foundations/brand.ts'

const appDir = fileURLToPath(new URL('..', import.meta.url))
const configDir = join(appDir, '.storybook')
const expectedFavicon = resolve(appDir, 'public', 'favicon.svg')

async function loadStorybookPresets() {
  return loadAllPresets({
    corePresets: [join(resolvePackageDir('storybook'), 'dist/core-server/presets/common-preset.js')],
    overridePresets: [],
    configDir,
    packageJson: {},
  })
}

test('Storybook resolves the Legan favicon instead of the default Storybook icon', async () => {
  const presets = await loadStorybookPresets()
  const resolved = await presets.apply('favicon')
  assert.equal(resolve(resolved), expectedFavicon)

  const svg = readFileSync(resolved, 'utf8')
  assert.ok(svg.includes(vesselRing), 'favicon SVG is missing the Legan ring path')
  assert.ok(svg.includes(vesselBody), 'favicon SVG is missing the Legan body path')
  assert.ok(!svg.includes('#FF4785'), 'favicon SVG still contains Storybook pink')
})

test('Storybook manager and preview heads link the SVG favicon', async () => {
  const presets = await loadStorybookPresets()
  const iconLink = /<link\b[^>]*\brel="icon"[^>]*\bhref="\.\/favicon\.svg"[^>]*>/i

  const managerHead = await presets.apply('managerHead', '')
  const previewHead = await presets.apply('previewHead', '')

  assert.match(managerHead, iconLink)
  assert.match(previewHead, iconLink)
})
