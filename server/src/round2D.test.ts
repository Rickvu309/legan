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
const say = (name: string, value: unknown) => appendFileSync(`${process.env['REMOTE_OUT']}/round2-d.txt`, `${name} ${JSON.stringify(value)}\n`)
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


test('chain', async t => {
  const old = (await import('./modules/grantsold/store.ts' as string)).createStore
  for (const [rule, make] of [['old', old], ['new', createStore]] as const) {
    const plans: Record<string, number[]> = { 'never steals': [], '30s after the app': [30], '59s after': [59], '61s after': [61], '30s before': [-30], '61s before': [-61], 'every 50s blind': Array.from({ length: 66 }, (_, i) => -3300 + i * 50 + 5), 'every 10min blind': [-3000, -2400, -1800, -1200, -600, -5] }
    for (const [name, offsets] of Object.entries(plans)) {
      const c = await setup(t)
      const store = make(c.platform)
      const a = await c.connect()
      const use = (token: string) => store.refresh({ token, clientId: 'app-one' }, OWN)
      let app = (await use(a.refresh))!.refresh
      let thief = (await use(a.refresh))!.refresh
      let cycles = 0, by = 'nobody'
      const events = [...offsets.map(at => ({ at, who: 'thief' })), { at: 0, who: 'app' }].toSorted((x, y) => x.at - y.at)
      let clock = -3300
      outer: for (; cycles < 60; cycles++) {
        for (const { at, who } of events) {
          c.platform.clock.advance((at - clock) * 1000); clock = at
          const got = await use(who === 'app' ? app : thief)
          if (!got) { by = who; break outer }
          if (who === 'app') app = got.refresh
          else thief = got.refresh
        }
        clock -= 3300
      }
      say(`chain ${rule}: thief ${name}`, { cyclesAlive: cycles, endedByUseOf: by, state: (await c.state())[0] })
    }
  }
})
test('mixed old and new at once', async t => {
  const c = await setup(t)
  const a = await c.connect()
  const b = await c.refresh(a.refresh)
  const all40 = await Promise.all(Array.from({ length: 40 }, (_, i) => c.refresh(i % 2 ? a.refresh : b.json.refresh_token)))
  const got = all40.filter(r => r.status === 200)
  say('g1 and g2 x20 each at once', { ok: got.length, others: [...new Set(all40.filter(r => r.status !== 200).map(brief))], state: await c.state(), unreplaced: await c.rows('select generation, kind, replaced_at is null as live, count(*)::int n from grants_tokens group by 1,2,3 order by 1,2,3') })
  const access = await Promise.all(got.map(r => c.works(r.json.access_token)))
  say('all their access tokens hold', access.every(Boolean))
  const next = await Promise.all(got.map(r => c.refresh(r.json.refresh_token)))
  say('all 40 pairs refresh again at once', { ok: next.filter(r => r.status === 200).length, state: await c.state() })
})
test('clock back', async t => {
  for (const back of [1000, 6 * HOUR]) {
    const c = await setup(t)
    const a = await c.connect()
    await c.refresh(a.refresh)
    c.platform.clock.advance(-back)
    const out: Record<string, unknown> = {}
    out['at once'] = brief(await c.refresh(a.refresh))
    c.platform.clock.advance(back + 59_999)
    out['59.999s after the replacement by the clock'] = brief(await c.refresh(a.refresh))
    c.platform.clock.advance(1)
    out['60s'] = brief(await c.refresh(a.refresh))
    const b = await c.connect()
    const r1 = await c.refresh(b.refresh)
    c.platform.clock.advance(-back)
    const r2 = await c.refresh(r1.json.refresh_token)
    c.platform.clock.advance(MIN)
    out['token replaced by the clock that went back, 60s later'] = brief(await c.refresh(r1.json.refresh_token))
    out['its follower after that'] = brief(await c.refresh(r2.json.refresh_token))
    say(`clock back ${back}ms`, out)
  }
})
test('many connections', async t => {
  const c = await setup(t)
  for (const n of [1, 3000]) {
    const a = await c.connect(), b = await c.connect()
    const w = a.who.workspace
    await c.platform.db.query("update grants_grants set account_id = $1 where account_id = $2", [w, b.who.workspace])
    await c.platform.db.query("update grants_tokens set account_id = $1 where account_id = $2", [w, b.who.workspace])
    await c.platform.db.query("update grants_codes set account_id = $1 where account_id = $2", [w, b.who.workspace])
    await c.platform.db.query("insert into grants_grants select 'grant_x' || i, account_id, person_id, client_id, agent, resource, level, projects, repositories, 1, created_at, connected_at, rotated_at, used_at, ended_at from grants_grants, generate_series(1, $2::int) i where account_id = $1 and id = (select min(id) from grants_grants where account_id = $1)", [w, n])
    await c.platform.db.query("insert into grants_tokens (token_hash, grant_id, account_id, kind, generation, expires_at) select sha256(('many' || i || '-' || k)::bytea), 'grant_x' || i, $1, 'refresh', 1, $3 from generate_series(1, $2::int) i, generate_series(1, 5) k", [w, n, new Date(c.platform.clock.now().getTime() + DAY)])
    const s = performance.now()
    const erasing = eraseAccount(c.platform, c.handles, w, { settleMs: 0, stopMs: 0 }).then(() => `erased in ${Math.round(performance.now() - s)} ms`, (e: Error) => `ERASE FAILED ${e.message}`)
    const others = Promise.all([...Array.from({ length: 15 }, (_, i) => c.revoke(`many${i * 7 + 1}-1`)), ...Array.from({ length: 15 }, (_, i) => c.refresh(`many${i * 11 + 2}-2`)), c.exchange(a), c.revoke(b.refresh), c.store.sweep().then(() => ({ status: 200, json: { error: 'swept' } }))])
    const said: Record<string, number> = {}
    for (const r of await others) said[brief(r as never)] = (said[brief(r as never)] ?? 0) + 1
    say(`erase with ${n + 2} connections`, { erase: await erasing, said, left: (await c.rows('select (select count(*) from grants_grants where account_id = $1)::int g, (select count(*) from grants_tokens where account_id = $1)::int t', [w]))[0], slow: c.errors().filter(l => /deadlock|failed/.test(l)).length })
  }
})
test('a connection born inside the erase', async t => {
  const c = await setup(t)
  const a = await c.connect()
  const real = c.platform.db
  let born: any, other: Promise<any> | undefined
  const db = { ...real, tx: (fn: any, limits: any) => real.tx(async tx => fn({ ...tx, query: async (sql: string, p: any) => {
    if (/delete from grants_grants/.test(sql) && born && !other) { other = c.revoke(born.json.refresh_token); await untilWaiting(c.platform, 1) }
    const r = await tx.query(sql, p)
    if (/select 1 from grants_grants/.test(sql) && !born) { const k = await c.code(a.who); born = await c.exchange(k) }
    return r
  } }), limits) }
  const erased = await eraseAccount({ ...c.platform, db } as never, c.handles, a.who.workspace, { settleMs: 0, stopMs: 0 }).then(() => 'erased', (e: Error) => `ERASE FAILED: ${e.message}`)
  say('born after lockFirst, then revoked', { erased, other: other && brief(await other), left: (await c.rows('select count(*)::int n from grants_grants'))[0].n })
})
