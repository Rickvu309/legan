import { AGENTS_HOST } from './testing/standInAgents.ts'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { LINES, listening, twoAccounts } from './testing/addresses.ts'
import saved from './testing/baseline.json' with { type: 'json' }
import { standInComputer } from './testing/standInComputer.ts'

const output:string[]=[]
const report=(...args:unknown[])=>output.push(args.join(' '))
const jobs: [number,()=>unknown][] = []
const start = performance.now()
const two = await twoAccounts({ mcp: {mode:'off',host:AGENTS_HOST}, every:(ms,job)=>jobs.push([ms,job]) })
report('BOOT',Math.round(performance.now()-start),jobs.map(x=>x[0]).join(','))
const { platform, channels, first: person, fresh } = two

const QUERIES: Readonly<Record<string, string>> = { '/runs/tokens': '?from=2026-12-10&days=7&zone=UTC', '/sync/project-history': '?zone=UTC' }
const paragraph = (text: string) => ({ id: 'b1', type: 'p', text })
const masked = (text: string) => text.replace(/\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g, '<uuid>').replace(/\b([a-z]+)_[0-9A-HJKMNP-TV-Z]{26}\b/g, '$1_<id>').replace(/\bsess_[0-9a-f]{32}\b/g, 'sess_<id>').replace(/"person":"[0-9a-f]{32}"/g, '"person":"<mark>"').replace(/task\+v-[a-z2-7]+/g, 'task+v-<id>').replace(/\b\d+\.\d+\.\d+\b/g, '<version>')
const digest = (text: string) => createHash('sha256').update(masked(text)).digest('hex').slice(0, 16)

test('A8 a person alone in a workspace gets the saved answer from each address', async t => {
  t.after(()=>{for(const line of output)t.diagnostic('Measured: '+line)})
  const answers: Record<string, string> = {}
  const keep = (name: string, status: number, text: string) => {
    answers[name] = `${status} ${text}`
  }
  const write = async (name: string, path: string, body: object) => {
    const { status, text } = await person.ask('POST', { path, body })
    assert.ok(status < 300, `${name} answered ${status}: ${text}`)
    keep(name, status, text)
  }

  await write('POST /auth/workspace', '/auth/workspace', { name: 'Alone', slug: 'alone' })
  const records = [
    ['teams', 'studio', { id: 'studio', name: 'Studio', access: 'invite', members: ['mv'] }],
    ['projects', 'launch', { id: 'launch', name: 'Launch', team: 'studio', members: ['mv'] }],
    ['issues', 'STU-1', { title: 'Plan it', status: 'todo', team: 'studio', project: 'launch', priority: 'none', assignee: 'mv', creator: 'mv', labels: [] }],
    ['issues', 'STU-2', { title: 'Imported', status: 'todo', team: null, project: null, priority: 'none', assignee: null, creator: null, labels: [], importedPrivate: true }],
    ['documents', 'draft', { owner: 'mv', title: 'Draft', body: [paragraph('First')], draft: true }],
    ['documents', 'other', { owner: 'somebody', title: 'Of somebody', body: [paragraph('Second')], visibility: 'Restricted' }],
    ['storeValues', 'settings', { value: { username: 'alone' } }],
    ['inbox', 'notice', { issue: 'STU-1', who: 'mv', kind: 'mention', line: 'Look', read: false, archived: false, snoozed: null }],
    ['kindWithoutReader', 'one', { title: 'Kept' }],
  ] as const
  await write('POST /sync/mutations', '/sync/mutations', { mutations: records.map(([collection, id, data]) => ({ mutationId: fresh(), collection, id, op: 'put', data })) })
  await write('POST /documents/draft/save', '/documents/draft/save', { requestId: fresh(), baseRev: 1, title: 'Draft', body: [paragraph('Third')], newVersion: true })
  const form = new FormData()
  form.set('file', new Blob(['Words of a file'], { type: 'text/plain' }), 'notes.txt')
  const file = (await person.ok<{ id: string }>('POST', '/files', form)).id
  await standInComputer(two, person, 'Desk')
  await person.ok('POST', '/channels/app/messages', { id: 'message-alone', text: 'Remember: the door is blue', seen: null })
  platform.clock.advance(2100)
  while (await channels.processNext()) {}
  await platform.outbox.drain()

  const listed = LINES.filter(({ route, who }) => who === 'signed-in' && route.startsWith('GET ') && !route.includes(':') && !route.endsWith('/stream')).map(({ route }) => route.replace('GET /api', ''))
  for (const path of [...listed, '/documents/draft/versions', '/documents/draft/versions/1']) {
    const { status, text } = await person.ask('GET', { path: path + (QUERIES[path] ?? '') })
    keep(`GET ${path}`, status, text)
  }
  for (const [name, path] of [['GET /files/:id', `/files/${file}`], ['GET /files/:id/text', `/files/${file}/text`]] as const) {
    const { status, text } = await person.ask('GET', { path })
    keep(name, status, text)
  }
  keep('GET /sync/stream', 200, await listening(two, person, '/sync/stream?after=0', async () => {}, 'event: ready'))

  for (const word of ['Of somebody', 'Imported', 'Kept', 'Third']) assert.ok(answers['GET /sync/snapshot']?.includes(word), word)
  assert.equal(answers['GET /auth/invitations'], '404 {"error":{"code":"not_found","message":"Nothing is here."}}')
  const previous = platform.config.invitesOpenFor
  t.after(() => {
    platform.config.invitesOpenFor = previous
  })
  platform.config.invitesOpenFor = 'all'
  const inbox = await person.ask('GET', { path: '/auth/invitations' })
  assert.equal(inbox.status, 200)
  assert.deepEqual(JSON.parse(inbox.text), { name: null, invitations: [] })
  const digests = Object.fromEntries(Object.entries(answers).map(([name, text]) => [name, digest(text)]))
  for(const path of ['/grants','/grants/connections']) {
    const result=await person.ask('GET',{path})
    report('PAGE',path,result.status,digest(result.text))
    delete digests['GET '+path]
    delete answers['GET '+path]
  }
  for(const [,job] of jobs) await job()
  const counts=[]
  for(const {tablename} of (await platform.db.query<{tablename:string}>("select tablename from pg_tables where schemaname=current_schema() order by 1")).rows){
    const n=(await platform.db.query<{count:string}>('select count(*) from "'+tablename+'"')).rows[0]!.count
    if(+n || /^(grants|mcp)/.test(tablename)) counts.push(tablename+'='+n)
  }
  report('ROWS',counts.join(','))
  report('ANSWERS',Object.keys(digests).length)
  const known: Readonly<Record<string, string>> = saved
  for (const [name, text] of Object.entries(answers)) if (known[name] !== digests[name]) t.diagnostic(`${name} answered ${masked(text)}`)
  assert.deepEqual(digests, known, 'server/src/testing/baseline.json keeps one digest for each answer. Change a line only when the answer to a person alone is meant to change.')
})
