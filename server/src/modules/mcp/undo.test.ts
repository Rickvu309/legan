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
  const body = (await records.get(place, 'documents', String(id)))?.data?.body
  factOf(await agent.use('save_document', { id, title: 'Second', text: 'After', revision: rev, request_id: 'doc' }))
  const versions = () => records.list(place, 'documentVersions')
  const before = await versions()
  factOf(await undo('doc', 'back'))
  assert.equal((await records.get(place, 'documents', String(id)))?.data?.title, 'First')
  assert.deepEqual((await records.get(place, 'documents', String(id)))?.data?.body, body)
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
  await b.patch(b.place, 'issues', 'ONE', { title: 'Later', description: 'Written' })
  await b.patch(b.place, 'issues', 'ONE', { title: 'New' })
  const result = factOf(await b.undo('edit'))
  const now = await b.read()
  assert.deepEqual([now?.title, now?.description, now?.priority, result['skipped']], ['New', 'Written', 'low', ['title', 'description']])
})

test('a later team keeps its project rules', async t => {
  const b = await setup(t)
  factOf(await b.agent.use('save_issue', { id: 'ONE', project: null, request_id: 'move' }))
  await b.patch(b.place, 'issues', 'ONE', { team: 'quiet' })
  assert.deepEqual(factOf(await b.undo('move'))['skipped'], ['project'])
  assert.equal((await b.read())?.project, null)
})

test('a project used by an initiative stays', async t => {
  const b = await setup(t)
  const { id } = factOf(await b.agent.use('save_project', { name: 'Plan', team: 'crew', request_id: 'plan' }))
  await b.put(b.place, [['initiatives', 'list', { name: 'List', projects: [id] }]])
  const result = await b.undo('plan')
  assert.match(result.content[0].text, /new work/)
  assert.ok(await b.records.get(b.place, 'projects', String(id)), result.content[0].text)
})

test('the web choice stays personal across two restorations', async t => {
  const b = await setup(t)
  await b.save()
  for (const request_id of ['one', 'two']) {
    await b.records.allowWeb(b.place, 'ONE', { requestId: 'permit-' + request_id, allowed: true })
    const revision = (await b.records.get(b.place, 'issues', 'ONE'))!.rev
    factOf(await b.agent.use('delete', { kind: 'issue', id: 'ONE', revision, request_id }))
    if (request_id === 'one') factOf(await b.undo(request_id, 'back'))
    else assert.equal((await b.c.page(b.owner, 'POST', b.path + '/undo', { target: request_id })).status, 200)
    assert.ok(!(await b.read())?.web)
  }
})

test('another favourite stays while a deleted issue returns', async t => {
  const b = await setup(t)
  await b.put(b.place, [['storeValues', 'favorites', { value: [{ kind: 'issue', id: 'ONE' }] }]])
  factOf(await b.agent.use('delete', { kind: 'issue', id: 'ONE', revision: 1, request_id: 'gone' }))
  await b.patch(b.place, 'storeValues', 'favorites', { value: [{ kind: 'issue', id: 'TWO' }] })
  const answer = await b.undo('gone')
  assert.match(answer.content[0].text, /Kept later changes/)
  assert.deepEqual((await b.records.get<string>(b.place, 'storeValues', 'favorites'))?.data?.['value'], [{ kind: 'issue', id: 'TWO' }])
  assert.equal((await b.read())?.title, 'Original', answer.content[0].text)
})

test('a later priority stays', async t => {
  const b = await setup(t)
  await b.save()
  await b.patch(b.place, 'issues', 'ONE', { priority: 'urgent' })
  assert.deepEqual(factOf(await b.undo('edit'))['skipped'], ['priority'])
  assert.equal((await b.read())?.priority, 'urgent')
})

