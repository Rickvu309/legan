import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { newAccount, setup } from './testing/setup.ts'

const EN = 'the to and a of is in it you that for on we be this with have are as not can will if but at or do so what your from they all there by an my one use our when which more has just like would out up how about time get no some them make then could now new only also into than other should need see work first any see been want two way back even here after these those let me'.split(' ')
const VI = 'là và của có không được cho các trong một với này người đã để những khi cũng thì từ như về đến tôi bạn làm anh chị em mình ra vào nên sẽ phải lại còn nhiều hơn rất theo đó nếu bị cần thêm xem việc sau trên hay chỉ đang gì bằng nào ngày'.split(' ')
let seed = 11; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647
const cons = ['b','c','d','g','h','k','l','m','n','p','r','s','t','th','tr','ch','ng','ph','v','x'], vow = ['a','e','i','o','u','ai','ao','ie','oa','uo'], end = ['','n','ng','t','c','m','p','r','s','l']
const RARE = Array.from({ length: 40000 }, (_, i) => { let s = '', k = i + 7; for (let j = 0; j < (i < 4000 ? 2 : 3); j++) { s += cons[k % 20]! + vow[Math.floor(k / 20) % 10]! + end[Math.floor(k / 200) % 10]!; k = Math.floor(k * 1.7) + 13 * j + 3 } return s })
const zipf = (n: number) => Math.min(n - 1, Math.floor(n ** rnd()) - 1 + (rnd() < .5 ? 0 : 1))
const sentence = (n: number, vi = rnd() < .5) => { const common = vi ? VI : EN; return Array.from({ length: n }, () => rnd() < .55 ? common[zipf(common.length)]! : RARE[zipf(RARE.length)]!).join(' ') }
const sizeOf = (mid: number, max: number) => Math.min(max, Math.max(3, Math.round(mid * Math.exp((rnd() + rnd() + rnd() - 1.5) * 1.6))))

const load = () => readFileSync('/proc/loadavg', 'utf8').split(' ')[0]
const rare = (n: number) => Array.from({ length: n }, () => RARE[30 + Math.floor(20000 * rnd() ** 3)]!).join(' ')
const com = (n: number, l = EN) => Array.from({ length: n }, () => l[Math.floor(l.length * rnd() ** 2)]!).join(' ')
const middle = () => RARE[3 + Math.floor(27 * rnd())]!
const ASKS: [string, () => string][] = [['1 telling', () => rare(1)], ['2 telling', () => rare(2)], ['4: 2 common, 2 telling', () => `${com(2)} ${rare(2)}`], ['4 telling', () => rare(4)], ['1 very common', () => com(1)], ['2 middle', () => `${middle()} ${middle()}`],
  ['5 very common', () => com(5)], ['5 very common Vietnamese', () => com(5, VI)], ['8: 5 common, 3 telling', () => `${com(5)} ${rare(3)}`], ['8 Vietnamese: 5 common', () => `${com(5, VI)} ${rare(3)}`], ['7: 5 common Vietnamese, 2 telling', () => `${com(5, VI)} ${rare(2)}`], ['12: 8 common, 4 telling', () => `${com(8)} ${rare(4)}`]]

test('speed', { timeout: 1_500_000 }, async () => {
  const jobs: Array<() => unknown> = []
  const s = await setup({ every: (_ms, job) => void jobs.push(job) })
  const { db } = s.platform
  s.runs.search.openFor('all')
  const out: string[] = []
  const me = newAccount()
  const people: [typeof me, number][] = [[me, 25000], ...Array.from({ length: 150 }, (_, i) => [newAccount(), Math.round(12000 / (i + 4) + 50)] as [typeof me, number])]
  for (const [who, total] of people) for (let done = 0, chat = 0; done < total;) {
    const recs: [string, string][] = [], rows: [string, string, string, string, Date][] = []
    while (rows.length < 400 && done < total) {
      const sid = `ses-${who.slice(-6)}-${String(chat++).padStart(8, '0')}`, n = Math.min(total - done, Math.max(1, Math.round(6 * -Math.log(1 - rnd() * 0.999))))
      recs.push([sid, sentence(5)])
      for (let r = 0; r < n; r++, done++) rows.push([`run_${sid}_${r}`, sid, sentence(sizeOf(30, 400)), sentence(sizeOf(220, 3000)), new Date(1.75e12 + done * 900000)])
    }
    for (let at = 0; at < recs.length; at += 50) await s.records.mutate(who, 'browser', recs.slice(at, at + 50).map(([id, title]) => ({ mutationId: `m-${id}`, collection: 'agentSessions', id, op: 'put' as const, data: { title } })))
    await db.query(`insert into runs_runs (id,account_id,session_id,agent,message,prompt,inputs,folder,state,created_at,ended_at,result_text,started_by,mode,web) select u.i,$1,u.s,'claude',u.m,'','[]','f','done',u.a,u.a,u.r,$1,'outside',false from unnest($2::text[],$3::text[],$4::text[],$5::text[],$6::timestamptz[]) u(i,s,m,r,a)`, [who, rows.map(r => r[0]), rows.map(r => r[1]), rows.map(r => r[2]), rows.map(r => r[3]), rows.map(r => r[4])])
  }
  await db.query('analyze')
  const t0 = performance.now()
  for (let left = 1; left && performance.now() - t0 < 900_000;) {
    for (let i = 0; i < 5; i++) await Promise.all(jobs.map(job => job()))
    left = (await db.query('select 1 from runs_runs where not searched limit 1')).rows.length
  }
  await db.query('vacuum analyze runs_search')
  await db.query('vacuum analyze runs_runs')
  out.push(`fill ${Math.round((performance.now() - t0) / 1000)} s, ${JSON.stringify((await db.query("select count(*)::int as all, count(*) filter (where account_id=$1 and kind<>'title')::int as mine from runs_search", [me])).rows[0])}, load ${load()}`)
  const reader = { workspace: me, person: me }
  const { search } = s.runs
  const rows = ASKS.map(([name, ask]): [string, () => Promise<unknown>] => [`search ${name}`, () => search.find(reader, ask())])
  for (const [name, ask] of rows) {
    for (let i = 0; i < 10; i++) await ask()
    const v: number[] = []
    for (let i = 0; i < 200; i++) { const t = performance.now(); await ask(); v.push(performance.now() - t) }
    v.sort((a, b) => a - b)
    out.push(`${name.padEnd(48)} median=${v[100]!.toFixed(1)} p95=${v[190]!.toFixed(1)} max=${v[199]!.toFixed(1)} load ${load()}`)
  }
  assert.fail(`\n${out.join('\n')}`)
})
