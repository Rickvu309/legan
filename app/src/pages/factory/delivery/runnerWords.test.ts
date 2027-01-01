import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { failureWords } from './words.ts'

const source = readFileSync(new URL('../../../../../runner/deliver.mjs', import.meta.url), 'utf8')
const place = { computer: 'Studio', os: 'Linux', repository: 'github.com/firm/site' }

test('delivery removes the runner’s push refusal and keeps the detail', () => {
  const template = /'push_refused', withDetail\(`([^`]+)`/.exec(source)?.[1]
  const action = /throw gitFailure\([^\n]+, '([^']+)'\)/.exec(source.slice(source.indexOf('async push(')))?.[1]
  assert.ok(template && action)
  const error = template.replace('${doing}', action) + ' Sign the commit.'
  assert.ok(failureWords({ reason: 'push_refused', error }, place).text.startsWith('Sign the commit.'))
})

test('delivery removes the runner’s pull request refusal and keeps the detail', () => {
  const opening = /open: [^\n]+failing: '([^']+)'/.exec(source)?.[1]
  assert.ok(opening)
  const error = opening + ' Check permissions.'
  assert.equal(failureWords({ reason: 'pull_request_refused', error }, place).text, 'Check permissions.')
})

test('delivery reads the closed pull request number from the runner’s sentence', () => {
  const templates = Array.from(source.matchAll(/'pull_request_closed', `([^`]+)`/g), match => match[1]!)
  assert.ok(templates.length)
  for (const template of templates) {
    const error = template.replace(/\$\{(?:plan\.pullRequest\.)?number\}/, '128')
    assert.equal(failureWords({ reason: 'pull_request_closed', error }, place).title, 'Pull request #128 was closed on GitHub', template)
  }
})

const refusals = Array.from(source.matchAll(/new Failed\('pull_request_refused', (["`])(.+?)\1\)/g), match => match[2]!)
for (const opening of [
  "GitHub's answer about the pull request on ${name}",
  "The account signed in to gh on this computer can't see ${name}",
  '${name} has no branch on GitHub yet,',
  'GitHub took the pull request',
]) {
  test(`the runner reports a pull request failure starting with “${opening}”`, () => {
    assert.ok(refusals.some(message => message.startsWith(opening)))
  })
}
