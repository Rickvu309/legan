import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import type { WorkspaceHandle, WorkspaceRecord } from '../workspace/index.ts'
import { docState } from './store.ts'
import { everyPart, headOf, p, pdfText, setup, startWork } from './testing/documents.ts'
import { exportTemplate, templateChoices, templateFacts, toolTemplateRules } from './templates.ts'

const ACCOUNT = 'acct_1' as AccountId
const PRINTS = /Outside the body, Legan prints each (?:one|field) that has a value/

const recordOf = (collection: string, id: string, data: Record<string, unknown> | null) => ({ collection, id, rev: 1, deleted: data === null, data }) as unknown as WorkspaceRecord

function workspaceWith(template: Record<string, unknown> | null, fields: Record<string, unknown>) {
  const doc = recordOf('documents', 'd1', { title: 'Thư mời', kind: 'document', body: [], template: 't1', fields })
  const handle = {
    get: async (_account: AccountId, collection: string, id: string) => (collection === 'documentTemplates' ? recordOf(collection, id, template) : null),
    list: async (_account: AccountId, collection: string) => (collection === 'documentTemplates' ? [recordOf(collection, 't1', template)] : []),
  } as unknown as WorkspaceHandle
  const state = docState(doc)
  assert.ok(state)
  return { handle, state }
}

const TEMPLATE = { name: 'Thư mời', layout: 'plain', fields: [{ id: 'contract', label: 'Số hợp đồng' }, { id: 'term', label: 'Thời hạn' }] }

test('an export knows the name and the whole value of each field its template has, in the order of the template', async () => {
  const long = 'Giá trị dài '.repeat(900).trim()
  const { handle, state } = workspaceWith(TEMPLATE, { removed: 'Cũ', term: long, contract: 'HĐ-2027-14' })
  assert.deepEqual((await exportTemplate(handle, ACCOUNT, state))?.listed, [{ id: 'contract', name: 'Số hợp đồng', value: 'HĐ-2027-14' }, { id: 'term', name: 'Thời hạn', value: long }])
})

test('Legan is told that only a field with a value is printed, and which ones are empty', async () => {
  const { handle, state } = workspaceWith(TEMPLATE, { contract: 'HĐ-2027-14', term: '', removed: 'Cũ' })
  const facts = (await templateFacts(handle, ACCOUNT, state)) ?? ''
  assert.match(facts, PRINTS)
  assert.match(facts, /- Số hợp đồng: HĐ-2027-14\n- Thời hạn: not filled in yet/)
  assert.doesNotMatch(facts, /removed|Cũ/)
  assert.match((await toolTemplateRules(handle, ACCOUNT, 't1')) ?? '', PRINTS)
  assert.match((await templateChoices(handle, ACCOUNT)) ?? '', PRINTS)
})

test('Legan is told that no field is printed once the template is deleted', async () => {
  const { handle, state } = workspaceWith(null, { contract: 'HĐ-2027-14' })
  const facts = (await templateFacts(handle, ACCOUNT, state)) ?? ''
  assert.match(facts, /The template was deleted, so Legan prints none of them/)
  assert.match(facts, /- contract: HĐ-2027-14/)
  assert.doesNotMatch(facts, PRINTS)
  assert.equal(await exportTemplate(handle, ACCOUNT, state), null)
})

test('a document made from a template of the workspace’s own has its filled-in fields in the Word file and in the PDF', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  await s.sync(browser, [{ mutationId: 't-1', collection: 'documentTemplates', id: 'dt-own', op: 'put', data: TEMPLATE }])
  await s.newDocument(browser, 'doc-1', { title: 'Thư mời', body: [p('b1', 'Nội dung.')], template: 'dt-own', fields: { contract: 'HĐ-2027-14' } })
  for (const [as, textOf] of [['', everyPart], ['?format=pdf', pdfText]] as const) {
    const res = await s.call(browser, 'GET', `/api/documents/doc-1/export${as}`)
    assert.equal(res.status, 200)
    const text = await textOf(new Uint8Array(await res.arrayBuffer()))
    assert.ok(text.includes('Số hợp đồng:') && text.includes('HĐ-2027-14') && !text.includes('Thời hạn'), as)
  }
})

