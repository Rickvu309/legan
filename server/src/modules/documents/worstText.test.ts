import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import JSZip from 'jszip'
import { whole, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { files } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand, type RunSpec } from '../machines/index.ts'
import { runs, type RunView } from '../runs/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { documents } from './index.ts'
import { contentHash } from './versions.ts'

const HALF = '\ud83d'
const TEXTS: Readonly<Record<string, string>> = {
  'half a character': `Chi phí ${HALF} quý 1`,
  'the other half': `Chi phí ${'📐'[1]} quý 1`,
  'a NUL': 'Chi phí\0 quý 1',
  'a line break from Office': 'Chi phí\x0b quý 1',
  'a megabyte': 'Chi phí quý '.repeat(83_334),
  '10,000 letters': 'x'.repeat(10_000),
  'only spaces': '     ',
  'joined emoji': '👩🏽‍💻 👨‍👩‍👧‍👦 🏳️‍🌈',
  'composed Vietnamese': 'Đề nghị phê duyệt kế hoạch quý một'.normalize('NFC'),
  'decomposed Vietnamese': 'Đề nghị phê duyệt kế hoạch quý một'.normalize('NFD'),
  'right-to-left marks': '\u202eChi phí\u202c \u200fquý\u200e 1',
}

let h: { records: WorkspaceHandle; machines: MachinesHandle } | undefined
const probe: Module = {
  name: 'probe',
  migrations: NO_MIGRATIONS,
  start(_platform, use) {
    h = { records: use(workspace), machines: use(machines) }
    return {}
  },
}
const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, probe], { decks: {} })
after(() => platform.close())
if (!h) throw new Error('the modules did not start')
const handles = h
setPollHold(platform, 0)
const browser = await testSignIn(app, platform)
const { code } = await handles.machines.createPairingCode(browser.accountId)
const paired = await app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'Laptop', os: 'Ubuntu 24.04' }) })
const runner = { authorization: `Bearer ${((await paired.json()) as { token: string }).token}` }
for (const { id } of await handles.records.list(browser.accountId, 'computers')) await app.request(`/api/machines/${id}/at-once`, { method: 'PUT', headers: browser.headers, body: JSON.stringify({ atOnce: 4 }) })
const json = { 'content-type': 'application/json' }

let count = 0
const next = (name: string) => `${name}-${++count}`
const get = (path: string) => app.request(path, { headers: browser.headers })
const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: browser.headers, body: JSON.stringify(body) })
const read = async <T = unknown>(answer: Response | Promise<Response>): Promise<T> => {
  const res = await answer
  assert.ok(res.ok, await res.clone().text())
  return (await res.json()) as T
}
const put = (collection: string, id: string, data: Record<string, unknown>) => post('/api/sync/mutations', { mutations: [{ mutationId: next('m'), collection, id, op: 'put', data }] })
const made = async (data: Record<string, unknown>) => {
  const id = next('doc')
  await read(put('documents', id, data))
  return id
}
const paragraph = (text: string) => ({ type: 'p', id: 'b1', text })
const slide = (text: string) => ({ id: 's1', layout: 'title', title: text, body: text, notes: text, source: '' })

const kept = async (id: string) => {
  const { versions } = await read<{ versions: { n: number }[] }>(get(`/api/documents/${id}/versions`))
  return Promise.all([handles.records.get(browser.accountId, 'documents', id), ...versions.map(({ n }) => read(get(`/api/documents/${id}/versions/${n}`)))])
}

type Sent = { answers: Response[]; stored?: unknown }
const saved = async (id: string, body: Record<string, unknown>): Promise<Sent> => ({ answers: [await post(`/api/documents/${id}/save`, { requestId: next('save'), baseRev: 1, ...body })], stored: await kept(id) })

