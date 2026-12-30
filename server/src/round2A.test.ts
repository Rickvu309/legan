import { appendFileSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { newId, startModules } from './platform/index.ts'
import { countAccount, eraseAccount, inThisOrder, testApp, untilWaiting } from './platform/testing/index.ts'
import { identity } from './modules/identity/index.ts'
import { workspace } from './modules/workspace/index.ts'
import { grants } from './modules/grants/index.ts'
import { createStore } from './modules/grants/store.ts'

const HOST = 'mcp.legan.test'
const OWN = `https://${HOST}/mcp`
const CB = 'http://127.0.0.1:8123/callback'
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR
const say = (name: string, value: unknown) => appendFileSync(`${process.env['REMOTE_OUT']}/round2-a.txt`, `${name} ${JSON.stringify(value)}\n`)
const sha = (v: string) => createHash('sha256').update(v).digest()
const ch = (v: string) => sha(v).toString('base64url')
const all = { level: 'act', projects: 'all', repositories: 'all' } as const

async function setup(t: TestContext) {
  const mods = [identity, workspace, grants]
  const { app, platform } = await testApp(mods, { mcp: { mode: 'on', host: HOST } } as never)
  t.after(() => platform.close())
  const handles = startModules(mods, platform)
  const store = createStore(platform)
  const raw = async (path: string, body: BodyInit | null, headers: Record<string, string> = {}, method = 'POST') => {
    const res = await app.request(path, { method, headers: { host: HOST, 'x-real-ip': randomBytes(8).toString('hex'), 'content-type': 'application/x-www-form-urlencoded', ...headers }, ...(method === 'GET' ? {} : { body, duplex: 'half' }) } as RequestInit)
    const text = await res.text()
    let json: any = text
    try { json = JSON.parse(text) } catch {}
    return { status: res.status, json, cache: res.headers.get('cache-control') }
  }
  const send = (path: string, f: Record<string, string>) => raw(path, new URLSearchParams(f).toString())
  const code = async (who = { workspace: newId('acct'), person: newId('acct') }, verifier = randomBytes(32).toString('base64url'), challenge = ch(verifier)) => {
    const id = await store.ask({ clientId: 'app-one', agent: 'S', redirectUri: CB, resource: OWN, level: 'act', state: null }, challenge)
    await store.openAsk(id, who)
    const a: any = await store.answerAsk(id, who, all)
    return { who, code: a.code as string, verifier, id }
  }
  const form = (c: { code: string; verifier: string }) => ({ grant_type: 'authorization_code', code: c.code, code_verifier: c.verifier, client_id: 'app-one', redirect_uri: CB })
  const exchange = (c: { code: string; verifier: string }) => send('/oauth/token', form(c))
  const refresh = (token: string) => send('/oauth/token', { grant_type: 'refresh_token', refresh_token: token, client_id: 'app-one' })
  const revoke = (token: string) => send('/oauth/revoke', { token })
  const connect = async () => { const c = await code(); const r = await exchange(c); return { ...c, access: r.json.access_token as string, refresh: r.json.refresh_token as string } }
  const works = async (a: string) => (await store.byAccess(a, OWN)) !== null
  const rows = async (sql: string, p: unknown[] = []) => (await platform.db.query(sql, p)).rows as any[]
  const state = async () => (await rows('select generation, ended_at is not null as ended from grants_grants order by id'))
  const errors = () => platform.logs.filter(l => l['level'] === 'error' || l['level'] === 'warn').map(l => JSON.stringify(l).slice(0, 400))
  return { app, platform, handles, store, raw, send, code, form, exchange, refresh, revoke, connect, works, rows, state, errors }
}
const brief = (r: { status: number; json: any }) => `${r.status} ${typeof r.json === 'object' ? JSON.stringify(r.json.error ?? Object.keys(r.json)) : r.json}`

test('siblings', async t => {
  const c = await setup(t)
  const a = await c.connect()
  const [x, y] = await inThisOrder(c.platform, tx => tx.query('select id from grants_grants for update'), [() => c.refresh(a.refresh), () => c.refresh(a.refresh)]) as any[]
  c.platform.clock.advance(55 * MIN)
  const x2 = await c.refresh(x.json.refresh_token)
  c.platform.clock.advance(59_999)
  const yAccessBefore = await c.works(y.json.access_token)
  c.platform.clock.advance(1)
  const yAccessAfter = await c.works(y.json.access_token)
  const y2 = await c.refresh(y.json.refresh_token)
  say('siblings-never-used-token', { x: brief(x), y: brief(y), x2: brief(x2), yAccessBefore, yAccessAfter, y2: brief(y2), state: await c.state(), xWorks: await c.works(x2.json.access_token) })
})

test('two old inside 60s', async t => {
  const c = await setup(t)
  const a = await c.connect()
  const b = await c.refresh(a.refresh)
  c.platform.clock.advance(1000)
  const d = await c.refresh(b.json.refresh_token)
  c.platform.clock.advance(1000)
  const late = await c.refresh(a.refresh)
  say('two-rotations-old-2s-after-replacement', { late: brief(late), state: await c.state(), newest: await c.works(d.json.access_token) })
})

test('lost answers', async t => {
  const c = await setup(t)
  for (const wait of [0, 59_999, 60_000]) {
    const a = await c.connect()
    await c.refresh(a.refresh)
    c.platform.clock.advance(wait)
    const again = await c.refresh(a.refresh)
    let next = null
    if (again.status === 200) { c.platform.clock.advance(HOUR); next = brief(await c.refresh(again.json.refresh_token)) }
    say('lost-refresh-answer', { wait, again: brief(again), next })
  }
  const lost = await c.code()
  await c.exchange(lost)
  say('lost-code-answer', { again: brief(await c.exchange(lost)), state: (await c.state()).at(-1) })
  const r = await c.connect()
  say('lost-revoke-answer', { first: brief(await c.revoke(r.refresh)), again: brief(await c.revoke(r.refresh)) })
  const e = await c.connect()
  c.platform.clock.advance(60 * DAY - 1)
  const e1 = await c.refresh(e.refresh)
  c.platform.clock.advance(1)
  say('retry-1ms-later-at-the-60-day-edge', { first: brief(e1), again: brief(await c.refresh(e.refresh)) })
})

test('storms', async t => {
  const c = await setup(t)
  const k = await c.code()
  const many = await Promise.all(Array.from({ length: 40 }, () => c.exchange(k)))
  say('code-x40', { ok: many.filter(r => r.status === 200).length, others: [...new Set(many.filter(r => r.status !== 200).map(brief))], state: await c.state(), tokens: (await c.rows('select count(*)::int n from grants_tokens'))[0].n })
  const a = await c.connect()
  const ref = await Promise.all(Array.from({ length: 40 }, () => c.refresh(a.refresh)))
  say('refresh-x40', { ok: ref.filter(r => r.status === 200).length, others: [...new Set(ref.filter(r => r.status !== 200).map(brief))], tokens: (await c.rows('select count(*)::int n from grants_tokens'))[0].n })
  const who = { workspace: newId('acct'), person: newId('acct') }, v = 'v'.repeat(43)
  const id = await c.store.ask({ clientId: 'app-one', agent: 'S', redirectUri: CB, resource: OWN, level: 'act', state: null }, ch(v))
  const others = Array.from({ length: 10 }, () => ({ workspace: newId('acct'), person: newId('acct') }))
  const opened = await Promise.all([who, ...others].map(w => c.store.openAsk(id, w)))
  const owner = [who, ...others][opened.findIndex(Boolean)]!
  const ans: any[] = await Promise.all(Array.from({ length: 15 }, () => c.store.answerAsk(id, owner, all)))
  say('ask-opened-by-11-answered-x15', { opened: opened.filter(Boolean).length, codes: ans.filter(x => x?.code).length, answered: ans.filter(x => x === 'answered').length })
})

test('erase in the middle', async t => {
  for (const kind of ['revoke', 'replay', 'refresh'] as const) {
    const c = await setup(t)
    const a = await c.connect()
    let other: Promise<any> | undefined
    const real = c.platform.db
    const db = { ...real, tx: (fn: any, limits: any) => real.tx(async tx => fn({ ...tx, query: async (sql: string, p: any) => {
      if (/delete from grants_grants/.test(sql) && !other) {
        other = kind === 'revoke' ? c.revoke(a.refresh) : kind === 'replay' ? c.exchange(a) : c.refresh(a.refresh)
        await untilWaiting(c.platform, 1)
      }
      return tx.query(sql, p)
    } }), limits) }
    const erased = await eraseAccount({ ...c.platform, db } as never, c.handles, a.who.workspace, { settleMs: 0, stopMs: 0 }).then(() => 'erased', (e: Error) => `ERASE FAILED: ${e.message}`)
    const said = brief(await other!)
    say(`erase-held-then-${kind}`, { erased, other: said, left: await c.rows('select ended_at is not null as ended from grants_grants'), tokens: (await c.rows('select count(*)::int n from grants_tokens'))[0].n, log: c.errors().map(l => l.slice(0, 300)) })
  }
})

test('ended between check and insert', async t => {
  for (const kind of ['revoke', 'replay', 'erase', 'sweep'] as const) {
    const c = await setup(t)
    const a = await c.connect()
    const real = c.platform.db
    let other: Promise<any> | undefined
    const db = { ...real, tx: (fn: any, limits: any) => real.tx(async tx => fn({ ...tx, query: async (sql: string, p: any) => {
      if (/insert into grants_tokens/.test(sql) && !other) {
        other = kind === 'revoke' ? c.revoke(a.refresh) : kind === 'replay' ? c.exchange(a) : kind === 'erase' ? eraseAccount(c.platform, c.handles, a.who.workspace, { settleMs: 0, stopMs: 0 }) : c.store.sweep()
        if (kind === 'sweep') await other
        else await untilWaiting(c.platform, 1)
      }
      return tx.query(sql, p)
    } }), limits) }
    const issued = await createStore({ ...c.platform, db } as never).refresh({ token: a.refresh, clientId: 'app-one' }, OWN)
    await other
    say(`end-in-the-middle-${kind}`, { issued: !!issued, works: issued && await c.works(issued.access), state: await c.state(), tokens: (await c.rows('select count(*)::int n from grants_tokens'))[0].n })
  }
})

test('forms', async t => {
  const c = await setup(t)
  const go = async (name: string, change: (f: Record<string, string>) => string | BodyInit, headers: Record<string, string> = {}, path = '/oauth/token') => {
    const k = await c.code()
    const r = await c.raw(path, change(c.form(k)), headers)
    say(`form ${name}`, { ...{ said: brief(r) }, cache: r.cache })
  }
  const q = (f: Record<string, string>) => new URLSearchParams(f).toString()
  await go('plain ok', q)
  await go('no redirect_uri (OAuth 2.1)', ({ redirect_uri: _, ...f }) => q(f))
  await go('redirect_uri empty', f => q({ ...f, redirect_uri: '' }))
  await go('redirect_uri wrong', f => q({ ...f, redirect_uri: CB + '/x' }))
  await go('resource empty and given', f => `${q(f)}&resource=&resource=${encodeURIComponent(OWN)}`)
  await go('resource empty', f => `${q(f)}&resource=`)
  await go('resource twice same', f => `${q(f)}&resource=${encodeURIComponent(OWN)}&resource=${encodeURIComponent(OWN)}`)
  await go('unknown param twice', f => `${q(f)}&x=1&x=2`)
  await go('client_id twice', f => `${q(f)}&client_id=app-one`)
  await go('scope extra', f => `${q(f)}&scope=a`)
  await go('verifier 42', f => q({ ...f, code_verifier: 'a'.repeat(42) }))
  await go('verifier nonascii', f => q({ ...f, code_verifier: 'é'.repeat(50) }))
  await go('code NUL', f => q({ ...f, code: '\0\0' }))
  await go('code 50KB nonascii', f => q({ ...f, code: '語'.repeat(5000) }))
  await go('bad percent', f => `${q(f)}&y=%ff%fe%zz`)
  await go('body 70KB', f => q({ ...f, pad: 'x'.repeat(70_000) }))
  await go('body 70KB said', f => q({ ...f, pad: 'x'.repeat(70_000) }), { 'content-length': '70200' })
  await go('body breaks off', () => new ReadableStream({ pull(k) { k.error(new Error('cut off')) } }) as never)
  await go('json', f => JSON.stringify(f), { 'content-type': 'application/json' })
  await go('no type', q, { 'content-type': '' })
  await go('multipart', q, { 'content-type': 'multipart/form-data; boundary=x' })
  await go('basic header, no client_id', ({ client_id: _, ...f }) => q(f), { authorization: `Basic ${Buffer.from('app-one:').toString('base64')}` })
  await go('grant type other case', f => q({ ...f, grant_type: 'Authorization_Code' }))
  await go('resource userinfo', f => q({ ...f, resource: `https://a:b@${HOST}/mcp` }))
  await go('resource fragment', f => q({ ...f, resource: `${OWN}#x` }))
  await go('resource dots', f => q({ ...f, resource: `https://${HOST}/x/../mcp` }))
  const k = await c.code()
  say('form in query only', brief(await c.raw(`/oauth/token?${q(c.form(k))}`, '')))
  say('get', brief(await c.raw(`/oauth/token?${q(c.form(k))}`, null, {}, 'GET')))
  const a = await c.connect()
  say('revoke twice param', { said: brief(await c.raw('/oauth/revoke', `token=${a.refresh}&token=${a.refresh}`)), stillWorks: await c.works(a.access) })
  say('revoke unknown repeated param', { said: brief(await c.raw('/oauth/revoke', `token=${a.refresh}&x=1&x=2`)), stillWorks: await c.works(a.access) })
  say('revoke json', { said: brief(await c.raw('/oauth/revoke', JSON.stringify({ token: a.refresh }), { 'content-type': 'application/json' })), stillWorks: await c.works(a.access) })
  say('revoke 70KB', { said: brief(await c.raw('/oauth/revoke', `token=${a.refresh}&p=${'x'.repeat(70_000)}`)), stillWorks: await c.works(a.access) })
  say('revoke by other app', { said: brief(await c.send('/oauth/revoke', { token: a.refresh, client_id: 'app-two' })), stillWorks: await c.works(a.access) })
  const secrets = [a.access, a.refresh, a.code, a.verifier, k.code, k.verifier]
  const logged = JSON.stringify(c.platform.logs)
  say('secrets in logs', secrets.filter(s => logged.includes(s)).length)
})

test('challenges', async t => {
  const c = await setup(t)
  const tryOne = async (name: string, challenge: string, verifier: string) => {
    const r = await c.code(undefined, verifier, challenge).then(k => c.exchange(k)).then(brief, (e: Error) => `THROWS ${e.message.slice(0, 90)}`)
    say(`challenge ${name}`, r)
  }
  const v = 'Ab9-'.repeat(12)
  await tryOne('S256', ch(v), v)
  await tryOne('plain 43', 'p'.repeat(43), 'p'.repeat(43))
  await tryOne('plain 48', v, v)
  await tryOne('empty', '', v)
  await tryOne('with = and spaces', `${ch(v).slice(0, 10)} \n${ch(v).slice(10)}=`, v)
  await tryOne('junk after =', `${ch(v)}=zzzz`, v)
})

test('left behind', async t => {
  const c = await setup(t)
  const a = await c.connect()
  const who2 = await c.connect()
  await c.revoke(a.refresh)
  c.platform.clock.advance(400 * DAY)
  await c.store.sweep()
  say('after 400 days and a sweep', { state: await c.state(), codes: (await c.rows('select count(*)::int n from grants_codes'))[0].n, tokens: (await c.rows('select count(*)::int n from grants_tokens'))[0].n, usedAt: await c.rows('select used_at from grants_grants') })
  say('rows found when the person (not the workspace) is erased', await countAccount(c.platform, c.handles, who2.who.person as never))
})