for (const mode of ['edit', 'delete']) test('expiry at the end rolls back ' + mode, async t => {
  const b = await setup(t)
  const agent = b.records.forAgents
  const expire = (tx: Parameters<typeof agent.compareAt>[0]) => tx.query("update mcp_actions set done_at = clock_timestamp() - interval '25 hours' where request_id = $1", [mode])
  if (mode === 'edit') {
    await b.save()
    const compare = agent.compareAt
    agent.compareAt = async (...args) => {
      await expire(args[0])
      return compare(...args)
    }
  } else {
    factOf(await b.agent.use('delete', { kind: 'issue', id: 'ONE', revision: 1, request_id: mode }))
    const returning = agent.returning
    agent.returning = async (...args) => {
      await expire(args[0])
      return returning(...args)
    }
  }
  assert.equal((await b.undo(mode)).isError, true)
  assert.equal((await b.read())?.title, mode === 'edit' ? 'New' : undefined)
})

for (const mode of ['edited', 'working']) test('a created project stays when ' + mode, async t => {
  const b = await setup(t)
  const id = String(factOf(await b.agent.use('save_project', { name: 'Plan', team: 'crew', request_id: 'made' }))['id'])
  if (mode === 'edited') await b.patch(b.place, 'projects', id, { name: 'Later' })
  else await b.run('ses-1', { projectId: id })
  assert.match((await b.undo('made')).content[0].text, /new work/)
  assert.ok(await b.records.get(b.place, 'projects', id))
})

test('a deletion between changes prevents undo across lifetimes', async t => {
  const b = await setup(t)
  await b.save()
  factOf(await b.agent.use('delete', { kind: 'issue', id: 'ONE', revision: 2, request_id: 'gone' }))
  factOf(await b.undo('gone'))
  assert.equal((await b.undo('edit', 'old')).isError, true)
  assert.equal((await b.read())?.title, 'New')
})

test('only the matching deleted revision can return', async t => {
  const b = await setup(t)
  for (const request_id of ['first', 'second']) {
    const revision = (await b.records.get(b.place, 'issues', 'ONE'))!.rev
    factOf(await b.agent.use('delete', { kind: 'issue', id: 'ONE', revision, request_id }))
    if (request_id === 'first') factOf(await b.undo('first'))
  }
  await b.c.db.query("update mcp_actions set undone_at = null where request_id = 'first'")
  assert.equal((await b.undo('first', 'stale')).isError, true)
  assert.equal(await b.read(), undefined)
})

test('Settings lists a disconnected connection with history', async t => {
  const b = await setup(t)
  await b.save()
  await b.agent.end()
  const { body } = await b.c.page(b.owner, 'GET', '/connections?history=yes')
  assert.equal(body.connections[0]?.id, b.agent.id)
  assert.ok(body.connections[0]?.endedAt)
})

for (const mode of ['edit', 'delete', 'project']) test('document permission after ' + mode, async t => {
  const b = await setup(t)
  const { id, rev } = factOf(await b.agent.use('save_document', { title: 'First', project: 'launch', text: 'Before' }))
  factOf(await b.agent.use('save_document', { id, title: 'Second', text: 'After', revision: rev, request_id: 'doc' }))
  const response = await b.c.visit(b.owner, 'POST', '/documents/' + id + '/web', { allowed: true, requestId: 'permit', seen: 10 })
  assert.ok(response.status < 300, JSON.stringify(response))
  const get = () => b.records.get(b.place, 'documents', String(id))
  const doc = await get()
  const web = doc?.data?.web
  assert.ok(web)
  if (mode === 'edit') {
    factOf(await b.undo('doc'))
    assert.deepEqual((await get())?.data?.web, web)
  } else {
    const target = mode === 'delete' ? { kind: 'document', id, revision: doc?.rev } : { kind: 'project', id: 'launch', revision: 1 }
    factOf(await b.agent.use('delete', { ...target, request_id: 'gone' }))
    const before = (await get())?.data?.web
    factOf(await b.undo('gone'))
    assert.deepEqual((await get())?.data?.web ?? null, before ?? null)
  }
})

