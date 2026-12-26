import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { testApp, TEST_TASK_ORIGIN } from '../../platform/testing/index.ts'
import { identity } from './index.ts'

const { app, platform } = await testApp([identity], { taskOrigin: TEST_TASK_ORIGIN })
after(() => platform.close())

const HEADERS = { origin: platform.config.siteOrigin, 'content-type': 'application/json' }
const LONGEST_ADDRESS = `${'a'.repeat(64)}@${[63, 63, 57].map(length => 'b'.repeat(length)).join('.')}.com`

test('a sign-in with the longest address and the longest page to open works, whether or not the request says its length', async () => {
  assert.equal(LONGEST_ADDRESS.length, 254)
  const next = `/acme/${'ế'.repeat(1994)}`
  for (const isSaid of [true, false]) {
    platform.clock.advance(120_000)
    const post = (path: string, value: Record<string, string>, more: Record<string, string> = {}) => {
      const body = JSON.stringify(value).replace(/[^ -~]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
      return app.request(`/api/auth/${path}`, { method: 'POST', headers: { ...HEADERS, ...more, ...(isSaid && { 'content-length': String(body.length) }) }, body })
    }
    assert.equal((await post('start', { email: LONGEST_ADDRESS, app: 'task', next })).status, 204)
    const text = platform.mail.sent.at(-1)?.text ?? ''
    const token = /#token=(\S+)/.exec(text)?.[1] ?? ''
    assert.deepEqual(await (await post('link', { token })).json(), { email: LONGEST_ADDRESS })
    const signedIn = await post('verify', { email: LONGEST_ADDRESS, code: /^(\d{6})$/m.exec(text)?.[1] ?? '' })
    assert.equal(signedIn.status, 200)
    const { account, onward } = (await signedIn.json()) as { account: { email: string }; onward: string }
    assert.equal(account.email, LONGEST_ADDRESS)
    const page = new URL(onward, TEST_TASK_ORIGIN).searchParams.get('next') ?? ''
    assert.equal(decodeURIComponent(page), next)
    const cookie = signedIn.headers.get('set-cookie')?.split(';')[0] ?? ''
    if (isSaid) assert.equal((await post('workspace', { name: ' '.repeat(936) + 'ế'.repeat(64), slug: 'longest' }, { cookie })).status, 201)
  }
})
