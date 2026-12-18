import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkTitle } from './title.mjs'

test('passes type(scope): subject with a known type and scope', () => {
  for (const title of [
    'feat(app): download Word and PowerPoint files from the server\'s export when signed in',
    'fix(documents): keep a version only when content or title changed',
    'docs(deploy): record the restore drill run with real data',
    'test(platform): prove the server\'s background jobs run',
    'feat(design-system): center segment labels',
  ]) assert.deepEqual(checkTitle(title), [], title)
})

test('fails the merged titles that broke the rule', () => {
  for (const title of [
    'Check every record of the first account in the acceptance other-account step',
    'Hide agent settings the server never reads when signed in',
    'Bring the beta product screens to main',
  ]) assert.equal(checkTitle(title).length, 1, title)
})

test('fails an unknown type or scope, a missing space or a trailing period', () => {
  assert.deepEqual(checkTitle('feature(app): x'), ['Type "feature" is not one of feat, fix, perf, refactor, test, docs, build, chore, revert.'])
  assert.match(checkTitle('feat(frontend): x')[0], /^Scope "frontend" is not one of/)
  assert.equal(checkTitle('feat(app):x').length, 1)
  assert.equal(checkTitle('feat: no scope').length, 1)
  assert.deepEqual(checkTitle('fix(runs): stop the run.'), ['The subject ends with a period or a space.'])
  assert.equal(checkTitle(undefined).length, 1)
})
