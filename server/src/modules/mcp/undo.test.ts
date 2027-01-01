import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { MISSING } from './scope.ts'
import { deskOf, factOf, issue } from './testing/office.ts'

async function setup(t: TestContext) {
  const b = await deskOf(t)
  await b.put(b.place, [['issues', 'ONE', issue('Original', { team: 'crew', project: 'launch', priority: 'low' })]])
  const agent = await b.connect(b.owner)
  const undo = (target: string, requestId = 'again') => agent.use('undo', { target, request_id: requestId })
  const read = async () => (await b.records.get(b.place, 'issues', 'ONE'))?.data
  const save = async () => factOf(await agent.use('save_issue', { request_id: 'edit', id: 'ONE', expected: 1, title: 'New', description: 'Details', priority: 'high' }))
  const path = `/connections/${agent.id}`
  return { ...b, agent, undo, read, save, path }
}

test('undo keeps later fields, both outside marks and the current web choice, and repeats its answer', async t => {
  const { save, read, patch, place, undo, records } = await setup(t)
  await save()
  const marked = await read()
  assert.ok(marked?.outside && marked.agentWords)
  await patch(place, 'issues', 'ONE', { description: 'Later' })
  await records.allowWeb(place, 'ONE', { requestId: 'permission', allowed: true })
  const web = (await read())?.web
  assert.ok(web)
  const result = await undo('edit')
  assert.deepEqual(factOf(result), { changed: 1, skipped: ['description'] })
  assert.match(result.content[0].text, /later changes to description/)
  assert.deepEqual(await undo('edit'), result)
  const now = await read()
  assert.deepEqual([now?.title, now?.description, now?.priority, now?.outside, now?.agentWords, now?.web], ['Original', 'Later', 'low', true, marked.agentWords, web])
  assert.match((await undo('again', 'twice')).content[0].text, /new change/)
})

test('only this connection can undo once, within a day and in its current projects', async t => {
  const { owner, connect, agent, save, undo, c } = await setup(t)
  await save()
  const other = await connect(owner)
  assert.equal((await other.use('undo', { target: 'edit' })).content[0].text, MISSING)
  await agent.narrow({ projects: ['hidden'] })
  assert.equal((await undo('edit')).content[0].text, MISSING)
  await agent.narrow({ projects: 'all', level: 'read' })
  assert.equal((await agent.offered()).includes('undo'), false)
  await agent.narrow({ level: 'act' })
  await c.db.query("update mcp_actions set done_at = clock_timestamp() - interval '25 hours' where request_id = 'edit'")
  assert.match((await undo('edit')).content[0].text, /24 hours/)
  await c.db.query("update mcp_actions set done_at = clock_timestamp() where request_id = 'edit'")
  const two = await Promise.all([undo('edit'), undo('edit', 'second')])
  assert.equal(two.filter(one => !one.isError).length, 1)
  assert.ok(two.some(one => one.content[0].text.includes('Already undone')))
})

test('a created issue can go back until someone comments or adds work', async t => {
  const { agent, undo, say, place, records, put } = await setup(t)
  const make = async (request: string) => String(factOf(await agent.use('save_issue', { title: 'New', team: 'crew', request_id: request }))['id'])
  const first = await make('first')
  factOf(await undo('first'))
  assert.equal(await records.get(place, 'issues', first), null)
  const folded = await make('folded')
  await put(place, [['activity', folded, { value: [{ id: 'reply', kind: 'comment', text: 'Keep' }] }]])
  assert.match((await undo('folded', 'fold')).content[0].text, /new work/)
  const second = await make('second')
  await say(place, 'reply', { who: 'mv', issue: second, text: 'Comment' })
  assert.match((await undo('second', 'leave')).content[0].text, /new work/)
  const third = await make('third')
  await put(place, [['issues', 'child', issue('Child', { parent: third })]])
  assert.match((await undo('third', 'keep')).content[0].text, /new work/)
})