const OUTLINE = [
  { id: 'o1', type: 'h', text: 'I. Tóm tắt' }, { id: 'o2', type: 'p', text: '' },
  { id: 'o3', type: 'h', text: 'II. Khuyến nghị' }, { id: 'o4', type: 'li', text: '' },
  { id: 'o5', type: 'p', text: 'Trân trọng cảm ơn./.' },
]

test('a request in Work that names a template gives the agent the outline of that template', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 't-1', collection: 'documentTemplates', id: 'dt-own', op: 'put', data: { ...TEMPLATE, blocks: OUTLINE } }])
  await startWork(s, browser, { sessionId: 'ses-1', title: 'Mời', message: 'Viết Thư mời cho Công ty Mây Đồng' })
  const rules = headOf(await runner.claim())
  assert.match(rules, /- "dt-own": “Thư mời”/)
  assert.match(rules, /\n~~~\n## I\. Tóm tắt\n## II\. Khuyến nghị\n-\nTrân trọng cảm ơn\.\/\.\n~~~/)
  assert.match(rules, /Keep its headings, their order and its fixed wording/)
})

const SAY = /[Ss]ay in your reply that the document does not follow the outline of the template\./
const NOT_GIVEN = /\nIts outline is not given here\./
const outlineOf = (heading: string, chars: number) => [{ id: 'h', type: 'h', text: heading }, { id: 'p', type: 'p', text: 'x'.repeat(chars) }]
const listing = (templates: Record<string, Record<string, unknown>>) => {
  const listed = Object.entries(templates).map(([id, data]) => recordOf('documentTemplates', id, data))
  return { get: async (_account: AccountId, _collection: string, id: string) => listed.find(record => record.id === id) ?? null, list: async () => listed } as unknown as WorkspaceHandle
}
const entriesOf = (choices: string | null) => (id: string) => choices?.split('\n- "').find(entry => entry.startsWith(`${id}"`)) ?? ''

