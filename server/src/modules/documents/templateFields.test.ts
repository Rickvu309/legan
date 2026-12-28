import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import type { WorkspaceHandle, WorkspaceRecord } from '../workspace/index.ts'
import { docState } from './store.ts'
import { everyPart, p, pdfText, setup } from './testing/documents.ts'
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