test('a project goes back field by field and a document gets another version', async t => {
  const { agent, undo, place, records } = await setup(t)
  factOf(await agent.use('save_project', { id: 'launch', expected: 1, name: 'Changed', request_id: 'project' }))
  factOf(await undo('project'))
  assert.equal((await records.get(place, 'projects', 'launch'))?.data?.name, 'Launch')
  const { id, rev } = factOf(await agent.use('save_document', { title: 'First', project: 'launch', text: 'Before' }))
  factOf(await agent.use('save_document', { id, title: 'Second', text: 'After', revision: rev, request_id: 'doc' }))
  const versions = () => records.list(place, 'documentVersions')
  const before = await versions()
  factOf(await undo('doc', 'back'))
  assert.equal((await records.get(place, 'documents', String(id)))?.data?.title, 'First')
  assert.equal((await versions()).length, before.length + 1)
})

test('Settings keeps the last hundred actions after disconnect and checks the reader and titles again', async t => {
  const { agent, owner, c, save, path, read, patch, drop, place } = await setup(t)
  await save()
  await c.db.query(`insert into mcp_actions (grant_id, request_id, account_id, person_id, tool, given_hash, done_at, outcome)
    select grant_id, 'older-' || n, account_id, person_id, tool, given_hash, done_at - n * interval '1 minute', outcome from mcp_actions, generate_series(1,101) n where request_id = 'edit'`)
  await agent.narrow({ level: 'read', projects: ['hidden'] })
  await agent.end()
  const list = () => c.page(owner, 'GET', path + '/actions')
  const { body } = await list()
  assert.equal(body.length, 100)
  assert.deepEqual(body[0].link, { path: '/issue/ONE', title: 'New' })
  assert.equal(body[0].canUndo, true)
  const stranger = await c.person('Workshop')
  assert.equal((await c.page(stranger, 'POST', path + '/undo', { target: 'edit' })).status, 404)
  assert.equal((await c.page(owner, 'POST', path + '/undo', { target: 'edit' })).status, 200)
  assert.equal((await read())?.title, 'Original')
  assert.equal((await list()).body[0].canUndo, false)
  await patch(place, 'issues', 'ONE', { importedPrivate: true, project: null })
  assert.doesNotMatch(JSON.stringify((await list()).body), /Original|New|ONE/)
  await drop(place, 'issues', 'ONE')
  assert.doesNotMatch(JSON.stringify((await list()).body), /Original|New|ONE/)
})

test('irreversible actions give a next step', async t => {
  const { c, save, undo } = await setup(t)
  await save()
  for (const [tool, next] of [['run', /Stop the run/], ['build', /Stop the build/], ['approve_blueprint', /Revise/], ['review', /new review/], ['deliver', /Close the pull request/], ['undo', /new change/]] as const) {
    await c.db.query("update mcp_actions set tool = $1 where request_id = 'edit'", [tool])
    assert.match((await undo('edit')).content[0].text, next)
  }
})

test('undo of a delete restores links, history, favourites, threads and inbox rows and names what is gone', async t => {
  const { agent, undo, place, records, put, say, read } = await setup(t)
  await put(place, [
    ['issues', 'child', issue('Child', { parent: 'ONE' })],
    ['inbox', 'notice', { kind: 'run', issue: 'ONE', line: 'Done', read: true }],
    ['storeValues', 'favorites', { value: [{ kind: 'issue', id: 'ONE' }] }],
  ])
  const [thread] = await records.mutate<string>(place, 'server:runs', [{ mutationId: 'runs:thread', collection: 'agentSessions', id: 'thread', op: 'put', data: { title: 'Plan', issue: 'ONE', activities: [], runs: [] } }])
  assert.equal(thread?.status, 'applied')
  await say(place, 'reply', { who: 'mv', issue: 'ONE', text: 'History' })
  factOf(await agent.use('delete', { kind: 'issue', id: 'ONE', revision: 1, request_id: 'gone' }))
  assert.equal(await read(), undefined)
  await agent.narrow({ level: 'act' })
  assert.equal((await undo('gone')).content[0].text, MISSING)
  await agent.narrow({ level: 'full' })
  const sent = await undo('gone')
  factOf(sent)
  assert.match(sent.content[0].text, /gone for good/)
  assert.equal((await read())?.title, 'Original')
  assert.equal((await records.get(place, 'issues', 'child'))?.data?.parent, 'ONE')
  for (const [collection, id] of [['agentSessions', 'thread'], ['activity', 'reply'], ['inbox', 'notice']] as const) {
    assert.equal((await records.get<string>(place, collection, id))?.data?.['issue'], 'ONE')
  }
  assert.deepEqual((await records.get<string>(place, 'storeValues', 'favorites'))?.data?.['value'], [{ kind: 'issue', id: 'ONE' }])
})

