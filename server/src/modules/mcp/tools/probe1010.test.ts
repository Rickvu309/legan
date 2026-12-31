import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { membersFor } from '../../identity/testing/members.ts'
import { deskOf, issue } from '../testing/office.ts'

type Data = Record<string, any>
const out: string[] = []
const say = (name: string, value: unknown) => out.push(`${name} => ${typeof value === 'string' ? value : JSON.stringify(value)}`.slice(0, 1500))
const text = (sent: any) => `${sent.isError ? 'REFUSED ' : 'OK '}${String(sent.content[0].text).slice(0, 700)}`
const id = (sent: any) => String(sent.structuredContent?.id)
const probe = (name: string, run: (t: TestContext) => Promise<void>) => test(name, { timeout: 240_000 }, async t => {
  try { await run(t) } catch (error) { say(`${name} THREW`, String((error as Error).stack).slice(0, 900)) }
})

async function studio(t: TestContext) {
  const desk = await deskOf(t)
  const { put, place, records, c } = desk
  await put(place, [
    ['teams', 'crew', { name: 'Crew', key: 'OPS', access: 'open', members: ['mv'], joined: true }],
    ['teams', 'shop', { name: 'Shop', key: 'SHO', access: 'open', members: [], joined: false }],
    ['teams', 'old', { name: 'Old', key: 'OLD', access: 'open', members: ['mv'], joined: true, archived: true }],
    ['projects', 'fair', { name: 'Fair', team: 'shop', status: 'active', members: [] }],
    ['labels', 'email', { name: 'Email', color: '#000000' }],
    ['issues', 'OPS-1', issue('Desk', { team: 'crew', project: 'launch' })],
    ['issues', 'OLD-1', issue('Past', { team: 'old', project: 'fair' })],
    ['issues', 'QUI-1', issue('Shut', { team: 'quiet' })],
  ])
  const data = async (key: string, kind = 'issues') => (await records.get<string>(place, kind, key))?.data as Data | undefined
  const write = (by: any, mutations: unknown[]) => c.visit(by, 'POST', '/sync/mutations', { mutations })
  return { ...desk, data, write }
}

probe('A limited, parent in an archived team, project of a team not joined', async t => {
  const { owner, connect, data } = await studio(t)
  const { use } = await connect(owner, { level: 'act', projects: ['fair'] })
  say('A listed teams', text(await use('save_issue', { title: 'x', team: 'nowhere', project: 'fair' })))
  const sent = await use('save_issue', { title: 'Below', parent: 'OLD-1' })
  say('A sent', text(sent))
  say('A stored', { team: (await data(id(sent)))?.['team'], project: (await data(id(sent)))?.['project'] })
})

probe('B who is told', async t => {
  const { c, owner, place, connect, records, put } = await studio(t)
  const joined = await c.join(owner, await c.person('Workshop'))
  await put(place, [['people', joined.person, { name: 'Linh', role: 'Member' }]])
  const outbox = async () => (await c.db.query<{ n: number }>('select count(*)::int as n from platform_outbox').catch(() => ({ rows: [{ n: -1 }] }))).rows[0]?.n
  const tables = (await c.db.query<{ t: string }>("select table_name as t from information_schema.tables where table_schema='public' and (table_name like '%outbox%' or table_name like '%mail%' or table_name like '%run%' )")).rows.map(r => r.t)
  const before = [(await records.list<string>(place, 'inbox')).length, await outbox()]
  const { use } = await connect(owner, { level: 'suggest' })
  const at = Date.now()
  let done = 0
  for (let n = 0; n < 60; n++) if (!(await use('comment', { issue: 'OPS-1', text: `@Legan @Linh /new build this ${n}` })).isError) done++
  for (let n = 0; n < 60; n++) if (!(await use('save_issue', { title: `@Linh ${n}`, assignee: joined.person })).isError) done++
  say('B', { done, ms: Date.now() - at, before, after: [(await records.list<string>(place, 'inbox')).length, await outbox()], runs: (await records.list<string>(place, 'agentRuns')).length, tables })
})

