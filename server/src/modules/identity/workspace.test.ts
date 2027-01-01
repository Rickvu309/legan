import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Hono } from 'hono'
import type { AccountId, Env, Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, TEST_TASK_ORIGIN, testApp } from '../../platform/testing/index.ts'
import rules from './address.json' with { type: 'json' }
import { identity, testSignIn, type Account } from './index.ts'

const seen: { account: Account | null; byEmail: Account | null }[] = []
const filled: string[] = []
let fillFails = false
const reader: Module = {
  name: 'reader',
  migrations: NO_MIGRATIONS,
  start: (_platform, use) => {
    const handle = use(identity)
    handle.onWorkspaceCreated(async (_tx, accountId) => {
      if (fillFails) throw new Error('the workspace could not be filled')
      filled.push(accountId)
    })
    return {
      routes(app) {
        app.get('/reader/:id', async c => {
          const account = await handle.account(c.req.param('id') as AccountId)
          const byEmail = account ? await handle.accountByEmail(account.email) : null
          seen.push({ account, byEmail })
          return c.json({ ok: true })
        })
      },
    }
  },
}

const { app, platform } = await testApp([identity, reader])
test.after(() => platform.close())

type Answer = { account: { id: string; email: string }; workspace: { slug: string; name: string } | null }
type Refusal = { error: { code: string; message: string; suggestion?: string | null } }

let counter = 0
const signIn = (email = `person-${++counter}-${Date.now()}@legan.test`) => testSignIn(app, platform, email)
const send = (target: Hono<Env>, method: string, headers: Record<string, string>, body: unknown) =>
  target.request('/api/auth/workspace', { method, headers, body: JSON.stringify(body) })
const create = (headers: Record<string, string>, body: unknown) => send(app, 'POST', headers, body)
const change = (headers: Record<string, string>, body: unknown) => send(app, 'PATCH', headers, body)
const session = async (headers: Record<string, string>) => (await (await app.request('/api/auth/session', { headers })).json()) as Answer

