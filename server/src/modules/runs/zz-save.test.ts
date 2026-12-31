import assert from 'node:assert/strict'
import { execSync, fork, type ChildProcess } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { createSearch } from './search.ts'
import { setup } from './testing/setup.ts'

const OLD = '036ff67964'
const RUNS = Number(process.env['SAVE_RUNS'] ?? 25_000)
const ROUNDS = Number(process.env['SAVE_ROUNDS'] ?? 12)
const TURNS = 40
const WAY = process.env['SAVE_WAY']

let seed = 11
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647
const COMMON = 'the to and a of is in it you that for on we be this with have are as not là và của có không được cho các trong một với này người đã để'.split(' ')
const word = () => (rnd() < 0.5 ? COMMON[Math.floor(COMMON.length * rnd() ** 2)]! : `k${Math.floor(20000 * rnd() ** 3).toString(36)}ang`)
const sentence = (n: number) => Array.from({ length: n }, word).join(' ')
const sizeOf = (mid: number, max: number) => Math.min(max, Math.max(3, Math.round(mid * Math.exp((rnd() + rnd() + rnd() - 1.5) * 1.6))))

type Times = { message: number[]; answer: number[]; long: number[] }

async function child(): Promise<void> {
  const s = await setup({ every: () => {} })
  const { db } = s.platform
  const me = (await testSignIn(s.app, s.platform)).accountId
  const { token } = await s.pair(me)
  for (let done = 0, chat = 0; done < RUNS;) {
    const chats: string[] = [], rows: [string, string, string, string, Date][] = []
    while (rows.length < 480) { const id = `ses-old${String(chat++).padStart(23, '0')}`; chats.push(id); for (let r = 0; r < 6; r++, done++) rows.push([`run_${id}_${r}`, id, sentence(sizeOf(30, 400)), sentence(sizeOf(220, 3000)), new Date(1.75e12 + done * 60000)]) }
    for (let at = 0; at < chats.length; at += 50) await s.records.mutate(me, 'browser', chats.slice(at, at + 50).map(id => ({ mutationId: `m-${id}`, collection: 'agentSessions', id, op: 'put' as const, data: { title: sentence(5) } })))
    await db.query(`insert into runs_runs (id,account_id,session_id,agent,message,prompt,inputs,folder,state,created_at,ended_at,result_text,started_by,mode,web) select u.i,$1,u.s,'claude',u.m,'','[]','f','done',u.a,u.a,u.r,$1,'work',true from unnest($2::text[],$3::text[],$4::text[],$5::text[],$6::timestamptz[]) u(i,s,m,r,a)`, [me, rows.map(r => r[0]), rows.map(r => r[1]), rows.map(r => r[2]), rows.map(r => r[3]), rows.map(r => r[4])])
  }
  if (WAY === 'on') {
    s.runs.search.openFor('all')
    const filler = createSearch(s.platform, s.records)
    filler.openFor('all')
    for (let tries = 0; tries < 3000 && (await filler.fill()); tries++);
  }
  await db.query('vacuum analyze')
  let turn = 0
  const batch = async (turns: number): Promise<Times> => {
    const times: Times = { message: [], answer: [], long: [] }
    for (let i = 0; i < turns; i++) {
      const isLong = i % 4 === 3
      const [message, text] = [sentence(sizeOf(30, 400)), sentence(isLong ? 3000 : sizeOf(220, 1500))]
      const sessionId = `ses-new${String(Math.floor(turn++ / 6)).padStart(23, '0')}`
      s.platform.clock.advance(1000)
      let t = performance.now()
      const run = await s.start(me, { sessionId, message })
      times.message.push(performance.now() - t)
      const [spec] = await s.claim(token)
      assert.equal(spec?.id, run.id)
      assert.equal((await s.report(token, run.id, spec!.leaseToken, [{ seq: 1, type: 'started' }])).status, 200)
      s.platform.clock.advance(1000)
      t = performance.now()
      const res = await s.report(token, run.id, spec!.leaseToken, [{ seq: 2, type: 'done', text }])
      times[isLong ? 'long' : 'answer'].push(performance.now() - t)
      assert.equal(res.status, 200)
    }
    return times
  }
  await batch(24)
  const texts = WAY === 'old' ? 0 : (await db.query<{ n: number }>('select count(*)::int as n from runs_search')).rows[0]!.n
  process.on('message', (turns: number) => { if (WAY === 'on') s.runs.search.openFor(turns < 0 ? new Set() : 'all'); return void batch(Math.abs(turns)).then(times => process.send!(times), (error: unknown) => { process.send!({ error: String(error) }) }) })
  process.send!({ ready: texts })
}

