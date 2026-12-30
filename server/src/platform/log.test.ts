import assert from 'node:assert/strict'
import { inspect } from 'node:util'
import { test } from 'node:test'
import { createLog, loadConfig } from './index.ts'

const URL_WITH_PASSWORD = 'postgres://legan:hunter2@db.internal:5432/legan'

function capture() {
  const lines: string[] = []
  return { lines, log: createLog({ level: 'debug', write: line => void lines.push(line) }) }
}

test('a Secret never reaches a log line, however it is passed', () => {
  const { lines, log } = capture()
  const config = loadConfig({ DATABASE_URL: URL_WITH_PASSWORD, SITE_ORIGIN: 'https://legan.app' })
  const secret = config.databaseUrl
  log.info('config.loaded', { config })
  log.info('nested', { deep: { list: [{ url: secret }] } })
  log.child({ secret }).warn('child', {})
  log.error('failed', { error: new Error(`could not reach ${secret}`) })
  log.info('strings', { joined: `url=${secret}`, json: JSON.stringify({ secret }), inspected: inspect({ secret }) })

  const all = lines.join('\n')
  assert.ok(!all.includes('hunter2'), all)
  assert.ok(!all.includes(URL_WITH_PASSWORD), all)
  assert.ok(all.includes('[secret]'))
  assert.equal(String(secret), '[secret]')
  assert.equal(secret.reveal(), URL_WITH_PASSWORD)
  for (const line of lines) assert.doesNotThrow(() => JSON.parse(line), line)
})

test('codes, tokens, cookies, bodies and prompts print as [redacted] at any depth', () => {
  const { lines, log } = capture()
  log.info('auth.verify', { code: '123456', leaseToken: 'lt', prompt: 'secret user prompt', userPrompt: 'also hidden', request: { cookie: 'a=b', body: 'doc', headers: { authorization: 'Bearer x' } }, accountId: 'acct_1' })
  const line = JSON.parse(lines[0] ?? '') as Record<string, unknown>
  assert.deepEqual(line['code'], '[redacted]')
  assert.deepEqual(line['leaseToken'], '[redacted]')
  assert.deepEqual(line['prompt'], '[redacted]')
  assert.deepEqual(line['userPrompt'], '[redacted]')
  assert.deepEqual(line['request'], { cookie: '[redacted]', body: '[redacted]', headers: { authorization: '[redacted]' } })
  assert.equal(line['accountId'], 'acct_1')
  assert.equal(line['event'], 'auth.verify')
  assert.equal(line['level'], 'info')
})

test('the secrets of a sign-in for apps print as [redacted], and what only sounds like one stays', () => {
  const { lines, log } = capture()
  const held = { access_token: 'a', refresh_token: 'b', code_verifier: 'c', codeVerifier: 'd', client_secret: 'e', Authorization: 'f', 'proxy-authorization': 'g', 'set-cookie': 'h', device_code: 'i' }
  const shown = { grant_type: 'refresh_token', client_id: 'one', code_challenge_method: 'S256', authorizations: 2, token_type: 'bearer' }
  log.info('grants.asked', { asked: { ...held, ...shown } })
  const { asked } = JSON.parse(lines[0] ?? '') as { asked: Record<string, unknown> }
  assert.deepEqual(asked, { ...Object.fromEntries(Object.keys(held).map(name => [name, '[redacted]'])), ...shown })
})

test('a bad environment names every problem and no value', () => {
  assert.throws(() => loadConfig({ DATABASE_URL: '', SITE_ORIGIN: 'not a url', PORT: 'x' }), (error: Error) => {
    assert.match(error.message, /DATABASE_URL/)
    assert.match(error.message, /SITE_ORIGIN/)
    assert.match(error.message, /PORT/)
    assert.ok(!error.message.includes('not a url'))
    return true
  })
})