test('a thousand finished issues return in batches', async t => {
  const { place, records, put, agent, undo } = await setup(t)
  const children = Array.from({ length: 999 }, (_, n) => ['issues', `child-${n}`, issue('Child', { parent: 'ONE', team: 'crew', project: 'launch' })] as const)
  for (let at = 0; at < children.length; at += 500) await put(place, children.slice(at, at + 500))
  factOf(await agent.use('save_issue', { id: 'ONE', status: 'done', request_id: 'finish' }))
  assert.equal(factOf(await undo('finish'))['changed'], 1000)
  assert.equal((await records.list(place, 'issues')).filter(row => row.data?.status === 'todo').length, 1000)
})

test('undo in a shared workspace preserves another person’s web permission', async t => {
  const { owner, c, save, undo, records, read } = await setup(t)
  const member = await c.join(owner, await c.person('Workshop'))
  await save()
  await records.allowWeb(member, 'ONE', { requestId: 'permission', allowed: true })
  const web = (await read())?.web
  assert.ok(web)
  factOf(await undo('edit'))
  assert.deepEqual((await read())?.web, web)
})

test('a later choice stands even when it matches an earlier title', async t => {
  const b = await setup(t)
  await b.save()
  await b.patch(b.place,'issues','ONE',{title:'Later',description:'Written'})
  await b.patch(b.place,'issues','ONE',{title:'New'})
  const result = factOf(await b.undo('edit'))
  const now = await b.read()
  assert.deepEqual([now?.title,now?.description,now?.priority,result['skipped']],['New','Written','low',['title','description']])
})

test('a newly filled description goes back to empty', async t => {
  const b = await setup(t)
  await b.save()
  factOf(await b.undo('edit'))
  assert.ok(!(await b.read())?.description)
})

test('a later team keeps its project rules', async t => {
  const b = await setup(t)
  factOf(await b.agent.use('save_issue',{id:'ONE',project:null,request_id:'move'}))
  await b.patch(b.place,'issues','ONE',{team:'quiet'})
  await b.undo('move')
  assert.equal((await b.read())?.project,null)
})

test('a project used by an initiative stays', async t => {
  const b = await setup(t)
  const {id} = factOf(await b.agent.use('save_project',{name:'Plan',team:'crew',request_id:'plan'}))
  await b.put(b.place,[['initiatives','list',{name:'List', projects:[id]}]])
  const result = await b.undo('plan')
  assert.ok(await b.records.get(b.place,'projects',String(id)),result.content[0].text)
})

test('a newer document version stays', async t => {
  const b = await setup(t)
  const {id,rev} = factOf(await b.agent.use('save_document',{title:'First',project:'launch',text:'Before'}))
  const after = factOf(await b.agent.use('save_document',{id,title:'Second',text:'After',revision:rev,request_id:'doc'}))
  factOf(await b.agent.use('save_document',{id,title:'Third',text:'Latest',revision:after['rev']}))
  assert.deepEqual(factOf(await b.undo('doc')), {changed:0,skipped:['title','body']})
})

test('project lists keep later additions', async t => {
  const b = await setup(t)
  factOf(await b.agent.use('save_project',{id:'launch',add_members:['me'],milestones:[{name:'First'}],request_id:'list'}))
  const get = async () => (await b.records.get(b.place,'projects','launch'))?.data
  await b.patch(b.place,'projects','launch',{members:['mv','second'],milestones:[...(await get())?.milestones ?? [],{id:'next',name:'Next'}]})
  const before = await get()
  factOf(await b.undo('list'))
  assert.deepEqual(await get(),before)
})

