import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { testApp, TEST_TASK_ORIGIN } from '../../platform/testing/index.ts'
import { identity, testSignIn } from './index.ts'

const { app, platform } = await testApp([identity], { taskOrigin: TEST_TASK_ORIGIN })
after(() => platform.close())

const SLOW_MS = 10_000
const JSON_HEADERS = { origin: platform.config.siteOrigin, 'content-type': 'application/json' }

const TEXTS: Record<string, string> = {
  'the first half of a character': 'Phòng \ud83d',
  'the second half of a character': '\ude00 Phòng',
  'only half a character': '\ud83d',
  'a NUL inside': 'Phòng\0một',
  'only a NUL': '\0',
  'a megabyte': 'Công văn số 12 '.repeat(70_000).slice(0, 1_000_000),
  'a name of 10,000 letters': 'ế'.repeat(10_000),
  'only spaces': ' \t\n\u00a0\u3000 ',
  'joined emoji': '👩🏽‍💻 👨‍👩‍👧‍👦 🇻🇳',
  'Vietnamese in one piece': 'Phòng kế toán quý bốn'.normalize('NFC'),
  'Vietnamese in pieces': 'Phòng kế toán quý bốn'.normalize('NFD'),
  'right-to-left marks': '\u202eחוזה\u202c \u200fعقد\u200e',
}

const isLong = (text: string) => text.length > 100_000
const refusalOf = (text: string) => (isLong(text) ? [413, 'too_large'] : [400, 'invalid_request'])

const inPath = (text: string) => [...text].map(char => (char.isWellFormed() ? encodeURIComponent(char) : [0xe0 | (char.charCodeAt(0) >> 12), 0x80 | ((char.charCodeAt(0) >> 6) & 63), 0x80 | (char.charCodeAt(0) & 63)].map(byte => `%${byte.toString(16)}`).join(''))).join('')
const inHeader = (text: string) => Buffer.from(text).toString('latin1').replace(/[\0\r\n]/g, '').trim()

function assertWhole(value: unknown): void {
  if (typeof value === 'string') assert.ok(value.isWellFormed() && !value.includes('\0'), 'half a character or a NUL came back')
  else if (value !== null && typeof value === 'object') for (const [key, inner] of Object.entries(value)) [key, inner].forEach(assertWhole)
}

type Answer = { error?: { code: string; message: string }; account?: { id: string; email: string }; workspace?: { name: string } | null; onward?: string; sessions?: { browser: string | null }[] }

