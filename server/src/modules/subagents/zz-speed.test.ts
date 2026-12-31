import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { newId, type AccountId } from '../../platform/index.ts'
import { keepIds, notSearched, putRuns, searchedChats, searchSize } from '../runs/testing/turns.ts'
import { desk } from './testing/desk.ts'
import { toolsOf } from './tools.ts'

const newAccount = () => newId('acct') as AccountId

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
  const s = await desk()
  const { db } = s.platform
  const kept = '/home/runner/work/legan/legan/remote-out/failures'
  mkdirSync(kept, { recursive: true })
  const lines: string[] = []
  const out = { push: (line: string) => { lines.push(line); writeFileSync(`${kept}/speed.txt`, lines.join('\n')) } }
  const me = s.me
  const people: [typeof me, number][] = [[me, 25000], ...Array.from({ length: 150 }, (_, i) => [newAccount(), Math.round(12000 / (i + 4) + 50)] as [typeof me, number])]
  for (const [who, total] of people) for (let done = 0, chat = 0; done < total;) {
    const recs: [string, string][] = [], rows: [string, string, string, string, Date][] = []
    while (rows.length < 400 && done < total) {
      const sid = `ses-${who.slice(-6)}-${String(chat++).padStart(8, '0')}`, n = Math.min(total - done, Math.max(1, Math.round(6 * -Math.log(1 - rnd() * 0.999))))
      recs.push([sid, sentence(5)])
      for (let r = 0; r < n; r++, done++) rows.push([`run_${sid}_${r}`, sid, sentence(sizeOf(30, 400)), sentence(sizeOf(220, 3000)), new Date(1.75e12 + done * 900000)])
    }
    for (let at = 0; at < recs.length; at += 50) await s.records.mutate(who, 'browser', recs.slice(at, at + 50).map(([id, title]) => ({ mutationId: `m-${id}`, collection: 'agentSessions', id, op: 'put' as const, data: { title } })))
    await putRuns(db, who, rows)
  }
  await db.query('analyze')
  const t0 = performance.now()
  for (let left = 1; left && performance.now() - t0 < 900_000;) {
    for (let i = 0; i < 5; i++) await s.fill()
    left = await notSearched(db)
  }
  out.push(`fill ${Math.round((performance.now() - t0) / 1000)} s, ${JSON.stringify(await searchSize(db, me))}, load ${load()}`)
  let more = 0
  for (let round = 0; round < 12; round++) {
    const isNew = round % 2 === 1
    await keepIds(db, isNew ? 'plain' : 'extended')
    const who = newAccount(), recs: string[] = [], runs: [string, string, string, string, Date][] = []
    for (let chat = 0; chat < 100; chat++) { const sid = `ses-w${String(more++).padStart(8, '0')}`; recs.push(sid); for (let r = 0; r < 6; r++) runs.push([`run_${sid}_${r}`, sid, sentence(sizeOf(30, 400)), sentence(sizeOf(220, 3000)), new Date(1.75e12 + r * 900000)]) }
    for (let at = 0; at < 100; at += 50) await s.records.mutate(who, 'browser', recs.slice(at, at + 50).map(id => ({ mutationId: `m-${id}`, collection: 'agentSessions', id, op: 'put' as const, data: { title: sentence(5) } })))
    await putRuns(db, who, runs)
    const t = performance.now()
    for (let left = 1, tries = 0; left && tries < 50; tries++) { for (let i = 0; i < 5; i++) await s.fill(); left = await notSearched(db) }
    out.push(`writing 600 runs, ids ${isNew ? 'in the row' : 'as on main'}: ${(performance.now() - t).toFixed(0)} ms  load ${load()}`)
  }
  const reader = { workspace: me, person: me }
  const { search } = s.runs
  let spec = await s.begin('ses-reader00', 'Read')
  let turn = 0
  const fresh = async () => { await s.end(spec, 'Done.'); spec = await s.begin(`ses-r${String(turn++).padStart(7, '0')}`, 'Read'); holding.runId = spec.id as never; holding.session = spec.sessionId }
  const holding = { runId: spec.id as never, workspace: me, person: me, session: 'ses-reader00', outside: false }
  const tools = toolsOf(search, db, async tx => { await s.records.get(me, 'settings', 'computer', { tx }); return null }, () => holding)
  const direct = (name: string, input: object) => tools.find(one => one.listed.name === name)!.use(input)
  const ids = await searchedChats(db, me)
  const any = () => search.nameOf(ids[Math.floor(ids.length * rnd())]!.id)
  type Way = [string, (input: Record<string, unknown>) => Promise<unknown>]
  const find: Way[] = [
    ['search of main', ({ words }) => search.look(reader, words as string, null, 12)],
    ['texts and rights', async ({ words }) => { const hits = (await search.look(reader, words as string, null, 12)).slice(0, 11); const t = performance.now(); await db.tx(tx => search.glance(tx, reader, hits)); return performance.now() - t }],
    ['find_chats', input => direct('find_chats', input)], ['address', input => s.use(spec, 'find_chats', input)],
  ]
  const read: Way[] = [['read_chat', input => direct('read_chat', input)], ['address', input => s.use(spec, 'read_chat', input)]]
  const rows: [string, Way[], () => Record<string, unknown>][] = [
    ...ASKS.map(([name, ask]): [string, Way[], () => Record<string, unknown>] => [name, find, () => ({ words: ask() })]), ['without words', find, () => ({ words: '' })],
    ['read newest', read, () => ({ chat: any() })], ['read with 2 words', read, () => ({ chat: any(), words: rare(2) })],
  ]
  const TRIES = 100
  for (const round of [1, 2, 3]) for (const [name, ways, ask] of rows) {
    const times = ways.map((): number[] => [])
    for (let i = -3; i < TRIES; i++) {
      if ((i + 3) % 10 === 0) await fresh()
      const input = ask()
      const order = ways.map((_, n) => (n + i + 3) % ways.length)
      for (const n of order) { const t = performance.now(); const own = await ways[n]![1](input); if (i >= 0) times[n]!.push(typeof own === 'number' ? own : performance.now() - t) }
    }
    out.push(`${round} ${name.padEnd(34)} ${ways.map(([way], n) => { const v = times[n]!.toSorted((a, b) => a - b); return `${way}: ${v[TRIES / 2]!.toFixed(1)} / ${v[TRIES * 0.95]!.toFixed(1)}` }).join('  ')}  load ${load()}`)
  }
  await s.end(spec, 'Done.')
  await s.change('settings', 'computer', 'put', { agent: 'claude', models: {}, otherChats: 'named' })
  const named = ids.slice(0, 60).map(({ id }) => search.nameOf(id))
  for (let at = 0; at < 60; at += 5) await s.chat('ses-namer000', [[`Look at ${named.slice(at, at + 5).map(name => `@${name}`).join(' ')}`, 'Yes.']])
  spec = await s.begin('ses-namer000', 'Go on')
  let turns = 13
  for (const round of [1, 2]) for (const [name, , ask] of rows) {
    const times: number[] = []
    for (let i = -3; i < TRIES; i++) {
      if ((i + 3) % 10 === 0) { await s.end(spec, 'Done.'); spec = await s.begin('ses-namer000', 'Go on'); turns++ }
      const input = ask()
      const isRead = name.startsWith('read')
      if (isRead) input['chat'] = named[Math.floor(60 * rnd())]!
      const t = performance.now(); const text = await s.use(spec, isRead ? 'read_chat' : 'find_chats', input); if (i >= 0) times.push(performance.now() - t)
      if (isRead) assert.match(text, /This is another chat/)
    }
    const v = times.toSorted((a, b) => a - b)
    out.push(`named ${round} ${name.padEnd(34)} address: ${v[TRIES / 2]!.toFixed(1)} / ${v[TRIES * 0.95]!.toFixed(1)}  turns ${turns} load ${load()}`)
  }
  assert.fail(`\n${lines.join('\n')}`)
})