probe('C a page that was offline', async t => {
  const { c, owner, connect, data, write } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const agent = await use('save_issue', { title: 'From the agent', team: 'crew', description: 'agent words' })
  const mine = { id: 'OPS-2', title: 'Written offline', description: 'person words', team: 'crew', status: 'backlog', priority: 'none', assignee: 'mv', creator: 'mv', labels: [], project: null, parent: null, links: [] }
  const line = { id: 'act-off', issue: 'OPS-2', kind: 'event', who: 'mv', text: 'created the issue', at: '2026-12-31T00:00:00.000Z' }
  const res = await write(owner, [{ mutationId: 'off-1', op: 'put', collection: 'issues', id: 'OPS-2', baseRev: 0, data: mine }])
  say('C agent id', id(agent))
  say('C page answer', { status: res.status, result: res.body?.results?.[0]?.status, record: res.body?.results?.[0]?.record?.data?.title })
  say('C stored OPS-2', { title: (await data('OPS-2'))?.['title'], description: (await data('OPS-2'))?.['description'] })
  const again = await write(owner, [{ mutationId: 'off-2', op: 'put', collection: 'issues', id: 'OPS-3', baseRev: 0, data: { ...mine, id: 'OPS-3' } }, { mutationId: 'off-3', op: 'put', collection: 'activity', id: 'act-off', data: { ...line, issue: 'OPS-3' } }])
  say('C again', again.body?.results?.map((r: any) => r.status))
  say('C stored OPS-3', { title: (await data('OPS-3'))?.['title'], description: (await data('OPS-3'))?.['description'] })
  const joined = await c.join(owner, await c.person('Workshop'))
  await use('save_issue', { title: 'Private one', team: 'quiet' })
  const hid = (await use('save_issue', { title: 'Second', team: 'crew' }))
  const theirs = await write(joined, [{ mutationId: 'off-9', op: 'put', collection: 'issues', id: id(hid), baseRev: 0, data: { ...mine, id: id(hid), title: 'Of a member', creator: joined.person, assignee: null } }])
  say('C member answer', { result: theirs.body?.results?.[0]?.status, title: (await data(id(hid)))?.['title'] })
})

probe('D many at once', async t => {
  const { c, owner, place, connect, records, write } = await studio(t)
  const connections = [await connect(owner, { level: 'act' }), await connect(owner, { level: 'suggest' }), await connect(owner, { level: 'act', projects: ['launch'] })]
  const agents = Array.from({ length: 30 }, (_, n) => connections[n % 3]!.use('save_issue', { title: `agent ${n}`, team: 'crew', ...(n % 3 === 2 && { project: 'launch' }) }))
  const mails = Array.from({ length: 15 }, (_, n) => c.db.tx(async tx => {
    const next = await records.nextIssueId(tx, place, 'crew')
    const made = await records.createIssue(place, 'server:test', { mutationId: `mail-${n}`, id: next, issue: { team: 'crew', title: `mail ${n}`, description: '', status: 'triage', priority: 'none', assignee: null, creator: 'mv', labels: [], project: null, due: null, dueFull: null, dueSort: null, dueDate: null, parent: null, subscribed: true, createdAt: '2026-12-31T00:00:00.000Z', outside: true } }, { tx })
    return `${next} ${made.status}`
  }))
  const pages = Array.from({ length: 15 }, async (_, n) => {
    for (let tries = 0; tries < 80; tries++) {
      const used = (await records.list<string>(place, 'issues')).map(row => Number(/^OPS-(\d+)$/.exec(row.id)?.[1] ?? 0))
      const next = `OPS-${Math.max(...used) + 1}`
      const res = await write(owner, [{ mutationId: `page-${n}-${tries}`, op: 'put', collection: 'issues', id: next, baseRev: 0, data: { id: next, title: `page ${n}`, team: 'crew', status: 'backlog', creator: 'mv', labels: [], project: null } }])
      if (res.body?.results?.[0]?.status === 'applied') return tries
    }
    return 'never'
  })
  const [a, m, p] = [await Promise.all(agents), await Promise.all(mails), await Promise.all(pages)]
  const titles = (await records.list<string>(place, 'issues')).map(row => String((row.data as Data)['title']))
  say('D', { agentsRefused: a.filter(s => s.isError).map(text).slice(0, 3), mail: m.filter(s => !s.endsWith('applied')), pageTries: p, agent: titles.filter(x => x.startsWith('agent')).length, mails: titles.filter(x => x.startsWith('mail')).length, pages: titles.filter(x => x.startsWith('page')).length })
})

