import assert from 'node:assert/strict'
import { test } from 'node:test'
import { profileUsername } from './profileName.ts'

test('Profile keeps the username blank until there is a value to show', () => {
  assert.equal(profileUsername({}), '')
  assert.equal(profileUsername({}, 'saved'), 'saved')
  assert.equal(profileUsername({ username: 'chosen' }, 'saved'), 'chosen')
  assert.equal(profileUsername({ email: 'me@example.test' }), 'me')
})