async function ask(what: string, method: string, path: string, headers: Record<string, string>, body?: unknown) {
  const start = performance.now()
  const res = await app.request(path, { method, headers, ...(body !== undefined && { body: JSON.stringify(body) }) })
  const text = await res.text()
  const ms = performance.now() - start
  assert.ok(ms < SLOW_MS, `${what} took ${Math.round(ms)} ms`)
  assert.ok(res.status < 500, `${what} answered ${res.status}`)
  const answer = (text ? JSON.parse(text) : {}) as Answer
  assertWhole(answer)
  if (res.status >= 400) assert.ok(answer.error?.code && answer.error.message, `${what} was refused without a reason`)
  return { status: res.status, answer, code: answer.error?.code, cookie: (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '' }
}

let people = 0
const newAddress = () => `person-${++people}@example.com`
const codeFor = (address: string) => platform.mail.sent.findLast(sent => sent.to === address)?.text.match(/^(\d{6})$/m)?.[1]

for (const [name, text] of Object.entries(TEXTS)) {
  test(`${name} as the name of a workspace is stored as whole characters, or refused with a reason`, async () => {
    const { headers } = await testSignIn(app, platform, newAddress())
    const made = await ask('a new workspace', 'POST', '/api/auth/workspace', headers, { name: text, slug: `room-${people}` })
    if (made.status >= 400) {
      assert.deepEqual([made.status, made.code], refusalOf(text))
      assert.equal((await ask('the session', 'GET', '/api/auth/session', headers)).answer.workspace, null)
      assert.equal((await ask('a plain workspace', 'POST', '/api/auth/workspace', headers, { name: 'Plain', slug: `room-${people}` })).status, 201)
    } else assert.equal(made.status, 201)
    const before = (await ask('the session', 'GET', '/api/auth/session', headers)).answer.workspace?.name
    const renamed = await ask('a new name', 'PATCH', '/api/auth/workspace', headers, { name: `Team ${text}` })
    const now = (await ask('the session', 'GET', '/api/auth/session', headers)).answer.workspace?.name
    if (renamed.status >= 400) assert.deepEqual([renamed.status, renamed.code, now], [...refusalOf(text), before])
    else assert.deepEqual([renamed.status, renamed.answer.workspace?.name], [200, now])
    const other = await testSignIn(app, platform, newAddress())
    const derived = await ask('a workspace that finds its own address', 'POST', '/api/auth/workspace', other.headers, { name: text })
    assert.ok(derived.status === 201 || derived.code === refusalOf(text)[1] || derived.code === 'slug_taken')
  })

  test(`${name} in an email address is refused with a reason, and no mail goes out`, async () => {
    const sent = platform.mail.sent.length
    for (const address of [text, `person${text}x@example.com`, `person@exam${text}ple.com`]) {
      for (const [path, extra] of [['start', {}], ['verify', { code: '123456' }]] as const) {
        const { status, code } = await ask(`an address at ${path}`, 'POST', `/api/auth/${path}`, JSON_HEADERS, { email: address, ...extra })
        assert.deepEqual([status, code], refusalOf(text))
      }
    }
    assert.equal(platform.mail.sent.length, sent)
  })

  test(`${name} as a code or a link is refused with a reason`, async () => {
    const address = newAddress()
    assert.equal((await ask('a start', 'POST', '/api/auth/start', JSON_HEADERS, { email: address })).status, 204)
    for (const [path, body] of [['verify', { email: address, code: text }], ['verify', { token: text }], ['link', { token: text }]] as const) {
      const { status, code } = await ask(`a wrong value at ${path}`, 'POST', `/api/auth/${path}`, JSON_HEADERS, body)
      if (isLong(text)) assert.deepEqual([status, code], refusalOf(text))
      else assert.ok(status === 400 && (code === 'invalid_request' || code === 'auth_code_invalid'))
    }
  })

  test(`${name} around a sign-in leaves the sign-in and its list of sessions whole`, async () => {
    const address = newAddress()
    const open = (email: string, place: string, next: string) => ask('a start with a page to open', 'POST', '/api/auth/start', JSON_HEADERS, { email, app: place, next })
    const strange = await open(newAddress(), text, `/acme/${text}`)
    if (isLong(text)) assert.deepEqual([strange.status, strange.code], refusalOf(text))
    else assert.equal(strange.status, 204)
    assert.equal((await open(address, 'task', isLong(text) ? '/acme' : `/acme/${text}`)).status, 204)
    const agent = inHeader(text)
    const signedIn = await ask('a sign-in', 'POST', '/api/auth/verify', { ...JSON_HEADERS, 'user-agent': `${agent} Chrome/1 Linux` }, { email: address, code: codeFor(address) })
    assert.equal(signedIn.status, 200)
    assert.match(signedIn.answer.onward ?? '', /^\/login\?open&app=task/)
    const headers = { ...JSON_HEADERS, cookie: signedIn.cookie }
    const list = await ask('the sessions', 'GET', '/api/auth/sessions', headers)
    assert.equal(list.answer.sessions?.length, 1)
    assert.ok([null, 'Chrome on Linux'].includes(list.answer.sessions?.[0]?.browser ?? null))
    const ended = await ask('the end of a session', 'DELETE', `/api/auth/sessions/${inPath(`x${text}`)}`, headers)
    assert.deepEqual([ended.status, ended.code], [404, 'not_found'])
    const other = await ask('the page of another account', 'GET', `/api/auth/session?account=${inPath(text)}`, headers)
    assert.deepEqual([other.status, other.code], [401, 'unauthenticated'])
    const unknown = await ask('an unknown session', 'GET', '/api/auth/session', { ...JSON_HEADERS, cookie: `${signedIn.cookie.split('=')[0]}=${agent}` })
    assert.deepEqual([unknown.status, unknown.code], [401, 'unauthenticated'])
  })
}

test('the same workspace name sent again is the same workspace, whatever characters it was sent with', async () => {
  for (const [sent, stored] of [['Nhóm \ud83d', 'Nhóm \ufffd'], ['Nhóm\0 một', 'Nhóm một'], ['Nhóm một'.normalize('NFD'), 'Nhóm một']] as const) {
    const { headers } = await testSignIn(app, platform, newAddress())
    const slug = `again-${people}`
    for (const status of [201, 200]) {
      const made = await ask('a workspace', 'POST', '/api/auth/workspace', headers, { name: sent, slug })
      assert.deepEqual([made.status, made.answer.workspace?.name], [status, stored])
    }
  }
})

test('a workspace name needs something that can be seen, and a name that has it keeps its joiners and direction marks', async () => {
  const { headers } = await testSignIn(app, platform, newAddress())
  assert.equal((await ask('a workspace', 'POST', '/api/auth/workspace', headers, { name: 'First', slug: `seen-${people}` })).status, 201)
  const rename = async (name: string) => {
    const { status, code, answer } = await ask('a new name', 'PATCH', '/api/auth/workspace', headers, { name })
    return status === 200 ? answer.workspace?.name : code
  }
  for (const unseen of ['', '\0', '\u200b', '\u200d\ufe0f', '\u202e\u202c', '\u2067 \u2069', '\u00ad', '\ufeff', '\u3164', '\u2800', '\u0007']) assert.equal(await rename(unseen), 'invalid_request')
  for (const seen of ['👩🏽‍💻', '❤️', '\u200fעברית\u200e', '\u2067עקד\u2069 A', 'می\u200cخواهم', '7', '-', '\ufffd']) assert.equal(await rename(seen), seen)
})

test('a sign-in opens the account of the address that received the code, in whatever letters the address was typed', async () => {
  const owner = await testSignIn(app, platform, 'kim@example.com')
  platform.clock.advance(120_000)
  assert.equal((await ask('a start', 'POST', '/api/auth/start', JSON_HEADERS, { email: '\u212aim@example.com' })).status, 204)
  const mail = platform.mail.sent.at(-1)
  assert.equal(mail?.to, 'kim@example.com')
  const signedIn = await ask('a sign-in', 'POST', '/api/auth/verify', JSON_HEADERS, { email: '\u212aim@example.com', code: codeFor('kim@example.com') })
  assert.deepEqual([signedIn.status, signedIn.answer.account], [200, { id: owner.accountId, email: 'kim@example.com' }])
})
