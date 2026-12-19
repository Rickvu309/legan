import assert from 'node:assert/strict'
import { test } from 'node:test'
import { safeNext, slugFromName, slugShaped, workspaceAddress } from './address.js'

test('a workspace address keeps the words of its name apart with one hyphen', () => {
  assert.equal(slugFromName('Harbor Roast', 'o@example.com'), 'harbor-roast')
  assert.equal(slugFromName('  Harbor -- Roast!! ', 'o@example.com'), 'harbor-roast')
  assert.equal(slugFromName('Cà phê & Bánh mì', 'o@example.com'), 'ca-phe-banh-mi')
  assert.equal(slugFromName('株式会社', 'k@harbor-roast.example'), 'harbor-roast')
  assert.equal(slugFromName('Legan CI check', 'ci@legan.test'), 'legan-ci-check')
})

test('a deep link under a hyphenated address is kept whole', () => {
  assert.ok(slugShaped('harbor-roast'))
  assert.equal(safeNext('/harbor-roast/issue/ISS-1?tab=activity', 'https://legan.test'), '/harbor-roast/issue/ISS-1?tab=activity')
  assert.equal(workspaceAddress('harbor-roast', { pathname: '/harborroast/issue/ISS-1' }), '/harbor-roast/issue/ISS-1')
})

test('slugText turns any name into lower-case words joined by one hyphen', async () => {
  const { slugText } = await import('./address.js')
  assert.equal(slugText('Đối tác'), 'doi-tac')
  assert.equal(slugText('UI'), 'ui')
  assert.equal(slugText('  Q3 -- Launch!! '), 'q3-launch')
  assert.equal(slugText('!!!'), '')
})