const answerOf = <T>(one: ChildProcess) => new Promise<T>((ok, no) => {
  one.once('message', got => { if (got && typeof got === 'object' && 'error' in got) no(new Error(String(got.error))); else ok(got as T) })
  one.once('exit', code => no(new Error(`ended ${code}`)))
})

if (WAY) await child()
else test('saving', { timeout: 1_200_000 }, async () => {
  const old = mkdtempSync(join(tmpdir(), 'legan-old-'))
  const root = join(import.meta.dirname, '../../../..')
  execSync(`git archive ${OLD} server shared runner | tar -x -C ${old}`, { cwd: root, stdio: 'pipe' })
  symlinkSync(join(root, 'server/node_modules'), join(old, 'server/node_modules'))
  const file = 'server/src/modules/runs/zz-save.test.ts'
  mkdirSync(dirname(join(old, file)), { recursive: true })
  copyFileSync(join(root, file), join(old, file))
  writeFileSync(join(old, 'server/src/modules/runs/search.ts'), 'export const createSearch: any = null\n')
  const ways: [string, string, string][] = [['before #2515', 'old', old], ['now, search off', 'off', root], ['now, search on', 'on', root], ['  same data, off', 'on', root]]
  const lines: string[] = []
  const say = (line: string) => {
    lines.push(line)
    const kept = process.env['CI'] ? '/home/runner/work/legan/legan/remote-out/failures' : tmpdir()
    mkdirSync(kept, { recursive: true })
    writeFileSync(join(kept, 'saving.txt'), lines.join('\n'))
  }
  const children: ChildProcess[] = []
  for (const [name, way, dir] of ways.slice(0, 3)) {
    const t = performance.now()
    const one = fork(join(dir, file), [], { cwd: join(dir, 'server'), env: { ...process.env, SAVE_WAY: way, NODE_TEST_CONTEXT: '' }, execArgv: [] })
    children.push(one)
    const got = await answerOf(one)
    say(`${name}: ready in ${((performance.now() - t) / 1000).toFixed(0)} s ${JSON.stringify(got)}`)
  }
  const all: Times[] = ways.map(() => ({ message: [], answer: [], long: [] }))
  for (let round = 0; round < ROUNDS; round++) for (let k = 0; k < ways.length; k++) {
    const n = (k + round) % ways.length
    const one = children[Math.min(n, 2)]!
    const got = answerOf<Times>(one)
    one.send(n === 3 ? -TURNS : TURNS)
    const times = await got
    for (const kind of ['message', 'answer', 'long'] as const) all[n]![kind].push(...times[kind])
  }
  for (const one of children) one.kill()
  for (const kind of ['message', 'answer', 'long'] as const) for (const [n, [name]] of ways.entries()) {
    const v = all[n]![kind].toSorted((a, b) => a - b)
    say(`${kind.padEnd(8)} ${name.padEnd(16)} middle ${v[Math.floor(v.length / 2)]!.toFixed(2)}  95 of 100 ${v[Math.floor(v.length * 0.95)]!.toFixed(2)}  (${v.length}) load ${readFileSync('/proc/loadavg', 'utf8').split(' ')[0]}`)
  }
  assert.fail(`\n${lines.join('\n')}`)
})