test('a child keeps its new title and another child keeps its new parent', async t => {
  const b = await setup(t)
  await b.put(b.place, [
    ['issues', 'other', issue('Other')],
    ['issues', 'left', issue('Left', { parent: 'ONE' })],
    ['issues', 'right', issue('Right', { parent: 'ONE' })],
  ])
  factOf(await b.agent.use('delete', { kind: 'issue', id: 'ONE', revision: 1, request_id: 'gone' }))
  await b.patch(b.place, 'issues', 'left', { title: 'Later' })
  await b.patch(b.place, 'issues', 'right', { parent: 'other' })
  assert.match((await b.undo('gone')).content[0].text, /Kept later changes/)
  const left = (await b.records.get(b.place, 'issues', 'left'))?.data
  assert.deepEqual([left?.title, left?.parent], ['Later', 'ONE'])
  assert.equal((await b.records.get(b.place, 'issues', 'right'))?.data?.parent, 'other')
})

test('a project stays while work is active before a link exists', async t => {
  const b = await setup(t)
  const id = String(factOf(await b.agent.use('save_project', { name: 'Plan', team: 'crew', request_id: 'made' }))['id'])
  t.mock.method(b.runs, 'isWorkingOn', async (_tx: unknown, _workspace: unknown, about: { project?: string }) => about.project === id)
  assert.match((await b.undo('made')).content[0].text, /new work/)
  assert.ok(await b.records.get(b.place, 'projects', id))
})

test('work linked to a created record prevents its removal', async t => {
  const b = await setup(t)
  const create = async (request_id: string, kind: string) => {
    const sent = kind === 'issue' ? await b.agent.use('save_issue', { title: request_id, team: 'crew', request_id })
      : kind === 'project' ? await b.agent.use('save_project', { name: request_id, team: 'crew', request_id })
        : await b.agent.use('save_document', { title: request_id, project: 'launch', text: 'Plan', request_id })
    return String(factOf(sent)['id'])
  }
  const links = [
    ['issue', 'documents', (id: string) => ({ title: 'Note', body: [{ type: 'issue', ref: id }] })],
    ['issue', 'storeValues', (id: string) => ({ value: [{ kind: 'issue', id }] })],
    ['document', 'projects', (id: string) => ({ name: 'Links', resources: [id] })],
    ['document', 'issues', (id: string) => issue('Links', { links: [id] })],
    ['document', 'library', (id: string) => ({ doc: id })],
    ['document', 'storeValues', (id: string) => ({ value: [id] })],
    ['project', 'initiatives', (id: string) => ({ name: 'List', projects: [id] })],
    ['project', 'issues', (id: string) => issue('Work', { project: id })],
  ] as const
  for (const [kind, collection, data] of links) {
    const target = kind + '-' + collection
    const id = await create(target, kind)
    const key = collection === 'storeValues' ? kind === 'issue' ? 'favorites' : 'pins' : 'link-' + target
    await b.put(b.place, [[collection, key, data(id)]])
    assert.match((await b.undo(target, 'undo-' + target)).content[0].text, /new work/, target)
  }
})

test('a missing label and a parent that would make a cycle are kept out', async t => {
  const b = await setup(t)
  await b.put(b.place, [['labels', 'old', { name: 'Old' }], ['issues', 'above', issue('Above')]])
  await b.patch(b.place, 'issues', 'ONE', { labels: ['old'], parent: 'above' })
  factOf(await b.agent.use('save_issue', { id: 'ONE', expected: 2, parent: null, remove_labels: ['old'], title: 'New', request_id: 'move' }))
  await b.drop(b.place, 'labels', 'old')
  await b.patch(b.place, 'issues', 'above', { parent: 'ONE' })
  assert.deepEqual(factOf(await b.undo('move'))['skipped'], ['parent', 'labels'])
  assert.equal((await b.read())?.title, 'Original')
})
test('Replay a later choice stands even when it matches an earlier title', async t => {
  const b = await setup(t)
  await b.save()
  await b.patch(b.place,'issues','ONE',{title:'Later',description:'Written'})
  await b.patch(b.place,'issues','ONE',{title:'New'})
  const result = factOf(await b.undo('edit'))
  const now = await b.read()
  assert.deepEqual([now?.title,now?.description,now?.priority,result['skipped']],['New','Written','low',['title','description']])
})