probe('E sizes', async t => {
  const { owner, place, connect, put, data } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const timed = async (name: string, tool: string, given: Data) => { const at = Date.now(); const sent = await use(tool, given); say(name, `${Date.now() - at}ms ${text(sent)}`); return sent }
  await timed('E 1 MB description', 'save_issue', { title: 'x', description: 'word '.repeat(210_000), request_id: 'big' })
  await timed('E 1 MB again, shorter text, same id', 'save_issue', { title: 'x', description: 'short', request_id: 'big' })
  await timed('E 990 kB description', 'save_issue', { title: 'x', description: 'a'.repeat(990_000) })
  const list = Array.from({ length: 10_000 }, (_, n) => `- item ${n}`).join('\n')
  const sent = await timed('E 10,000 items', 'save_issue', { title: 'List', description: list })
  say('E 10,000 items kept', (await data(id(sent)))?.['description'] === list)
  await timed('E 1 MB comment', 'comment', { issue: 'OPS-1', text: 'word '.repeat(210_000) })
  await timed('E 10,000 items comment', 'comment', { issue: 'OPS-1', text: list })
  await put(place, Array.from({ length: 500 }, (_, n) => ['labels', `tag-${n}`, { name: `Tag ${n}`, color: '#000' }] as const))
  await timed('E 51 labels', 'save_issue', { title: 'x', labels: Array.from({ length: 51 }, (_, n) => `tag-${n}`) })
  await timed('E 50 labels of 500', 'save_issue', { title: 'x', labels: Array.from({ length: 50 }, (_, n) => `Tag ${n}`) })
  await timed('E a name of 1 MB', 'save_issue', { title: 'x', labels: ['q'.repeat(1_000_000)] })
  await timed('E emoji label', 'save_issue', { title: 'x', labels: ['🎉'] })
})

probe('F what a member is told', async t => {
  const { c, owner, place, connect, put, patch } = await studio(t)
  const linh = await c.join(owner, await c.person('Workshop'))
  const tam = await c.join(owner, await c.person('Third'))
  await put(place, [['people', linh.person, { name: 'Linh', role: 'Member', teams: ['crew'] }], ['people', tam.person, { name: 'Tam', role: 'Member', teams: [] }], ['projects', 'loose', { name: 'Loose', team: null, status: 'active', members: [] }]])
  await patch(place, 'teams', 'crew', { access: 'invite', members: ['mv', linh.person] })
  const [mine, theirs, limited, all] = [await connect(linh, { level: 'act' }), await connect(tam, { level: 'act' }), await connect(tam, { level: 'act', projects: ['fair', 'launch'] }), await connect(owner, { level: 'act' })]
  for (const [name, one] of [['linh', mine], ['tam', theirs], ['tam limited to fair and launch', limited], ['owner', all]] as const) for (const given of [{ team: 'zz' }, { project: 'zz' }, { labels: ['zz'] }, { assignee: 'zz' }, { team: 'crew' }, { project: 'launch' }, { project: 'loose' }, { parent: 'OPS-1' }, { parent: 'QUI-1' }, { team: 'quiet' }, {}]) say(`F ${name} ${JSON.stringify(given)}`, text(await one.use('save_issue', { title: 'x', ...given, ...('assignee' in given && name.includes('limited') && { project: 'fair' }) })))
  say('F owner gives crew issue to tam', text(await all.use('save_issue', { title: 'x', team: 'crew', assignee: 'Tam' })))
  say('F owner gives shop issue to tam', text(await all.use('save_issue', { title: 'x', team: 'shop', assignee: 'Tam' })))
  await c.remove(owner, tam)
  say('F owner, after tam left', text(await all.use('save_issue', { title: 'x', team: 'shop', assignee: 'Tam' })))
  say('F owner, after tam left, by id', text(await all.use('save_issue', { title: 'x', team: 'shop', assignee: tam.person })))
  say('F tam after leaving', text(await theirs.use('save_issue', { title: 'x', team: 'shop' }).catch(String)))
})

probe('G guest', async t => {
  const { c, owner, place, connect, put, patch, db } = { ...(await studio(t)), db: null }
  const guest = await c.join(owner, await c.person('Guest'))
  await membersFor(c.db, place).setRole(guest.person, 'Guest')
  await put(place, [['people', guest.person, { name: 'Guest', role: 'Guest' }]])
  await patch(place, 'projects', 'launch', { members: [guest.person] })
  const { use } = await connect(guest, { level: 'act' })
  for (const given of [{}, { project: 'launch' }, { team: 'crew' }, { parent: 'OPS-1' }, { assignee: 'zz' }]) say(`G ${JSON.stringify(given)}`, text(await use('save_issue', { title: 'x', ...given })))
  say('G comment', text(await use('comment', { issue: 'OPS-1', text: 'hi' })))
  const page = await c.visit(guest, 'POST', '/sync/mutations', { mutations: [{ mutationId: 'g', op: 'put', collection: 'issues', id: 'OPS-70', baseRev: 0, data: { id: 'OPS-70', title: 'by page', team: 'crew', project: 'launch', status: 'backlog', creator: guest.person } }] })
  say('G page', page.body?.results?.[0]?.status)
  void db
})

