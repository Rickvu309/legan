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
const say = (name: string, value: unknown) => appendFileSync(`${process.env['REMOTE_OUT']}/races.txt`, `${name} ${JSON.stringify(value)}\n`)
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

test('pairs', async t => {
  const c = await setup(t)
  const kinds = ['refresh', 'revoke', 'replay', 'sweep', 'erase', 'access'] as const
  const act = (kind: string, a: any): Promise<unknown> => kind === 'refresh' ? c.refresh(a.refresh) : kind === 'revoke' ? c.revoke(a.refresh) : kind === 'replay' ? c.exchange(a) : kind === 'sweep' ? c.store.sweep().then(() => 'swept') : kind === 'erase' ? eraseAccount(c.platform, c.handles, a.who.workspace, { settleMs: 0, stopMs: 0 }).then(() => 'erased') : c.works(a.access)
  for (const [i, one] of kinds.entries()) for (const two of kinds.slice(i)) {
    if (!([one, two] as string[]).some(k => k === 'replay' || k === 'access')) continue
    const seen: Record<string, number> = {}
    let bad = 0
    for (let round = 0; round < 12; round++) {
      const a = await c.connect()
      const done = await Promise.allSettled(round % 2 ? [act(one, a), act(two, a)] : [act(two, a), act(one, a)])
      const words = done.map(d => d.status === 'rejected' ? `REJECTED ${(d.reason as Error).message}` : typeof d.value === 'object' ? brief(d.value as never) : String(d.value))
      const key = (round % 2 ? words : words.toReversed()).join(' | ')
      seen[key] = (seen[key] ?? 0) + 1
      const [g] = await c.rows('select ended_at is not null as ended, (select count(*)::int from grants_tokens where account_id = $1) as tokens from grants_grants where account_id = $1', [a.who.workspace])
      const orphans = (await c.rows('select count(*)::int n from grants_tokens where account_id = $1', [a.who.workspace]))[0].n
      if ([one, two].includes('erase' as never) && !words.some(w => w.startsWith('REJ')) && (g || orphans)) bad++
      if (([one, two] as string[]).some(k => k === 'revoke' || k === 'replay') && g && (!g.ended || g.tokens)) bad++
    }
    say(`pair ${one}+${two}`, { seen, bad })
  }
  say('pairs-log', [...new Set(c.errors().map(l => l.replace(/(req|grant|acct)_\w+/g, '$1').replace(/"time":"[^"]+"/, '').slice(0, 260)))].slice(0, 8))
})


test('erase as the one that fails', async t => {
  for (const [kind, fixed] of [['revoke', false], ['replay', false], ['revoke', true], ['replay', true]] as const) {
    const c = await setup(t)
    const a = await c.connect()
    const real = c.platform.db
    let erasing: Promise<string> | undefined
    const handles = fixed ? c.handles.map(h => (h.erase?.keeps && 'grants_clients' in h.erase.keeps ? { ...h, erase: { ...h.erase, lockFirst: ['select 1 from grants_grants where account_id = (select id from erasing) order by id for update'] } } : h)) : c.handles
    const db = { ...real, tx: (fn: any, limits: any) => real.tx(async tx => fn({ ...tx, query: async (sql: string, p: any) => {
      if (/delete from grants_tokens where grant_id/.test(sql) && !erasing) {
        erasing = eraseAccount(c.platform, handles, a.who.workspace, { settleMs: 0, stopMs: 0 }).then(() => 'erased', (e: Error) => `ERASE FAILED: ${e.message}`)
        await untilWaiting(c.platform, 1)
      }
      return tx.query(sql, p)
    } }), limits) }
    const store = createStore({ ...c.platform, db } as never)
    const other = await (kind === 'revoke' ? store.revoke(a.refresh) : store.exchange({ code: a.code, verifier: a.verifier, clientId: 'app-one', redirectUri: CB }, OWN)).then(r => `ok ${JSON.stringify(r ?? null)}`, (e: Error) => `FAILED ${e.message}`)
    say(`end-held-then-erase ${kind} lockFirst=${fixed}`, { erase: await erasing, other, left: (await c.rows('select count(*)::int n from grants_grants'))[0].n })
  }
})
test('ask without its lock', async t => {
  const c = await setup(t)
  for (const [name, make] of [['as is', createStore], ['no lock', (await import('./modules/grantsn/store.ts' as string)).createStore]] as const) {
    const store = make(c.platform)
    const who = { workspace: newId('acct'), person: newId('acct') }
    const id = await store.ask({ clientId: 'app-one', agent: 'S', redirectUri: CB, resource: OWN, level: 'act', state: null }, ch('v'.repeat(43)))
    await store.openAsk(id, who)
    const ans: any[] = await Promise.all(Array.from({ length: 15 }, () => store.answerAsk(id, who, all)))
    say(`ask x15 ${name}`, { codes: ans.filter(x => x?.code).length })
  }
})
test('time', async t => {
  const c = await setup(t)
  const a = await c.connect()
  const ask = { unknown: () => randomBytes(32).toString('base64url'), realWrongApp: () => a.refresh }
  const n: Record<string, number[]> = { unknown: [], realWrongApp: [] }
  for (let i = 0; i < 1500; i++) for (const [k, token] of Object.entries(ask)) { const v = token(); const s = performance.now(); await c.store.refresh({ token: v, clientId: 'app-two' }, OWN); if (i >= 300) n[k]!.push(performance.now() - s) }
  say('median ms warm interleaved', Object.fromEntries(Object.entries(n).map(([k, v]) => [k, +v.toSorted((x, y) => x - y)[600]!.toFixed(3)])))
})