test('issue labels keep later additions', async t => {
  const b = await setup(t)
  await b.put(b.place,[['labels','first',{name:'First'}],['labels','second',{name:'Second'}]])
  factOf(await b.agent.use('save_issue',{id:'ONE',add_labels:['first'],request_id:'label'}))
  await b.patch(b.place,'issues','ONE',{labels:['first','second']})
  assert.deepEqual(factOf(await b.undo('label')),{changed:0,skipped:['labels']})
  assert.deepEqual((await b.read())?.labels,['first','second'])
})

test('one reversal from two surfaces', async t => {
  const b = await setup(t)
  await b.save()
  const [a,p] = await Promise.all([b.undo('edit'),b.c.page(b.owner,'POST',b.path+'/undo',{target:'edit'})])
  assert.equal(Number(!a.isError)+Number(p.status===200),1)
  assert.equal((await b.read())?.title,'Original')
})

test('a repeat keeps the original target', async t => {
  const b = await setup(t)
  await b.save()
  factOf(await b.undo('edit'))
  assert.equal((await b.undo('other')).isError,true)
})

test('a day and an empty log both leave the change in place', async t => {
  const b = await setup(t)
  await b.save()
  await b.c.db.query("update mcp_actions set done_at = clock_timestamp() - interval '24 hours' where request_id='edit'")
  assert.equal((await b.undo('edit')).isError,true)
  await b.c.db.query("update mcp_actions set done_at = clock_timestamp(), outcome = jsonb_set(outcome,'{records}','[]') where request_id='edit'")
  assert.equal((await b.undo('edit','empty')).isError,true)
  assert.equal((await b.read())?.title,'New')
})

test('the web choice stays personal across two restorations', async t => {
  const b = await setup(t)
  await b.save()
  await b.records.allowWeb(b.place,'ONE',{requestId:'permit',allowed:true})
  for (const request_id of ['one','two']) {
    const revision = (await b.records.get(b.place,'issues','ONE'))!.rev
    factOf(await b.agent.use('delete',{kind:'issue',id:'ONE',revision,request_id}))
    factOf(await b.undo(request_id,request_id+'back'))
    assert.ok(!(await b.read())?.web)
  }
})

test('another favourite stays while a deleted issue returns', async t => {
  const b = await setup(t)
  await b.put(b.place,[['storeValues','favorites',{value:[{kind:'issue',id:'ONE'}]}]])
  factOf(await b.agent.use('delete',{kind:'issue',id:'ONE',revision:1,request_id:'gone'}))
  await b.patch(b.place,'storeValues','favorites',{value:[{kind:'issue',id:'TWO'}]})
  const answer = await b.undo('gone')
  assert.equal((await b.read())?.title,'Original',answer.content[0].text)
})

test('a removed parent stays gone', async t => {
  const b = await setup(t)
  await b.put(b.place,[['issues','child',issue('Child',{parent:'ONE'})]])
  factOf(await b.agent.use('delete',{kind:'issue',id:'child',revision:1,request_id:'gone'}))
  await b.drop(b.place,'issues','ONE')
  assert.equal((await b.undo('gone')).isError,true)
})

test('an ended connection leaves undo to the person', async t => {
  const b = await setup(t)
  await b.save()
  await b.agent.end()
  assert.equal((await b.undo('edit')).isError,true)
})

test('guest and former member history reflects current access', async t => {
  const b = await setup(t)
  const member = await b.c.join(b.owner,await b.c.person('Workshop'))
  const agent = await b.connect(member)
  factOf(await agent.use('save_issue',{id:'ONE',expected:1,title:'Changed title',request_id:'edit'}))
  const {membersFor} = await import('../identity/testing/members.ts')
  const members = membersFor(b.c.db,b.place)
  const path = '/connections/'+agent.id
  await members.setRole(member.person,'Guest')
  await b.patch(b.place,'issues','ONE',{team:'quiet',project:null})
  assert.doesNotMatch(JSON.stringify((await b.c.page(member,'GET',path+'/actions')).body),/Changed title|ONE/)
  assert.notEqual((await b.c.page(member,'POST',path+'/undo',{target:'edit'})).status,200)
  await members.leave(member.person)
  assert.notEqual((await b.c.page(member,'GET',path+'/actions')).status,200)
})