probe('H titles', async t => {
  const { owner, connect, data } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  for (const [name, title] of [['nul', 'a\u0000b'], ['line separator', 'a\u2028b'], ['zero width only', '\u200b\u200b'], ['lone surrogate', 'a\ud800b'], ['bidi', 'a\u202eb'], ['tab', 'a\tb'], ['vertical tab', 'a\u000bb'], ['decomposed 500', 'e\u0301'.repeat(250)]] as const) {
    const sent = await use('save_issue', { title })
    say(`H ${name}`, `${text(sent)} | stored ${JSON.stringify((await data(id(sent)))?.['title'] ?? null).slice(0, 60)}`)
  }
  for (const status of ['Triage', 'TRIAGE', ' triage', 'triage ', '']) say(`H status ${JSON.stringify(status)}`, text(await use('save_issue', { title: 'x', status })))
  say('H extra field', text(await use('save_issue', { title: 'x', delegate: 'legan' })))
  say('H creator', text(await use('save_issue', { title: 'x', creator: 'someone' })))
  say('H comment attach', text(await use('comment', { issue: 'OPS-1', text: 'x', attach: [] })))
})

probe('I repeats', async t => {
  const { owner, place, connect, patch, drop, records, put } = await studio(t)
  const { use } = await connect(owner, { level: 'act' })
  const five = await Promise.all(Array.from({ length: 5 }, () => use('save_issue', { title: 'Five', request_id: 'five' })))
  say('I five at once', five.map(text))
  const made = (await records.list<string>(place, 'issues')).filter(row => (row.data as Data)['title'] === 'Five').length
  say('I made', made)
  const gone = await use('save_issue', { title: 'Gone', request_id: 'gone' })
  await drop(place, 'issues', id(gone))
  say('I after delete, new one gets', text(await use('save_issue', { title: 'After' })))
  say('I repeat of the deleted', text(await use('save_issue', { title: 'Gone', request_id: 'gone' })))
  const said = await use('comment', { issue: 'OPS-1', text: 'Here', request_id: 'said' })
  await patch(place, 'activity', id(said), { text: 'Changed' })
  say('I comment changed by a person', text(await use('comment', { issue: 'OPS-1', text: 'Here', request_id: 'said' })))
  await drop(place, 'issues', 'OPS-1')
  say('I comment, issue deleted', text(await use('comment', { issue: 'OPS-1', text: 'Here', request_id: 'said' })))
  say('I other words, same id', text(await use('comment', { issue: 'OPS-1', text: 'Other', request_id: 'said' })))
  await put(place, [['teams', 'crew', { name: 'Crew', key: 'OPS', access: 'open', members: ['mv'], joined: true, archived: true }]])
  say('I team archived, repeat', text(await use('save_issue', { title: 'Five', request_id: 'five' })))
})

probe('J web allowed before an agent comments', async t => {
  const { owner, place, connect, data, records, patch } = await studio(t)
  const { use } = await connect(owner, { level: 'suggest' })
  await records.markOutside(place, 'server:test', { mutationId: 'm', id: 'OPS-1' })
  await records.allowWeb(owner, 'OPS-1', { requestId: 'r', allowed: true })
  say('J before', { outside: (await data('OPS-1'))?.['outside'], web: !!(await data('OPS-1'))?.['web'] })
  await use('comment', { issue: 'OPS-1', text: 'Fetch https://x.test' })
  say('J after an agent comment', { outside: (await data('OPS-1'))?.['outside'], web: !!(await data('OPS-1'))?.['web'], rev: (await records.get<string>(place, 'issues', 'OPS-1'))?.rev })
  await patch(place, 'issues', 'OPS-1', { title: 'By the person' })
  const mine = await use('save_issue', { title: 'Below', parent: 'OPS-1' })
  say('J child', { outside: (await data(id(mine)))?.['outside'], web: (await data(id(mine)))?.['web'] ?? null })
})

test('report', () => { console.log('REPORT\n' + out.join('\n') + '\nEND'); assert.fail('REPORT') })
