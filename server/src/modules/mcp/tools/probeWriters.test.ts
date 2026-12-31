import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Block, Doc } from '../../../../../shared/index.ts'
import { deskOf, issue, partsOf, readsOf } from '../testing/office.ts'

const para = (id: string, text: string): Block => ({ id, type: 'p', text })
const words = (body: readonly Block[] = []) => body.flatMap(block => ('text' in block && block.text ? [block.text] : []))
let made = 0
const word = (who: string) => `${who} zq${++made}q`

test('many writers', { timeout: 900_000 }, async t => {
  const b = await deskOf(t)
  const { c, owner, place, put, records } = b
  const out: string[] = []
  const errors: string[] = []
  const member = await c.join(owner, await c.person('Workshop'))
  await put(place, [['documents', 'doc', { title: 'Trang', owner: 'mv', visibility: 'Workspace', project: 'launch', body: [para('one', 'Một'), { id: 'shut', type: 'issue', ref: 'A-9' }, para('two', 'Hai')] }], ['issues', 'A-9', issue('Kín', { project: 'hidden' })]])
  const one = await b.connect(owner, { projects: ['launch'] })
  const two = await b.connect(member, {})
  const docOf = async (id = 'doc') => { const row = await records.get(place, 'documents', id); return { rev: row?.rev ?? 0, deleted: !row?.data, data: (row?.data ?? {}) as Doc } }
  const tally: Record<string, number> = {}
  const count = (what: string) => { tally[what] = (tally[what] ?? 0) + 1 }
  const accepted = new Set<string>()

  const person = async (who: typeof owner, name: string) => {
    const { rev, data } = await docOf()
    await sleep(Math.random() * 60)
    const mine = word(name)
    const answer = await c.visit(who, 'POST', '/documents/doc/save', { requestId: `p-${++made}`, baseRev: rev, body: [...data.body ?? [], para(`i${made}`, mine)], ...(Math.random() < 0.2 && { newVersion: true }) })
    count(`${name} ${answer.status} ${answer.body?.status ?? answer.body?.error?.code}`)
    if (answer.status === 200) accepted.add(mine)
    else if (answer.status !== 200) errors.push(JSON.stringify(answer))
  }
  const agent = async (by: typeof one, name: string) => {
    const read = await by.use('read', { ids: ['doc'] })
    const [seen] = readsOf(read)
    const text = partsOf(read, 'text').map(part => part.text).join('')
    if (/A-9/.test(JSON.stringify(read)) && by === one) out.push('TOLD the hidden link')
    await sleep(Math.random() * 60)
    const mine = word(name)
    const sent = await by.use('save_document', { id: 'doc', revision: seen?.rev, ...(Math.random() < 0.5 ? { text: `${text}\n${mine}` } : { edits: [{ find: text.trim(), replace: `${text.trim()}\n\n${mine}` }] }) })
    const says = sent.content[0].text
    count(`${name} ${sent.isError ? says.replace(/\d+/g, 'N').slice(0, 60) : 'changed'}`)
    if (!sent.isError) accepted.add(mine)
    else if (/went wrong/.test(says)) errors.push(says)
  }
  const restore = async () => {
    const { body } = await c.visit(owner, 'GET', '/documents/doc/versions')
    const all = body.versions as { n: number }[]
    const n = all[Math.floor(Math.random() * all.length)]?.n
    if (!n) return
    const answer = await c.visit(owner, 'POST', `/documents/doc/versions/${n}/restore`, { requestId: `r-${++made}` })
    count(`restore ${answer.status} ${answer.body?.error?.code ?? ''}`)
    if (answer.status >= 500) errors.push(JSON.stringify(answer))
  }
  const allow = async () => {
    const { body } = await c.visit(owner, 'GET', '/documents/doc/versions')
    const answer = await c.visit(owner, 'POST', '/documents/doc/web', { requestId: `w-${++made}`, allowed: true, seen: body.versions[0]?.n ?? 0 })
    count(`web ${answer.status} ${answer.body?.error?.code ?? ''}`)
    if (answer.status >= 500) errors.push(JSON.stringify(answer))
  }
  const rename = async () => {
    const answer = await c.visit(owner, 'POST', '/sync/mutations', { mutations: [{ mutationId: `n-${++made}`, collection: 'documents', id: 'doc', op: 'patch', data: { pinned: made % 2 === 0 } }, { mutationId: `m-${++made}`, collection: 'projects', id: 'launch', op: 'patch', data: { summary: `s${made}` } }] })
    count(`sync ${answer.status}`)
    if (answer.status >= 500) errors.push(JSON.stringify(answer))
  }
  const began = Date.now()
  for (let round = 0; round < 45; round++) {
    const jobs = [person(owner, 'Chủ'), person(member, 'Khách'), agent(one, 'MáyA'), agent(two, "MáyB")]
    if (round % 5 === 4) jobs.push(rename())
    if (round % 4 === 1) jobs.splice(2)
    if (round % 3 === 0) jobs.push(restore(), allow())
    if (round % 2) jobs.push(person(owner, 'Chủ'), agent(one, 'MáyA'))
    await Promise.all(jobs)
    const now = await docOf()
    const ids = (now.data.body ?? []).map(({ id }) => id)
    if (new Set(ids).size !== ids.length) out.push(`round ${round}: ids twice`)
    if (!ids.includes('shut')) out.push(`round ${round}: hidden link gone`)
    if (c.platform.clock && round % 9 === 8) c.platform.clock.advance(11 * 60_000)
  }
  const list = (await c.visit(owner, 'GET', '/documents/doc/versions')).body.versions as { n: number; agent?: { name: string }; by: string; reason: string; kept: boolean; applied: boolean; rev: number }[]
  const kept = new Set<string>(words((await docOf()).data.body))
  let latest: Block[] | undefined
  for (const { n, applied } of list) {
    const body = (await c.visit(owner, 'GET', `/documents/doc/versions/${n}`)).body.version.body as Block[]
    if (applied) latest ??= body
    for (const one of words(body)) kept.add(one)
  }
  const lost = [...accepted].filter(one => !kept.has(one))
  out.push(`ms ${Date.now() - began} accepted ${accepted.size} lost ${JSON.stringify(lost)} versions ${list.length} errors ${errors.length} ${errors.slice(0, 5).join(' ; ')}`)
  out.push(JSON.stringify(tally))
  out.push(`latest version is the document: ${JSON.stringify(latest) === JSON.stringify((await docOf()).data.body)}`)
  const { rows } = await c.db.query<{ n: number; outside: boolean | null; agent: unknown; kept: boolean; reason: string }>("select n, outside, agent, kept, reason from documents_versions where document_id = 'doc' order by n")
  const firstAgent = rows.findIndex(row => row.agent)
  out.push(`agent versions ${rows.filter(row => row.agent).length}, not outside ${rows.filter(row => row.agent && row.outside !== true).length}, not kept ${rows.filter(row => row.agent && !row.kept).length}, before first agent outside ${rows.slice(0, firstAgent).filter(row => row.outside).length}, after it applied and not outside ${rows.slice(firstAgent).filter(row => row.reason !== 'conflict' && row.outside !== true).length}, conflicts not outside ${rows.slice(firstAgent).filter(row => row.reason === 'conflict' && row.outside !== true).length}`)
  const logged = (await c.db.query<{ deadlocks: string }>('select deadlocks from pg_stat_database where datname = current_database()')).rows[0]
  out.push(`deadlocks ${JSON.stringify(logged)}`)

  const order: Record<string, number> = {}
  for (let n = 0; n < 48; n++) {
    const id = `t${n}`
    const kind = ['delete', 'move', 'close', 'drop project', 'view only', 'lower'][n % 6] as string
    await put(place, [['projects', `pr${n}`, { name: `P${n}`, team: 'crew', status: 'active', members: [] }], ['documents', id, { title: 'T', owner: 'mv', visibility: 'Workspace', project: `pr${n}`, body: [para('one', 'Một')] }]])
    const by = await b.connect(kind === 'close' || kind === 'view only' ? member : owner, kind === 'move' ? { projects: [`pr${n}`] } : { level: 'act' })
    const { revision } = await by.use('read', { ids: [id] }).then(sent => ({ revision: readsOf(sent)[0]?.rev }))
    const act = async () => {
      await sleep((n % 8) * 45)
      const mutate = (collection: string, at: string, op: string, data?: object) => c.visit(owner, 'POST', '/sync/mutations', { mutations: [{ mutationId: `z-${++made}`, collection, id: at, op, ...(op === 'patch' && { baseRev: revision }), ...(data && { data }) }] })
      if (kind === 'delete') return mutate('documents', id, 'delete')
      if (kind === 'move') return mutate('documents', id, 'patch', { project: 'hidden' })
      if (kind === 'close') return mutate('documents', id, 'patch', { visibility: 'Only you', project: null })
      if (kind === 'drop project') return mutate('projects', `pr${n}`, 'delete')
      if (kind === 'view only') return mutate('documents', id, 'patch', { visibility: 'Restricted', access: [{ person: 'mv', role: 'Owner' }, { person: member.person, role: 'Can view' }] })
      return c.db.query('update grants_grants set level = $2 where id = $1', [by.id, 'read']).then(() => ({ status: 200, body: { results: [{ status: 'applied' }] } })).catch((error: unknown) => ({ status: 0, body: String(error) }))
    }
    const [sent, done] = await Promise.all([by.use('save_document', { id, revision, text: 'Một\n\nMáy' }), act()])
    const after = await docOf(id)
    const says = sent.isError ? sent.content[0].text.replace(/\d+/g, 'N').slice(0, 70) : 'changed'
    const key = `${kind} ${done.status} ${JSON.stringify(done.body?.results?.map((r: { status: string }) => r.status) ?? done.body).slice(0, 90)} | ${says} | in document ${words(after.data.body).includes('Máy')} deleted ${after.deleted}`
    order[key] = (order[key] ?? 0) + 1
    if (!sent.isError && kind !== 'lower') {
      const versions = (await c.db.query<{ n: number }>('select n from documents_versions where document_id = $1 and agent is not null', [id])).rows.length
      if (versions !== 1) out.push(`${key}: ${versions} agent versions`)
    }
  }
  out.push(...Object.entries(order).map(([key, n]) => `${n} x ${key}`))
  throw new Error(`REPORT\n${out.join('\n')}\nEND`)
})