test('an action stays locked while the history is compared',async t=>{
  const b=await setup(t)
  await b.save()
  const agent=b.records.forAgents
  const original=agent.compareAt
  let swept=-1
  agent.compareAt=async (...args)=>{
    swept=(await b.c.db.query("delete from mcp_actions where request_id in (select request_id from mcp_actions where request_id='edit' for update skip locked)")).rowCount
    return original(...args)
  }
  factOf(await b.undo('edit'))
  assert.equal(swept,0)
})

test('the switch is respected during reversal',async t=>{
  const b=await setup(t)
  await b.save()
  const agent=b.records.forAgents
  const original=agent.compareAt
  let ran=false
  agent.compareAt=async (...args)=>{
    ran=true
    Object.assign(b.c.platform.config.mcp,{mode:'off'})
    return original(...args)
  }
  const result=await b.c.page(b.owner,'POST',b.path+'/undo',{target:'edit'})
  assert.ok(ran)
  assert.equal((await b.c.page(b.owner,'GET',b.path+'/actions')).status,404)
  assert.equal((await b.read())?.title,'New',JSON.stringify(result))
})

test('history is only for the current workspace and person',async t=>{
  const b=await setup(t)
  await b.save()
  const other=await b.c.person('Workshop')
  const joined=await b.c.join(b.owner,other)
  for (const reader of [joined,other]) {
    assert.equal((await b.c.page(reader,'GET',b.path+'/actions')).status,404)
    assert.equal((await b.c.page(reader,'POST',b.path+'/undo',{target:'edit'})).status,404)
  }
})

test('a restored issue can be restored a second time with its number',async t=>{
  const b=await setup(t)
  for (const request_id of ['first','second']) {
    const revision=(await b.records.get(b.place,'issues','ONE'))!.rev
    factOf(await b.agent.use('delete',{kind:'issue',id:'ONE',revision,request_id}))
    factOf(await b.undo(request_id,request_id+'back'))
    assert.equal((await b.read())?.title,'Original')
  }
})

for (const mode of ['edit','delete','project']) test('document permission after '+mode,async t=>{
  const b=await setup(t)
  const {id,rev} = factOf(await b.agent.use('save_document',{title:'First',project:'launch',text:'Before'}))
  factOf(await b.agent.use('save_document',{id,title:'Second',text:'After',revision:rev,request_id:'doc'}))
  const response=await b.c.visit(b.owner,'POST','/documents/'+id+'/web',{allowed:true,requestId:'permit',seen:10})
  assert.ok(response.status<300,JSON.stringify(response))
  const get=()=>b.records.get(b.place,'documents',String(id))
  const doc=await get()
  const web=doc?.data?.web
  assert.ok(web)
  if(mode==='edit'){
    factOf(await b.undo('doc'))
    assert.deepEqual((await get())?.data?.web,web)
  }else{
    const target=mode==='delete'?{kind:'document',id,revision:doc?.rev}:{kind:'project',id:'launch',revision:1}
    factOf(await b.agent.use('delete',{...target,request_id:'gone'}))
    const before=(await get())?.data?.web
    factOf(await b.undo('gone'))
    assert.deepEqual((await get())?.data?.web ?? null,before ?? null)
  }
})

test('a later agent change returns earlier marked words',async t=>{
  const b=await setup(t)
  await b.save()
  const before=await b.read()
  factOf(await b.agent.use('save_issue',{id:'ONE',expected:2,title:'Other',request_id:'words'}))
  factOf(await b.undo('words'))
  const now=await b.read()
  assert.deepEqual([now?.title,now?.agentWords,now?.outside],[before?.title,before?.agentWords,true])
})

test('a closed issue has no number in history',async t=>{
  const b=await setup(t)
  factOf(await b.agent.use('save_issue',{id:'ONE',expected:1,title:'Closed title',request_id:'edit-ONE'}))
  await b.patch(b.place,'issues','ONE',{importedPrivate:true,project:null})
  const list=await b.c.page(b.owner,'GET',b.path+'/actions')
  assert.doesNotMatch(JSON.stringify(list.body),/Closed title|ONE/)
})