async function run(sessionId: string): Promise<RunSpec> {
  const { run: asked } = await read<{ run: RunView }>(post('/api/runs', { requestId: next('ask'), sessionId, message: 'Make slides and a report', agent: 'claude' }))
  const res = await app.request('/api/runner/poll', { method: 'POST', headers: { ...runner, ...json }, body: JSON.stringify({ agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }], running: [], version: LATEST_RUNNER_VERSION }) })
  const spec = (await read<{ commands: RunnerCommand[] }>(res)).commands.flatMap(command => (command.type === 'run' ? [command.run] : [])).find(({ id }) => id === asked.id)
  assert.ok(spec, 'the run was not handed out')
  return spec
}
const report = async (spec: RunSpec, event: Record<string, unknown>) => {
  const res = await app.request(`/api/runner/runs/${spec.id}/events`, { method: 'POST', headers: { ...runner, ...json }, body: JSON.stringify({ leaseToken: spec.leaseToken, events: [{ seq: 1, ...event }] }) })
  await platform.outbox.drain()
  return res
}
async function wrote(path: 'report.md' | 'deck.json', text: string): Promise<Sent> {
  const spec = await run(next('ses'))
  const form = new FormData()
  form.set('leaseToken', spec.leaseToken)
  form.set('path', path)
  form.set('file', new Blob([text]), path)
  const uploaded = await app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: runner, body: form })
  if (!uploaded.ok) return { answers: [uploaded] }
  const ended = await report(spec, { type: 'done', text: 'Done.', files: [((await uploaded.clone().json()) as { fileId: string }).fileId] })
  const id = `${path === 'deck.json' ? 'deck' : 'doc'}-${spec.id}`
  return { answers: [uploaded, ended], stored: (await get(`/api/documents/${id}/versions`)).ok ? await kept(id) : null }
}

const tool = (spec: RunSpec, name: string, args: Record<string, unknown> = {}) => app.request('/api/decks/tools', {
  method: 'POST',
  headers: { ...json, authorization: `Bearer ${spec.tools?.token}`, accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
})
const deckOf = async (spec: RunSpec) => /"deck\\?":\s*\\?"([\w-]+)/.exec(await (await tool(spec, 'airdesign_get_app_state')).text())?.[1]

const upload = async (name: string, bytes: Uint8Array<ArrayBuffer>): Promise<Sent> => {
  const form = new FormData()
  form.set('file', new Blob([bytes]), name)
  const { 'content-type': _type, ...headers } = browser.headers as Record<string, string>
  const res = await app.request('/api/files', { method: 'POST', headers, body: form })
  if (!res.ok) return { answers: [res] }
  const { id } = (await res.clone().json()) as { id: string }
  return { answers: [res], stored: [await res.clone().json(), await read(get(`/api/files/${id}/text`))] }
}
const xml = (text: string) => Array.from(text, char => (/[\ud800-\udfff<&]/.test(char) && char.length === 1 ? `&#x${char.charCodeAt(0).toString(16)};` : char)).join('')
const zip = async (parts: Record<string, string>) => {
  const packed = new JSZip()
  for (const [path, text] of Object.entries(parts)) packed.file(path, text)
  return packed.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }) as Promise<Uint8Array<ArrayBuffer>>
}

const slides = await run('ses-slides')
const slidesDeck = await deckOf(slides)
const drawn = await run('ses-drawn')
await (await tool(drawn, 'airdesign_execute', { deck: await deckOf(drawn), script: 'update({ target: "s:4", text: "Chi phí" }); const p = insert({ kind: "slide" }); insert({ parent: p, kind: "block", block: "column", rows: [["2025", 158.5], ["2026", 176.4]], title: "", subtitle: "Doanh thu", box: { x: 120, y: 220, w: 1000, h: 700 } })' })).text()
await report(drawn, { type: 'done', text: 'Ready.', files: [] })
type Shown = { slides: { texts?: { node: string; text: string }[]; charts?: { node: string; categories: string[]; series: { name: string; values: number[] }[] }[] }[] }
const shown = () => read<Shown>(get(`/api/documents/deck-${drawn.id}/slides`))
const edit = async (change: Record<string, unknown>): Promise<Sent> => ({ answers: [await post(`/api/documents/deck-${drawn.id}/slides/edit`, { requestId: next('edit'), edit: change })], stored: await kept(`deck-${drawn.id}`) })

