import assert from 'node:assert/strict'
import { test } from 'node:test'
import { repositoryName } from './repository.ts'

test('only GitHub itself goes without its host, so a look-alike host is always in view', () => {
  assert.equal(repositoryName('github.com/acme/app'), 'acme/app')
  for (const key of ['github.com.evil.example/acme/app', 'evil.example/github.com/acme/app', 'www.github.com/acme/app', 'gitlab.com/acme/app', 'GITHUB.com/acme/app']) assert.equal(repositoryName(key), key)
})
