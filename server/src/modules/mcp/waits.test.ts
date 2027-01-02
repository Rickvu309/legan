import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { waitFor } from '../../platform/testing/index.ts'
import { ADDRESS, asked, call, doorway, heard, modern, overHttp } from './testing/doorway.ts'

type Door = Awaited<ReturnType<typeof doorway>>
type Told = { isError?: boolean; content: [{ text: string }]; structuredContent?: Record<string, unknown> }

const LIST = { jsonrpc: '2.0', id: 1, method: 'tools/list' }

const says = async (d: Door, token: string, name: string, given: Record<string, unknown> = {}) => (await heard(await d.post(token, call(name, given)))).result as unknown as Told
const cursorOf = async (d: Door, token: string, id?: string) => (await says(d, token, 'wait', id ? { id } : {})).structuredContent?.['cursor']
const listeners = (d: Door, count: number) => waitFor(`${count} listeners`, () => d.records.listenerCount() === count, { timeoutMs: 10_000 })

async function queued(d: Door) {
  const who = await d.person()
  const { id } = await d.runs.start(who.accountId as AccountId, { sessionId: 'ses-one', agent: 'claude', message: 'Plan', startedBy: who.accountId })
  return { who, id, ...await d.connect(who) }
}

test('the listener is freed after an answer, when the caller hangs up, when the connection ends and when the server stops', { timeout: 60_000 }, async t => {
  const d = await doorway(t)
  const { who, id, token } = await queued(d)
  const cursor = await cursorOf(d, token, id)
  const begin = async (as = token, given: unknown = cursor) => {
    const sent = asked(says(d, as, 'wait', { id, cursor: given }))
    await listeners(d, 1)
    return sent
  }

  const fetch = await overHttp(t, d.app)
  const { body, headers } = modern('tools/call', { name: 'wait', arguments: { id, cursor } })
  for (const [said, more] of [[call('wait', { id, cursor }), {}], [body, headers]] as const) {
    const gone = new AbortController()
    await fetch(ADDRESS, { method: 'POST', signal: gone.signal, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`, ...more }, body: JSON.stringify(said) })
    await listeners(d, 1)
    gone.abort()
    await listeners(d, 0)
  }

  const second = await d.connect(who)
  const ends = begin(second.token, await cursorOf(d, second.token, id))
  await listeners(d, 1)
  const at = performance.now()
  await second.end()
  assert.equal((await ends).content[0].text, 'This connection has ended.')
  assert.ok(performance.now() - at < 2_000, `${performance.now() - at} ms`)
  await listeners(d, 0)

  const answers = begin()
  await listeners(d, 1)
  await d.runs.stop(who.accountId as AccountId, id)
  assert.equal((await answers).structuredContent?.['status'], 'stopped')
  await listeners(d, 0)

  const last = asked(says(d, token, 'wait', { id, cursor: await cursorOf(d, token, id) }))
  await listeners(d, 1)
  d.stopping.abort()
  assert.equal((await last).content[0].text, 'Legan is restarting. Call again in a minute.')
  await listeners(d, 0)
})

test('one connection has four waits at once and the fifth is told so at once, while its other calls go on', { timeout: 60_000 }, async t => {
  const d = await doorway(t)
  const { who, id, token } = await queued(d)
  const cursor = await cursorOf(d, token, id)
  const waits = Array.from({ length: 4 }, () => asked(says(d, token, 'wait', { id, cursor })))
  await listeners(d, 4)
  const at = performance.now()
  const fifth = await says(d, token, 'wait', { id, cursor })
  assert.deepEqual([fifth.isError, fifth.content[0].text.startsWith('Four waits of this connection')], [true, true])
  assert.ok(performance.now() - at < 1_000)
  for (const one of await Promise.all(Array.from({ length: 4 }, () => says(d, token, 'status')))) assert.equal(one.isError, undefined)
  await d.runs.stop(who.accountId as AccountId, id)
  for (const one of await Promise.all(waits)) assert.equal(one.structuredContent?.['status'], 'stopped')
  await listeners(d, 0)
  assert.equal((await says(d, token, 'wait', { id })).isError, undefined, 'a place is free again')
})

async function withPool<T>(connections: number, work: () => Promise<T>): Promise<T> {
  const before = process.env['LEGAN_PG_POOL_MAX']
  process.env['LEGAN_PG_POOL_MAX'] = String(connections)
  try {
    return await work()
  } finally {
    if (before === undefined) delete process.env['LEGAN_PG_POOL_MAX']
    else process.env['LEGAN_PG_POOL_MAX'] = before
  }
}

test('50 waits at the same time hold no database connection: with a pool of 10, others work in all of them', { timeout: 120_000 }, async t => {
  const d = await withPool(10, () => doorway(t))
  const { db } = d.platform
  assert.equal(db.connections, 10)
  const waits: Promise<Told>[] = []
  const people = []
  for (let n = 0; n < 5; n++) people.push(await queued(d))
  for (const { who, id, token } of people) {
    const tokens = [token, (await d.connect(who)).token, (await d.connect(who)).token]
    for (const one of tokens) {
      const cursor = await cursorOf(d, one, id)
      for (let n = 0; n < 4 && waits.length < 50; n++) waits.push(asked(says(d, one, 'wait', { id, cursor })))
    }
  }
  await listeners(d, 50)
  const all = Promise.withResolvers<void>()
  let inside = 0
  const others = Promise.all(Array.from({ length: 10 }, () => db.tx(async tx => {
    await tx.query('select 1')
    if (++inside === 10) all.resolve()
    await all.promise
  })))
  await waitFor('ten transactions at the same time', others, { timeoutMs: 10_000 })
  assert.ok((await heard(await d.post(people[0]!.token, LIST))).result)
  assert.equal((await says(d, people[0]!.token, 'status')).isError, undefined)
  assert.equal(d.records.listenerCount(), 50)
  for (const { who, id } of people) await d.runs.stop(who.accountId as AccountId, id)
  for (const one of await Promise.all(waits)) assert.equal(one.structuredContent?.['status'], 'stopped')
  await listeners(d, 0)
})

const twoOf = async (t: TestContext) => {
  const one = await doorway(t, undefined, { secret: 'one secret' })
  return { one, start: () => doorway(t, undefined, { secret: 'one secret', database: one.platform.database }) }
}

test('a cursor works after the server has started again, and says at once what changed since', { timeout: 60_000 }, async t => {
  const { one, start } = await twoOf(t)
  const { who, id, token } = await queued(one)
  const cursor = await cursorOf(one, token, id)
  await one.runs.stop(who.accountId as AccountId, id)
  const again = await start()
  const at = performance.now()
  const told = await says(again, token, 'wait', { id, cursor })
  assert.deepEqual([told.structuredContent?.['changed'], told.structuredContent?.['status']], [true, 'stopped'])
  assert.ok(performance.now() - at < 5_000)
})

test('a wait on one server hears a change made on another', { timeout: 60_000 }, async t => {
  const { one, start } = await twoOf(t)
  const other = await start()
  const { who, id, token } = await queued(one)
  const sent = asked(says(other, token, 'wait', { id, cursor: await cursorOf(one, token, id) }))
  await listeners(other, 1)
  await one.runs.stop(who.accountId as AccountId, id)
  assert.equal((await waitFor('the other server to answer', sent, { timeoutMs: 5_000 })).structuredContent?.['status'], 'stopped')
  await listeners(other, 0)
})

test('the stream of a wait says something every 15 seconds', { timeout: 60_000 }, async t => {
  const d = await doorway(t)
  const { id, token } = await queued(d)
  const cursor = await cursorOf(d, token, id)
  const later = globalThis.setInterval
  t.mock.method(globalThis, 'setInterval', (work: () => void, ms?: number) => later(work, ms === 15_000 ? 200 : ms))
  const { body, headers } = modern('tools/call', { name: 'wait', arguments: { id, cursor } })
  for (const [said, more] of [[call('wait', { id, cursor }), {}], [body, headers]] as const) {
    const reader = (await d.post(token, said, more)).body!.pipeThrough(new TextDecoderStream()).getReader()
    assert.match((await waitFor('a word', reader.read(), { timeoutMs: 5_000 })).value ?? '', /^: ?keepalive/)
    await reader.cancel()
  }
  await listeners(d, 0)
})

test('a wait may last longer than any other call', { timeout: 60_000 }, async t => {
  const d = await doorway(t)
  const { id, token } = await queued(d)
  const cursor = await cursorOf(d, token, id)
  const later = globalThis.setTimeout
  const shorter: Record<number, number> = { 30_000: 300, 30_250: 400, 45_000: 1_500, 55_000: 4_000, 55_250: 4_100 }
  t.mock.method(globalThis, 'setTimeout', (work: () => void, ms = 0) => later(work, shorter[ms] ?? ms))
  const told = await says(d, token, 'wait', { id, cursor })
  assert.deepEqual([told.isError, told.structuredContent?.['changed'], told.structuredContent?.['status']], [undefined, false, 'queued'])
  await listeners(d, 0)
})

test('mode changes with a pending wait and undo',{timeout:30000},async t=>{
 const {one,start}=await twoOf(t)
 const {who,id,token}=await queued(one)
 await one.put(who.accountId,'issues','ONE',{title:'Initial',status:'todo',project:null,team:null,labels:[]})
 const change=await says(one,token,'save_issue',{request_id:'edit',id:'ONE',expected:1,title:'Updated'})
 assert.ok(!change.isError,change.content[0].text)
 const cursor=await cursorOf(one,token,id)
 const sent=asked(says(one,token,'wait',{id,cursor}))
 await listeners(one,1)
 const at=performance.now()
 const cycle=async(d:Door,mode:string,include=true)=>{
   Object.assign(d.platform.config.mcp,{mode,accounts:new Set(include?[who.accountId]:[])})
   const res=await d.post(token,LIST)
   const page=await d.app.request('/api/grants/connections',{headers:who.headers})
   t.diagnostic('Measured: '+JSON.stringify(['CYCLE',mode,include,res.status,page.status]))
   await res.text()
   assert.equal(res.status===200,mode==='on'||mode==='list'&&include)
 }
 await cycle(one,'off')
 const result=await sent
 t.diagnostic('Measured: '+JSON.stringify(['HELD',Math.round(performance.now()-at),result.content[0].text]))
 await listeners(one,0)
 await cycle(one,'list',false)
 await cycle(one,'list')
 await cycle(one,'on')
 await cycle(one,'off')
 one.stopping.abort()
 const next=await start()
 await cycle(next,'off')
 await cycle(next,'list')
 await cycle(next,'on')
 const undone=await says(next,token,'undo',{request_id:'back',target:'edit'})
 assert.ok(!undone.isError,undone.content[0].text)
 assert.equal((await next.records.get(who.accountId,'issues','ONE'))?.data?.['title'],'Initial')
})

test('workspace reads alongside signed in requests and held waits',{timeout:120000},async t=>{
 const d=await doorway(t)
 const people=[]
 for(let i=0;i<4;i++)people.push(await queued(d))
 const {who,token}=people[0]!
 for(let i=0;i<10;i++){
   const batch=Array.from({length:100},(_,j)=>({mutationId:'seed'+i+'-'+j,op:'put' as const,id:'ONE-'+i+'-'+j,collection:'issues',data:{title:'Blue '+j,description:'Word '.repeat(200),status:'todo',team:null,project:null,labels:[]}}))
   assert.ok((await d.records.mutate<string>(who.accountId,'browser',batch)).every(x=>x.status==='applied'))
 }
 const page=async()=>{
   const then=performance.now()
   const res=await d.app.request('/api/auth/workspaces',{headers:who.headers})
   assert.equal(res.status,200)
   await res.text()
   return Math.round(performance.now()-then)
 }
 const pages=async()=>{
   const times=[]
   for(let i=0;i<16;i++)times.push(await page())
   return times.toSorted((a,b)=>a-b)
 }
 const find=async()=>{
   const result=await says(d,token,'find',{words:'Blue'})
   assert.ok(!result.isError,result.content[0].text)
   return result.structuredContent?.['total']
 }
 const total=await find()
 const idle=await pages()
 const before=mem()
 const pending=[]
 for(const p of people)for(const key of [p.token,(await d.connect(p.who)).token]){
   const cursor=await cursorOf(d,key,p.id)
   for(let j=0;j<4;j++)pending.push(asked(says(d,key,'wait',{id:p.id,cursor})))
 }
 await listeners(d,32)
 const held=mem()
 const during=[]
 const times=[]
 for(let i=0;i<6;i++){
   const reads=Promise.all(Array.from({length:4},find))
   times.push(...await pages())
   await reads
   during.push(mem())
 }
 for(const p of people)await d.runs.stop(p.who.accountId,p.id)
 await Promise.all(pending)
 await listeners(d,0)
 const end=mem()
 await new Promise(done=>setTimeout(done,30000))
 const after=mem()
 t.diagnostic('Measured: '+JSON.stringify({total,before,held,during,end,after,idle,busy:times.toSorted((a,b)=>a-b),again:await pages()}))
})
const mem=()=>[process.memoryUsage().heapUsed,process.memoryUsage().rss].map(x=>Math.round(x/1048576))
