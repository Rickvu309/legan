import assert from 'node:assert/strict'
import { test } from 'node:test'
import { icons } from './icons.ts'
import { signinIcons } from './signin-icons.ts'

test('the light entry and the full entry draw the same icon under the same name', () => {
  const full: Record<string, string> = icons
  assert.deepEqual(Object.keys(signinIcons).sort(), ['arrowRight', 'checkCircle', 'chevronRight', 'project'])
  for (const [name, svg] of Object.entries(signinIcons)) assert.equal(full[name], svg, name)
})