const PATHS: Readonly<Record<string, (text: string) => Promise<Sent>>> = {
  'a new document': async text => {
    const id = next('doc')
    const answers = [await put('documents', id, { title: text, body: [paragraph(text)] })]
    return { answers, stored: await kept(id).catch(() => null) }
  },
  'a saved body': async text => saved(await made({ title: 'Costs', body: [paragraph('Before')] }), { body: [paragraph(text), { type: 'table', id: 'b2', rows: [[text]] }] }),
  'a saved title': async text => saved(await made({ title: 'Costs', body: [paragraph('Before')] }), { title: text, body: [paragraph('After')] }),
  'a save that came too late': async text => saved(await made({ title: 'Costs', body: [paragraph('Before')] }), { baseRev: 0, body: [paragraph(text)] }),
  'saved slides': async text => saved(await made({ kind: 'deck', title: 'Costs', slides: [slide('Before')] }), { slides: [slide(text)] }),
  'a text on a drawn slide': async text => {
    const [first] = (await shown()).slides.flatMap(each => each.texts ?? [])
    return edit({ kind: 'text', node: first?.node, was: first?.text, text })
  },
  'a name in a chart': async text => {
    const [chart] = (await shown()).slides.flatMap(each => each.charts ?? [])
    return edit({ kind: 'chart', node: chart?.node, categories: chart?.categories, was: chart?.series, series: chart?.series.map(each => ({ name: text, values: each.values.map(value => value + 1) })) })
  },
  'what a deck tool writes': async text => {
    const answer = await tool(slides, 'airdesign_execute', { deck: slidesDeck, script: `update({ target: "s:4", text: ${JSON.stringify(text)} })` })
    return { answers: [answer], stored: [await answer.clone().text(), await (await get(`/api/decks/runs/${slides.id}`)).text()] }
  },
  'a report from a run': text => wrote('report.md', `# ${text}\n\n${text}\n`),
  'slides from a run': text => wrote('deck.json', JSON.stringify({ slides: [slide(text)] })),
  'the name of a file': text => upload(`${text}.txt`, new TextEncoder().encode('Costs')),
  'a text file': text => upload('costs.txt', new TextEncoder().encode(text)),
  'a text file in UTF-16': text => upload('costs.txt', new Uint8Array([0xff, 0xfe, ...Buffer.from(text, 'utf16le')])),
  'a Word file': async text => upload('costs.docx', await zip({ 'word/document.xml': `<w:document><w:body><w:p><w:r><w:t>${xml(text)}</w:t></w:r></w:p></w:body></w:document>` })),
  'a PowerPoint file': async text => upload('costs.pptx', await zip({ 'ppt/presentation.xml': '<p:presentation/>', 'ppt/slides/slide1.xml': `<p:sld><a:p><a:r><a:t>${xml(text)}</a:t></a:r></a:p></p:sld>` })),
  'an Excel file and its sheet': async text => upload('costs.xlsx', await zip({
    'xl/workbook.xml': `<workbook><sheets><sheet name="${xml(text)}" r:id="r1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${xml(text)}</t></is></c></row></sheetData></worksheet>`,
  })),
  'a Word file sent out': async text => ({ answers: [await get(`/api/documents/${await made({ title: text, body: [paragraph(text), { type: 'table', id: 'b2', rows: [['Item'], [text]] }] })}/export`)] }),
  'a PowerPoint file sent out': async text => ({ answers: [await get(`/api/documents/${await made({ kind: 'deck', title: text, slides: [slide(text)] })}/export`)] }),
  'a question about a document': async text => ({ answers: [await post(`/api/documents/${await made({ title: 'Costs', body: [paragraph('Before')] })}/ask`, { requestId: next('ask'), sessionId: next('ses'), message: text })] }),
}

const broken = (value: unknown): string[] => {
  if (typeof value === 'string') return value.isWellFormed() && !value.includes('\0') ? [] : [JSON.stringify(value).slice(0, 80)]
  return value && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => [...broken(key), ...broken(inner)]) : []
}