test('Replay a later team keeps its project rules', async t => {
  const b = await setup(t)
  factOf(await b.agent.use('save_issue',{id:'ONE',project:null,request_id:'move'}))
  await b.patch(b.place,'issues','ONE',{team:'quiet'})
  await b.undo('move')
  assert.equal((await b.read())?.project,null)
})

test('Replay a project used by an initiative stays', async t => {
  const b = await setup(t)
  const {id} = factOf(await b.agent.use('save_project',{name:'Plan',team:'crew',request_id:'plan'}))
  await b.put(b.place,[['initiatives','list',{name:'List', projects:[id]}]])
  const result = await b.undo('plan')
  assert.ok(await b.records.get(b.place,'projects',String(id)),result.content[0].text)
})

test('Replay the web choice stays personal across two restorations', async t => {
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

test('Replay another favourite stays while a deleted issue returns', async t => {
  const b = await setup(t)
  await b.put(b.place,[['storeValues','favorites',{value:[{kind:'issue',id:'ONE'}]}]])
  factOf(await b.agent.use('delete',{kind:'issue',id:'ONE',revision:1,request_id:'gone'}))
  await b.patch(b.place,'storeValues','favorites',{value:[{kind:'issue',id:'TWO'}]})
  const answer = await b.undo('gone')
  assert.equal((await b.read())?.title,'Original',answer.content[0].text)
})

test('Replay the switch is respected during reversal',async t=>{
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

for (const mode of ['edit','delete','project']) test('Replay document permission after '+mode,async t=>{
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

test('Replay a closed issue has no number in history',async t=>{
  const b=await setup(t)
  factOf(await b.agent.use('save_issue',{id:'ONE',expected:1,title:'Closed title',request_id:'edit-ONE'}))
  await b.patch(b.place,'issues','ONE',{importedPrivate:true,project:null})
  const list=await b.c.page(b.owner,'GET',b.path+'/actions')
  assert.doesNotMatch(JSON.stringify(list.body),/Closed title|ONE/)
})

for(const order of ['first','last','again']) test('successive choices '+order,async t=>{
 const b=await setup(t)
 for(const [index,title] of (order==='again'?['First','Next','First']:['First','Next']).entries()) factOf(await b.agent.use('save_issue',{id:'ONE',title,expected:index+1,request_id:'edit'+index}))
 if(order==='last') factOf(await b.undo('edit1','u1'))
 const result=await b.undo('edit0','u0')
 assert.deepEqual(factOf(result),{changed:0,skipped:['title']})
 if(order==='first') factOf(await b.undo('edit1','u1'))
 assert.equal((await b.read())?.title,'First')
})

test('the person writing during comparison keeps the final word',async t=>{
 const b=await setup(t)
 await b.save()
 const agent=b.records.forAgents
 const compare=agent.compareAt
 const ready=Promise.withResolvers<void>()
 const later=ready.promise.then(()=>b.patch(b.place,'issues','ONE',{title:'Final'}))
 agent.compareAt=async(...args)=>{
   const found=await compare(...args)
   ready.resolve()
   await new Promise(r=>setTimeout(r,120))
   return found
 }
 const answer=await b.undo('edit')
 await later
 assert.ok(later)
 assert.equal((await b.read())?.title,'Final',answer.content[0].text)
})

test('a person restoring a document version keeps the body',async t=>{
 const b=await setup(t)
 const {id,rev}=factOf(await b.agent.use('save_document',{title:'Draft',project:'launch',text:'Before'}))
 const {version,rev:baseRev}=factOf(await b.agent.use('save_document',{id,revision:rev,text:'New',request_id:'edit'}))
 const post=async(path:string,data:object)=>{
   const result=await b.c.visit(b.owner,'POST','/documents/'+id+path,data)
   assert.equal(result.status,200,JSON.stringify(result.body))
 }
 await post('/save',{requestId:'later',baseRev,body:[{type:'p',id:'p',text:'Later'}],newVersion:true})
 await post('/versions/'+version+'/restore',{requestId:'restore'})
 const body=async()=>(await b.records.get(b.place,'documents',String(id)))?.data?.body
 const before=await body()
 assert.match(JSON.stringify(before),/New/)
 assert.deepEqual(factOf(await b.undo('edit')),{changed:0,skipped:['body']})
 assert.deepEqual(await body(),before)
})

test('a new permission after a restore survives a later edit reversal',async t=>{
 const b=await setup(t)
 await b.save()
 factOf(await b.agent.use('delete',{kind:'issue',id:'ONE',revision:2,request_id:'gone'}))
 factOf(await b.undo('gone'))
 const expected=(await b.records.get(b.place,'issues','ONE'))!.rev
 factOf(await b.agent.use('save_issue',{id:'ONE',title:'Other',expected,request_id:'other'}))
 await b.records.allowWeb(b.place,'ONE',{requestId:'permission',allowed:true})
 const web=(await b.read())?.web
 assert.ok(web)
 factOf(await b.undo('other','u2'))
 assert.deepEqual((await b.read())?.web,web)
})

for(const collection of ['teams','storeValues','documents','drafts','updates','projects','agentSessions','runs','activity','issues','library']) test('a document used in '+collection+' stays',async t=>{
 const b=await setup(t)
 const id=String(factOf(await b.agent.use('save_document',{title:'Draft',project:'launch',text:'Before',request_id:'made'}))['id'])
 const homeSections=[{id:'section',name:'Files',items:[{id:'entry',doc:id}]}]
 const links=[{type:'doc',id}]
 const data:Record<string,Record<string,unknown>>={
 teams:{homeSections},storeValues:{value:{name:'Workspace',homeSections}},documents:{title:'Other',body:[{type:'doc',ref:id}]},drafts:{links},updates:{kind:'project',target:'launch',links},projects:{name:'More',descriptionBody:[{type:'doc',ref:id}]},agentSessions:{title:'Thread',documents:[id],activities:[],runs:[]},runs:{title:'Chat',sources:[id]},activity:{issue:'ONE',kind:'comment',document:id,text:'Note'},issues:issue('Other',{document:id}),library:{doc:id}}
 const row=data[collection]!
 if(collection==='teams') await b.patch(b.place,collection,'crew',row)
 else if(collection==='runs') await b.put(b.place,[['runs','chat',{kind:'chat',messages:[],...row}]])
 else if(['agentSessions','runs'].includes(collection)){
   const [result]=await b.records.mutate<string>(b.place,'server:runs',[{mutationId:'runs:one',collection,id:'one',data:row,op:'put'}])
   assert.equal(result?.status,'applied')
 }else await b.put(b.place,[[collection,collection==='storeValues'?'workspace':'other',row]])
 const answer=await b.undo('made')
 if(collection==='teams'||collection==='storeValues')assert.ok(JSON.stringify((await b.records.get<string>(b.place,collection,collection==='teams'?'crew':'workspace'))?.data).includes(id),'link kept')
 assert.ok(await b.records.get(b.place,'documents',id),answer.content[0].text)
})

test('changes to several related rows are reported separately',async t=>{
 const b=await setup(t)
 await b.put(b.place,[['issues','left',issue('Left',{parent:'ONE'})],['issues','right',issue('Right',{parent:'ONE'})],['issues','other',issue('Other')],['storeValues','favorites',{value:[{kind:'issue',id:'ONE'}]}]])
 factOf(await b.agent.use('delete',{kind:'issue',id:'ONE',revision:1,request_id:'gone'}))
 await b.patch(b.place,'issues','left',{parent:'other'})
 await b.patch(b.place,'issues','right',{title:'Later'})
 await b.patch(b.place,'storeValues','favorites',{value:[{kind:'issue',id:'other'}]})
 const result=await b.undo('gone')
 factOf(result)
 assert.equal((await b.records.get(b.place,'issues','left'))?.data?.parent,'other')
 assert.equal((await b.records.get(b.place,'issues','right'))?.data?.title,'Later')
 assert.equal((await b.records.get(b.place,'issues','right'))?.data?.parent,'ONE')
 assert.match(result.content[0].text,/parent.*fav|fav.*parent/i)
})

test('moved issue distinguishes unavailable choices from later edits',async t=>{
 const b=await setup(t)
 await b.put(b.place,[['labels','old',{name:'Old'}],['issues','above',issue('Above',{team:'crew',project:'launch'})]])
 await b.patch(b.place,'projects','launch',{milestones:[{id:'m',name:'Milestone'}]})
 await b.patch(b.place,'issues','ONE',{labels:['old'],parent:'above'})
 factOf(await b.agent.use('save_issue',{id:'ONE',expected:2,project:null,parent:null,remove_labels:['old'],request_id:'move'}))
 await b.patch(b.place,'issues','ONE',{team:'quiet'})
 await b.drop(b.place,'labels','old')
 const result=await b.undo('move')
 const now=await b.read()
 assert.equal(now?.project,null)
 assert.deepEqual(now?.labels,[])
 assert.match(result.content[0].text,/unavailable|no longer|team/i)
})

test('closed old links stay unnamed',async t=>{
 const b=await setup(t)
 await b.put(b.place,[['issues','old-parent',issue('Old title',{team:'crew',project:'launch'})]])
 await b.patch(b.place,'issues','ONE',{parent:'old-parent'})
 factOf(await b.agent.use('save_issue',{id:'ONE',parent:null,expected:2,title:'Title',request_id:'change'}))
 await b.patch(b.place,'issues','old-parent',{importedPrivate:true,project:null})
 const answer=await b.undo('change')
 assert.deepEqual(factOf(answer),{changed:1,skipped:['parent']})
 assert.doesNotMatch(JSON.stringify(answer),/old-parent|Old title/)
})

test('a document moved after its project was removed keeps the new team',async t=>{
 const b=await setup(t)
 await b.put(b.place,[['projects','other',{name:'Other',team:'quiet',members:[]}]])
 const {id}=factOf(await b.agent.use('save_document',{title:'Draft',project:'launch',text:'Text'}))
 factOf(await b.agent.use('delete',{kind:'project',id:'launch',revision:1,request_id:'gone'}))
 await b.patch(b.place,'documents',String(id),{project:'other',team:'quiet',visibility:'Workspace'})
 const answer=await b.undo('gone')
 const now=(await b.records.get(b.place,'documents',String(id)))?.data
 assert.deepEqual([now?.team,now?.project,now?.visibility],['quiet','other','Workspace'],answer.content[0].text)
})

for(const collection of ['documents','updates','drafts','issues','inbox','reviews','agentSessions','runs','projects'])test('created issue in '+collection,async t=>{
 const b=await setup(t)
 const id=String(factOf(await b.agent.use('save_issue',{title:'Made',team:'crew',request_id:'made'}))['id'])
 const links=[{type:'issue',id}]
 const data:Record<string,Record<string,unknown>>={documents:{title:'Other',copiedFor:[id]},updates:{kind:'project',target:'launch',links},drafts:{links},projects:{name:'Project',descriptionBody:[{type:'issue',ref:id}]},issues:issue('Child',{parent:id}),inbox:{kind:'run',issue:id,line:'Done',read:true},reviews:{issue:id},agentSessions:{title:'Thread',issue:id,activities:[],runs:[]},runs:{title:'Chat',kind:'chat',messages:[{cites:[{kind:'issue',id}]}]}}
 if(collection==='agentSessions'){
   const [result]=await b.records.mutate<string>(b.place,'server:runs',[{mutationId:'runs:one',collection,id:'one',data:data[collection]!,op:'put'}])
   assert.equal(result?.status,'applied')
 }else await b.put(b.place,[[collection,'other',data[collection]!]])
 const answer=await b.undo('made')
 assert.ok(await b.records.get(b.place,'issues',id),answer.content[0].text)
})