test('a new account has no workspace until it names one, in both the verify answer and the session', async () => {
  const email = `fresh-${Date.now()}@legan.test`
  const started = await app.request('/api/auth/start', { method: 'POST', headers: { origin: platform.config.siteOrigin, 'content-type': 'application/json' }, body: JSON.stringify({ email }) })
  assert.equal(started.status, 204)
  const code = platform.mail.sent.findLast(m => m.to === email)?.text.match(/^(\d{6})$/m)?.[1]
  const verified = await app.request('/api/auth/verify', { method: 'POST', headers: { origin: platform.config.siteOrigin, 'content-type': 'application/json' }, body: JSON.stringify({ email, code }) })
  const answer = (await verified.json()) as Answer
  assert.deepEqual(Object.keys(answer), ['account', 'workspace'])
  assert.equal(answer.workspace, null)
  assert.equal(answer.account.email, email)
  const cookie = (verified.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
  const headers = { origin: platform.config.siteOrigin, 'content-type': 'application/json', cookie }
  assert.deepEqual(await session(headers), { account: answer.account, workspace: null })

  const made = await create(headers, { name: 'Phòng khám Đức Hạnh' })
  assert.equal(made.status, 201)
  assert.deepEqual(await made.json(), { account: answer.account, workspace: { slug: 'phong-kham-duc-hanh', name: 'Phòng khám Đức Hạnh' } })
  assert.deepEqual((await session(headers)).workspace, { slug: 'phong-kham-duc-hanh', name: 'Phòng khám Đức Hạnh' })

  platform.clock.advance(61_000)
  const again = await testSignIn(app, platform, email)
  assert.deepEqual((await session(again.headers)).workspace, { slug: 'phong-kham-duc-hanh', name: 'Phòng khám Đức Hạnh' })
})

test('the slug made from a name follows the shared rule for every vector', async () => {
  for (const [name, email, expected] of rules.vectors as [string, string, string][]) {
    if (!name.trim()) continue
    const person = await signIn(`v${++counter}@${email.split('@')[1]}`)
    const res = await create(person.headers, { name })
    const body = (await res.json()) as Answer & Refusal
    if (rules.reserved.includes(expected)) {
      assert.equal(res.status, 400, name)
      assert.equal(body.error.code, 'slug_reserved')
      assert.equal(body.error.suggestion, expected + '-2')
      continue
    }
    if (res.status === 409) {
      assert.equal(body.error.code, 'slug_taken', name)
      assert.match(body.error.suggestion ?? '', new RegExp(`^${expected.slice(0, 29).replace(/-+$/, '')}-\\d+$`))
      continue
    }
    assert.equal(res.status, 201, `${name}: ${JSON.stringify(body)}`)
    assert.equal(body.workspace?.slug, expected, name)
  }
})

test('a blank or very long name is refused, and a name falls back to the email domain only when it has no letters', async () => {
  const person = await signIn(`x${++counter}@saigon-dental.vn`)
  for (const name of ['', '   ', 'n'.repeat(65)]) {
    const res = await create(person.headers, { name })
    assert.equal(res.status, 400)
    assert.equal(((await res.json()) as Refusal).error.code, 'invalid_request')
  }
  const res = await create(person.headers, { name: '株式会社' })
  assert.equal(res.status, 201)
  assert.equal(((await res.json()) as Answer).workspace?.slug, 'saigon-dental')
})

test('a malformed or reserved slug is refused by name, with a suggestion', async () => {
  const person = await signIn()
  const cases: [string, number, string, string | null][] = [
    ['zq', 400, 'slug_invalid', 'zq-workspace'],
    ['Has Space', 400, 'slug_invalid', 'has-space'],
    ['-qrs', 400, 'slug_invalid', 'qrs'],
    ['qrs-', 400, 'slug_invalid', 'qrs'],
    ['q.r.s', 400, 'slug_invalid', 'q-r-s'],
    ['x'.repeat(33), 400, 'slug_invalid', 'x'.repeat(32)],
    ['___', 400, 'slug_invalid', null],
    ['login', 400, 'slug_reserved', 'login-2'],
    ['API', 400, 'slug_reserved', 'api-2'],
    ['assets', 400, 'slug_reserved', 'assets-2'],
  ]
  for (const [slug, status, code, suggestion] of cases) {
    const res = await create(person.headers, { name: 'Anything', slug })
    const body = (await res.json()) as Refusal
    assert.equal(res.status, status, slug)
    assert.equal(body.error.code, code, slug)
    assert.equal(body.error.suggestion, suggestion, slug)
    assert.ok(body.error.message.length > 10)
  }
  assert.equal((await session(person.headers)).workspace, null)
})

test('a taken slug is refused with the next free number, never picked silently', async () => {
  const first = await signIn()
  assert.equal((await create(first.headers, { name: 'Acme Law' })).status, 201)
  const second = await signIn()
  const refused = await create(second.headers, { name: 'Acme  Law' })
  assert.equal(refused.status, 409)
  const body = (await refused.json()) as Refusal
  assert.equal(body.error.code, 'slug_taken')
  assert.equal(body.error.suggestion, 'acme-law-2')
  assert.equal(body.error.message, 'legan.test/acme-law is taken. Try legan.test/acme-law-2.')
  assert.equal(JSON.stringify(body).includes(first.accountId), false)
  assert.equal((await session(second.headers)).workspace, null)

  const third = await signIn()
  assert.equal((await create(second.headers, { name: 'Acme Law', slug: 'acme-law-2' })).status, 201)
  assert.equal(((await (await create(third.headers, { name: 'Acme Law' })).json()) as Refusal).error.suggestion, 'acme-law-3')
})

test('a new address keeps the words of a name apart, and an address made before still resolves and still counts as taken', async () => {
  const earlier = await signIn()
  assert.equal((await create(earlier.headers, { name: 'Harbor Roast Co', slug: 'harborroastco' })).status, 201)
  assert.deepEqual((await session(earlier.headers)).workspace, { slug: 'harborroastco', name: 'Harbor Roast Co' })

  const first = await signIn()
  const made = await create(first.headers, { name: 'Harbor Roast Co' })
  assert.equal(made.status, 201)
  assert.deepEqual(((await made.json()) as Answer).workspace, { slug: 'harbor-roast-co', name: 'Harbor Roast Co' })
  assert.deepEqual((await session(earlier.headers)).workspace, { slug: 'harborroastco', name: 'Harbor Roast Co' })

  const second = await signIn()
  const refused = await create(second.headers, { name: 'Harbor  Roast, Co!' })
  assert.equal(refused.status, 409)
  const body = (await refused.json()) as Refusal
  assert.deepEqual([body.error.code, body.error.suggestion], ['slug_taken', 'harbor-roast-co-2'])
  assert.equal(body.error.message, 'legan.test/harbor-roast-co is taken. Try legan.test/harbor-roast-co-2.')
  const squat = await create(second.headers, { name: 'Harbor Roast Co', slug: 'harborroastco' })
  assert.equal(((await squat.json()) as Refusal).error.code, 'slug_taken')
  assert.equal((await create(second.headers, { name: 'Harbor Roast Co', slug: 'harbor-roast-co-2' })).status, 201)
  assert.deepEqual(await holders(['harborroastco', 'harbor-roast-co', 'harbor-roast-co-2']), ['harbor-roast-co', 'harbor-roast-co-2', 'harborroastco'])
})

test('a suggested address puts a hyphen before its number, for every shared clash', async () => {
  for (const [name, suggestions] of rules.clashes as [string, string[]][]) {
    assert.equal((await create((await signIn()).headers, { name })).status, 201, name)
    for (const expected of suggestions) {
      const person = await signIn()
      const refused = await create(person.headers, { name })
      assert.equal(refused.status, 409, name)
      const body = (await refused.json()) as Refusal
      assert.equal(body.error.suggestion, expected, name)
      assert.equal((await create(person.headers, { name, slug: expected })).status, 201, expected)
    }
  }
})

test('an address stored with a number and no hyphen still resolves and still counts as taken', async () => {
  const earlier = await signIn()
  assert.equal((await create(earlier.headers, { name: 'Ironbark', slug: 'ironbark2' })).status, 201)
  assert.deepEqual((await session(earlier.headers)).workspace, { slug: 'ironbark2', name: 'Ironbark' })
  const later = await signIn()
  const squat = await create(later.headers, { name: 'Ironbark', slug: 'ironbark2' })
  assert.equal(squat.status, 409)
  assert.equal(((await squat.json()) as Refusal).error.suggestion, 'ironbark2-2')
  assert.equal((await create(later.headers, { name: 'Ironbark' })).status, 201)
  assert.deepEqual((await session(later.headers)).workspace, { slug: 'ironbark', name: 'Ironbark' })
})

test('two sign-ups racing for one slug end with one workspace and one "taken" answer', async () => {
  for (let round = 0; round < 5; round++) {
    const people = await Promise.all([signIn(), signIn(), signIn()])
    const answers = await Promise.all(people.map(p => create(p.headers, { name: `Race ${round}` })))
    const statuses = answers.map(a => a.status).toSorted()
    assert.deepEqual(statuses, [201, 409, 409])
    const codes = await Promise.all(answers.filter(a => a.status === 409).map(async a => ((await a.json()) as Refusal).error.code))
    assert.deepEqual(codes, ['slug_taken', 'slug_taken'])
  }
})

test('creating twice with the same name answers the same workspace, and a different one is refused', async () => {
  const person = await signIn()
  const first = await create(person.headers, { name: 'Twice' })
  assert.equal(first.status, 201)
  const again = await create(person.headers, { name: 'Twice' })
  assert.equal(again.status, 200)
  const created = await first.json() as Answer
  assert.deepEqual(await again.json(), created)
  assert.deepEqual(await session(person.headers), { ...created, factory: true })
  const other = await create(person.headers, { name: 'Something else' })
  assert.equal(other.status, 409)
  assert.equal(((await other.json()) as Refusal).error.code, 'workspace_exists')
})

test('changing the slug keeps the old one for its owner and never gives it to anyone else', async () => {
  const owner = await signIn()
  assert.equal((await change(owner.headers, { name: 'Early' })).status, 409)
  await create(owner.headers, { name: 'Old Name' })

  const renamed = await change(owner.headers, { name: 'New Name' })
  assert.equal(renamed.status, 200)
  assert.deepEqual(((await renamed.json()) as Answer).workspace, { slug: 'old-name', name: 'New Name' })

  const moved = await change(owner.headers, { slug: 'new-name' })
  assert.equal(moved.status, 200)
  assert.deepEqual((await session(owner.headers)).workspace, { slug: 'new-name', name: 'New Name' })

  const other = await signIn()
  const squat = await create(other.headers, { name: 'Old Name' })
  assert.equal(squat.status, 409)
  assert.equal(((await squat.json()) as Refusal).error.code, 'slug_taken')
  await create(other.headers, { name: 'Other', slug: 'other-place' })
  const squatLater = await change(other.headers, { slug: 'old-name' })
  assert.equal(squatLater.status, 409)
  const takeCurrent = await change(other.headers, { slug: 'new-name' })
  assert.equal(takeCurrent.status, 409)
  assert.equal(((await change(other.headers, { slug: 'login' })).status), 400)
  assert.equal(((await change(other.headers, { slug: 'no' })).status), 400)
  assert.equal(((await change(other.headers, {})).status), 400)

  const back = await change(owner.headers, { slug: 'old-name' })
  assert.equal(back.status, 200)
  assert.equal((await session(owner.headers)).workspace?.slug, 'old-name')
  assert.equal((await change(owner.headers, { slug: 'old-name' })).status, 200)
})

test('the workspace routes need a session and a browser origin', async () => {
  const person = await signIn()
  const { cookie: _cookie, ...anonymous } = person.headers
  assert.equal((await create(anonymous, { name: 'Nope' })).status, 401)
  assert.equal((await change(anonymous, { name: 'Nope' })).status, 401)
  const { origin: _origin, ...foreign } = person.headers
  assert.equal((await create({ ...foreign, origin: 'https://evil.example' }, { name: 'Nope' })).status, 403)
  assert.equal((await session(person.headers)).workspace, null)
})

test('the identity handle gives other modules the account with its own workspace only', async () => {
  const a = await signIn()
  const b = await signIn()
  await create(a.headers, { name: 'Alpha Clinic' })
  seen.length = 0
  await app.request(`/api/reader/${a.accountId}`)
  await app.request(`/api/reader/${b.accountId}`)
  await app.request(`/api/reader/acct_missing`)
  assert.deepEqual(seen[0]?.account?.workspace, { slug: 'alpha-clinic', name: 'Alpha Clinic' })
  assert.deepEqual(seen[0]?.byEmail, seen[0]?.account)
  assert.equal(seen[1]?.account?.workspace, null)
  assert.equal(seen[2]?.account, null)
  assert.deepEqual((await session(b.headers)).workspace, null)
})

const migrations = new URL('./migrations/', import.meta.url)
const releaseReserved = readFileSync(new URL('003_reserved_addresses.sql', migrations), 'utf8')
const releaseFactory = readFileSync(new URL('004_factory_addresses.sql', migrations), 'utf8')
const releaseTask = readFileSync(new URL('005_task_addresses.sql', migrations), 'utf8')
const releaseProducts = readFileSync(new URL('010_product_addresses.sql', migrations), 'utf8')
const holders = async (slugs: string[]) =>
  (await platform.db.query<{ slug: string }>(`select slug from identity_slugs where slug = any($1) order by slug`, [slugs])).rows.map(row => row.slug)

test('a workspace that already uses a factory address moves to a free one and keeps its name, twice over', async () => {
  const held = await signIn()
  const neighbour = await signIn()
  assert.equal((await create(held.headers, { name: 'Held Orders' })).status, 201)
  assert.equal((await create(neighbour.headers, { name: 'Order Two', slug: 'work-order2' })).status, 201)
  await platform.db.query(`update identity_workspaces set slug = 'work-order' where account_id = $1`, [held.accountId])
  await platform.db.query(`insert into identity_slugs (slug, account_id, created_at) values ('work-order', $1, now())`, [held.accountId])

  await platform.db.query(releaseFactory)
  await platform.db.query(releaseFactory)

  assert.deepEqual((await session(held.headers)).workspace, { slug: 'work-order3', name: 'Held Orders' })
  assert.deepEqual((await session(neighbour.headers)).workspace, { slug: 'work-order2', name: 'Order Two' })
  assert.deepEqual(await holders(['work-order', 'work-order3']), ['work-order3'])
  for (const slug of ['requirement', 'blueprint', 'work-order']) assert.equal((await change(held.headers, { slug })).status, 400, slug)
})

test('a workspace named factory, kept, task or tasks keeps its account, name and work and moves to a free address, twice over', async () => {
  const held = { factory: await signIn(), kept: await signIn(), task: await signIn(), tasks: await signIn() }
  for (const [slug, person] of Object.entries(held)) {
    assert.equal((await create(person.headers, { name: `Held ${slug}` })).status, 201)
    await platform.db.query(`update identity_workspaces set slug = $2 where account_id = $1`, [person.accountId, slug])
    await platform.db.query(`insert into identity_slugs (slug, account_id, created_at) values ($2, $1, now())`, [person.accountId, slug])
  }

  await platform.db.query(releaseTask)
  await platform.db.query(releaseTask)

  for (const [slug, person] of Object.entries(held)) {
    const answer = await session(person.headers)
    assert.deepEqual([answer.account.id, answer.workspace], [person.accountId, { slug: `${slug}2`, name: `Held ${slug}` }])
    assert.equal((await change(person.headers, { slug })).status, 400, slug)
  }
  assert.deepEqual(await holders(['factory', 'kept', 'task', 'tasks']), [])
})

test('office, router, bot and lab are refused at sign-up and on a rename', async () => {
  const settled = await signIn()
  assert.equal((await create(settled.headers, { name: 'Settled Co' })).status, 201)
  for (const slug of ['office', 'router', 'bot', 'lab']) {
    const person = await signIn()
    for (const res of [await create(person.headers, { name: slug }), await create(person.headers, { name: 'Free Name', slug }), await change(settled.headers, { slug })]) {
      const body = (await res.json()) as Refusal
      assert.deepEqual([res.status, body.error?.code, body.error?.suggestion], [400, 'slug_reserved', `${slug}-2`], slug)
    }
    assert.equal((await session(person.headers)).workspace, null)
  }
  assert.equal((await session(settled.headers)).workspace?.slug, 'settled-co')
})

test('a workspace named office, router, bot or lab moves to a free address and keeps its account and name, twice over', async () => {
  const held = { office: await signIn(), router: await signIn(), bot: await signIn(), lab: await signIn() }
  for (const [slug, person] of Object.entries(held)) {
    assert.equal((await create(person.headers, { name: `Held ${slug}` })).status, 201)
    await platform.db.query(`update identity_workspaces set slug = $2 where account_id = $1`, [person.accountId, slug])
    await platform.db.query(`insert into identity_slugs (slug, account_id, created_at) values ($2, $1, now())`, [person.accountId, slug])
  }

  await platform.db.query(releaseProducts)
  await platform.db.query(releaseProducts)

  for (const [slug, person] of Object.entries(held)) {
    const answer = await session(person.headers)
    assert.deepEqual([answer.account.id, answer.workspace], [person.accountId, { slug: `${slug}2`, name: `Held ${slug}` }])
  }
  assert.deepEqual(await holders(['office', 'router', 'bot', 'lab']), [])
})

test('a refused name shows the address the page is open on', async t => {
  const two = await testApp([identity], { taskOrigin: TEST_TASK_ORIGIN })
  t.after(() => two.platform.close())
  const { headers } = await testSignIn(two.app, two.platform)
  for (const origin of [two.platform.config.siteOrigin, TEST_TASK_ORIGIN]) {
    const { host } = new URL(origin)
    const refused = (await (await send(two.app, 'POST', { ...headers, origin }, { name: 'Login' })).json()) as Refusal
    assert.equal(refused.error.message, `${host}/login is reserved. Try ${host}/login-2.`)
  }
})

test('a first workspace named like a page is refused as reserved, with a free suggestion that works', async () => {
  for (const [name, expected] of [['Settings', 'settings-2'], ['Inbox', 'inbox-2'], ['Design', 'design-2']] as const) {
    const person = await signIn()
    const res = await create(person.headers, { name })
    const body = (await res.json()) as Refusal
    assert.equal(res.status, 400, name)
    assert.equal(body.error.code, 'slug_reserved', name)
    assert.equal(body.error.suggestion, expected, name)
    assert.equal(body.error.message, `legan.test/${name.toLowerCase()} is reserved. Try legan.test/${expected}.`)
    assert.ok(!rules.reserved.includes(expected))
    assert.equal((await session(person.headers)).workspace, null)
    assert.equal((await create(person.headers, { name, slug: expected })).status, 201, name)
  }
})

test('a rename to a reserved address is refused like a taken one, and a normal rename still works', async () => {
  const person = await signIn()
  assert.equal((await create(person.headers, { name: 'Renamer Co' })).status, 201)
  for (const slug of ['settings', 'issues', 'team', 'www']) {
    const res = await change(person.headers, { slug })
    const body = (await res.json()) as Refusal
    assert.equal(res.status, 400, slug)
    assert.equal(body.error.code, 'slug_reserved', slug)
    assert.match(body.error.suggestion ?? '', new RegExp(`^${slug}-\\d+$`))
    assert.ok(!rules.reserved.includes(body.error.suggestion ?? ''))
  }
  assert.equal((await session(person.headers)).workspace?.slug, 'renamer-co')
  assert.equal((await change(person.headers, { slug: 'renamer-two' })).status, 200)
  assert.equal((await session(person.headers)).workspace?.slug, 'renamer-two')
})

test('the release migration frees old reserved addresses and moves a workspace off a reserved one, twice over', async () => {
  const current = await signIn()
  const old = await signIn()
  const neighbour = await signIn()
  assert.equal((await create(current.headers, { name: 'Held Library' })).status, 201)
  assert.equal((await create(old.headers, { name: 'Held Reviews' })).status, 201)
  assert.equal((await create(neighbour.headers, { name: 'Library Two', slug: 'library2' })).status, 201)
  await platform.db.query(`update identity_workspaces set slug = 'library' where account_id = $1`, [current.accountId])
  await platform.db.query(`insert into identity_slugs (slug, account_id, created_at) values ('library', $1, now()), ('reviews', $2, now())`, [current.accountId, old.accountId])
  assert.deepEqual(await holders(['library', 'reviews']), ['library', 'reviews'])

  await platform.db.query(releaseReserved)
  await platform.db.query(releaseReserved)

  assert.deepEqual(await holders(['library', 'reviews']), [])
  assert.deepEqual((await session(current.headers)).workspace, { slug: 'library3', name: 'Held Library' })
  assert.deepEqual((await session(old.headers)).workspace, { slug: 'held-reviews', name: 'Held Reviews' })
  assert.deepEqual((await session(neighbour.headers)).workspace, { slug: 'library2', name: 'Library Two' })
  assert.deepEqual(await holders(['held-library', 'library3']), ['held-library', 'library3'])

  const back = await change(old.headers, { slug: 'reviews' })
  assert.equal(back.status, 400)
  assert.equal(((await back.json()) as Refusal).error.code, 'slug_reserved')
  const stranger = await signIn()
  const refused = await create(stranger.headers, { name: 'Library' })
  const suggestion = ((await refused.json()) as Refusal).error.suggestion ?? ''
  assert.equal(suggestion, 'library-2')
  assert.equal((await create(stranger.headers, { name: 'Library', slug: suggestion })).status, 201)
  assert.equal((await change(current.headers, { slug: 'held-library' })).status, 200)
})

test('every reserved word is released by an identity migration, so adding a word means adding a migration', () => {
  const released = new Set<string>()
  for (const file of readdirSync(migrations).toSorted()) {
    const sql = readFileSync(new URL(file, migrations), 'utf8')
    for (const call of sql.matchAll(/select identity_release_reserved\(array\[([^\]]*)\]\)/g)) {
      for (const word of call[1]?.matchAll(/'([^']+)'/g) ?? []) released.add(word[1] ?? '')
    }
  }
  const missing = rules.reserved.filter(word => !released.has(word))
  assert.deepEqual(missing, [], `add server/src/modules/identity/migrations/NNN_reserve_<word>.sql with select identity_release_reserved(array[${missing.map(w => `'${w}'`).join(', ')}]);`)
})

test('a new workspace is filled once, when it is made, and never when it is opened, repeated or changed', async () => {
  const person = await signIn()
  const times = () => filled.filter(id => id === person.accountId).length
  const name = `Filled ${Date.now()}`
  assert.equal(times(), 0)
  assert.equal((await create(person.headers, { name })).status, 201)
  assert.equal(times(), 1)
  assert.equal((await create(person.headers, { name })).status, 200)
  assert.equal((await change(person.headers, { name: `${name} again` })).status, 200)
  await session(person.headers)
  assert.equal(times(), 1)
})

test('a workspace that could not be filled is not made, and the next try makes it', async () => {
  const person = await signIn()
  const name = `Unfilled ${Date.now()}`
  fillFails = true
  try {
    assert.equal((await create(person.headers, { name })).status, 500)
  } finally {
    fillFails = false
  }
  assert.equal((await session(person.headers)).workspace, null)
  assert.equal((await create(person.headers, { name })).status, 201)
  assert.equal(filled.filter(id => id === person.accountId).length, 1)
})