const LONGEST_MS = 10_000
const REPAIRED = new Set(['half a character', 'the other half', 'a NUL'])
const REFUSES = new Set(['a text file a NUL', ...['what a deck tool writes', 'a name in a chart'].flatMap(path => [...REPAIRED].map(name => `${path} ${name}`))])

for (const [path, send] of Object.entries(PATHS)) {
  test(path, async t => {
    for (const [name, text] of Object.entries(TEXTS)) {
      await t.test(name, async () => {
        const from = performance.now()
        const { answers, stored } = await send(text)
        const took = performance.now() - from
        for (const answer of answers) {
          const said = await answer.clone().text()
          assert.ok(answer.status < 500, `${answer.status} ${said.slice(0, 200)}`)
          if (!answer.ok) assert.ok((JSON.parse(said) as { error?: { message?: string } }).error?.message, `a refusal without a reason: ${said.slice(0, 200)}`)
        }
        assert.deepEqual(broken(stored), [])
        if (REPAIRED.has(name) && !REFUSES.has(`${path} ${name}`)) {
          assert.ok(answers.every(answer => answer.ok), `a text that can be repaired was refused: ${(await Promise.all(answers.map(answer => answer.clone().text()))).join(' ').slice(0, 200)}`)
          if (stored !== undefined) assert.ok(JSON.stringify(stored).includes(whole(text)), `the words are not in what is stored: ${JSON.stringify(stored).slice(0, 300)}`)
        }
        assert.ok(took < LONGEST_MS, `it took ${Math.round(took)} ms`)
      })
    }
  })
}

type Version = { n: number; title: string; reason: string; applied: boolean; body?: unknown }
const versionsOf = async (id: string) => {
  const { versions } = await read<{ versions: { n: number }[] }>(get(`/api/documents/${id}/versions`))
  return Promise.all(versions.map(async ({ n }) => (await read<{ version: Version }>(get(`/api/documents/${id}/versions/${n}`))).version))
}
const recordOf = async (id: string) => {
  const record = await handles.records.get(browser.accountId, 'documents', id)
  assert.ok(record?.data)
  return { rev: record.rev, title: record.data['title'], body: record.data['body'] }
}

test('a repaired text is the same in the document and its version, is saved once, and can be restored', async () => {
  const text = `Chi phí\0 ${HALF} quý 1`
  const id = await made({ title: 'Costs', body: [paragraph('Before')] })
  const save = async (body: string, more: Record<string, unknown> = {}) => read(post(`/api/documents/${id}/save`, { requestId: next('save'), baseRev: (await recordOf(id)).rev, title: text, body: [paragraph(body)], newVersion: true, ...more }))
  await save(text)
  const first = await recordOf(id)
  assert.deepEqual([first.title, first.body], [whole(text), [paragraph(whole(text))]])
  const [latest, ...older] = await versionsOf(id)
  assert.deepEqual([latest?.title, latest?.body], [first.title, first.body])

  await save(text)
  assert.equal((await versionsOf(id)).length, older.length + 1)
  assert.equal((await recordOf(id)).rev, first.rev)

  await save(`${text} late`, { baseRev: 0 })
  const [late] = await versionsOf(id)
  assert.deepEqual([late?.applied, late?.reason, late?.body], [false, 'conflict', [paragraph(whole(`${text} late`))]])

  await save('After')
  await read(post(`/api/documents/${id}/versions/${latest?.n}/restore`, { requestId: next('restore') }))
  assert.deepEqual((await recordOf(id)).body, first.body)
  assert.deepEqual((await versionsOf(id))[0]?.body, first.body)
})

test('a text and its repaired form count as the same content', () => {
  const text = `Chi phí\0 ${HALF} quý 1`
  assert.equal(contentHash({ body: [{ type: 'p', id: 'b1', text }] }), contentHash({ body: [{ type: 'p', id: 'b1', text: whole(text) }] }))
})