test('an outline that cannot be given is told to the agent, which says so to the person, and a shorter one beside it stays', async () => {
  const handle = listing({
    long: { name: 'Hợp đồng', blocks: outlineOf('Điều khoản', 8_000) },
    short: { ...TEMPLATE, blocks: OUTLINE },
    odd: { name: 'Cũ', blocks: [{ id: 'z', type: 'unknown' }] },
    blank: { name: 'Blank', blocks: [{ id: 'b', type: 'p', text: '' }] },
    none: { name: 'None' },
  })
  const choices = (await templateChoices(handle, ACCOUNT)) ?? ''
  const entry = entriesOf(choices)
  assert.match(choices, SAY)
  assert.match((await templateChoices(listing({ steps: { name: 'Steps', blocks: [{ id: 's', type: 'ol', start: 4, text: 'Review' }] } }), ACCOUNT)) ?? '', /\n4\. Review\n/)
  assert.doesNotMatch(choices, /Điều khoản/)
  assert.match(entry('short'), /## II\. Khuyến nghị/)
  assert.deepEqual(['long', 'short', 'odd', 'blank', 'none'].filter(id => NOT_GIVEN.test(entry(id))), ['long', 'odd'])
  for (const id of ['blank', 'none']) assert.doesNotMatch(entry(id), /outline/, id)
  assert.match((await toolTemplateRules(handle, ACCOUNT, 'odd')) ?? '', SAY)
  for (const id of ['blank', 'none']) assert.doesNotMatch((await toolTemplateRules(handle, ACCOUNT, id)) ?? '', /outline/, id)
})

test('the outline of a template that the request names comes first, whatever its accents and case, and may be as long as a ready-made tool allows', async () => {
  const handle = listing({
    small: { name: 'Biên bản', blocks: outlineOf('Small', 3_000) },
    middle: { name: 'Đơn đề nghị', blocks: outlineOf('Middle', 6_000) },
    large: { name: 'Hợp đồng', blocks: outlineOf('Large', 15_000) },
    huge: { name: 'Quy chế', blocks: outlineOf('Huge', 20_000) },
  })
  const given = async (request: string) => {
    const entry = entriesOf(await templateChoices(handle, ACCOUNT, {}, request))
    return ['small', 'middle', 'large', 'huge'].filter(id => entry(id).includes('\n~~~\n## '))
  }
  assert.deepEqual(await given('Viết báo cáo'), ['small'])
  assert.deepEqual(await given('viet DON DE NGHI, gui hom nay'), ['middle'])
  assert.deepEqual(await given('Soạn “Hợp đồng” thuê kho'), ['large'])
  assert.deepEqual(await given('Soạn quy chế'), ['small'])
  assert.deepEqual(await given('Soạn hợp đồngs'), ['small'])
})

test('a template is not named by a name that stands only inside the longer name of another template, and two named ones both get their room', async () => {
  const handle = listing({
    contract: { name: 'Hợp đồng', blocks: outlineOf('Chung', 5_000) },
    labour: { name: 'Hợp đồng lao động', blocks: outlineOf('Lao động', 5_100) },
  })
  const given = async (request: string) => {
    const entry = entriesOf(await templateChoices(handle, ACCOUNT, {}, request))
    return ['contract', 'labour'].filter(id => entry(id).includes('\n~~~\n## '))
  }
  assert.deepEqual(await given('Soạn hợp đồng lao động cho nhân viên mới'), ['labour'])
  assert.deepEqual(await given('Soạn hợp đồng lao động\nHợp đồng lao động'), ['labour'])
  assert.deepEqual(await given('Soạn hợp đồng thuê kho'), ['contract'])
  assert.deepEqual(await given('Soạn hợp đồng lao động, rồi một hợp đồng thuê kho'), ['contract', 'labour'])
})

test('of more templates than the list holds, the ones that the request names are always in it', async () => {
  const handle = listing(Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`t${String(i + 1).padStart(2, '0')}`, { name: i === 24 ? 'Biên bản họp' : `Mẫu ${i + 1}`, blocks: outlineOf(`Mục ${i + 1}`, 10) }])))
  const listed = async (request: string) => [...((await templateChoices(handle, ACCOUNT, {}, request)) ?? '').matchAll(/^- "(t\d+)"/gm)].map(match => match[1])
  const first = Array.from({ length: 20 }, (_, i) => `t${String(i + 1).padStart(2, '0')}`)
  assert.deepEqual(await listed('Viết báo cáo'), first)
  assert.deepEqual(await listed('Viết biên bản họp hôm nay'), ['t25', ...first.slice(0, 19)])
  assert.deepEqual(await listed('Dùng Mẫu 2'), ['t02', ...first.filter(id => id !== 't02')])
})

test('a work item that names a template in its title gives the outline of that template first', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [
    { mutationId: 't-1', collection: 'documentTemplates', id: 'dt-long', op: 'put', data: { name: 'Hợp đồng', blocks: outlineOf('Điều khoản', 15_000) } },
    { mutationId: 'i-1', collection: 'issues', id: 'MKT-42', op: 'put', data: { title: 'Hợp đồng thuê kho', status: 'todo' } },
  ])
  await startWork(s, browser, { sessionId: 'ses-1', issueId: 'MKT-42', message: 'Làm giúp tôi' })
  assert.match(headOf(await runner.claim()), /\n~~~\n## Điều khoản\n/)
})

test('the template instructions keep the title requested at the start of a new document', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const runner = s.runner(await s.pair(browser.accountId))
  await s.sync(browser, [{ mutationId: 't-1', collection: 'documentTemplates', id: 'dt-own', op: 'put', data: TEMPLATE }])
  await startWork(s, browser, { sessionId: 'ses-1', title: 'Mời', message: 'Viết Thư mời' })
  const rules = headOf(await runner.claim())
  assert.match(rules, /Start report\.md with one line, “# ” and the document’s title/)
  assert.match(rules, /To use one, save report\.md with the title and the body only/)
})
