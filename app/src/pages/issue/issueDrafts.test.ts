import { test } from 'node:test'
import assert from 'node:assert/strict'
import { asked, keptForm, startForm, type Draft } from './issueDrafts.ts'

const memo = { id: 'client-memo', values: { thread: 'From: Mai', reader: 'Board' }, files: [] }
const { form: blank } = startForm({}, { team: 'mkt' }, {})
const working: Draft = { ...blank, title: 'Client memo from an email thread', tool: memo }
test('a copy of a private issue stays private, also when it waits as a draft', () => {
  const { form, slot } = startForm({}, { team: 'mkt', title: 'Pay', importedPrivate: true }, { title: 'Pay' })
  assert.equal(form.importedPrivate, true)
  assert.equal(startForm({ [slot]: form }, { team: 'mkt' }, {}).form.importedPrivate, true)
  assert.equal('importedPrivate' in blank, false)
})

const open = (drafts: Parameters<typeof startForm>[0], own: { title?: string; description?: string } = {}) => startForm(drafts, { team: 'mkt', ...own }, own)

test('a form opened with its own text shows that text without the saved tool, and the tool waits for the plain form', () => {
  const { drafts } = keptForm({}, 'mkt', working)
  const { form, slot } = open(drafts, { description: 'The lift is late' })
  assert.deepEqual([form.title, form.description, form.tool ?? null], ['', 'The lift is late', null])
  const typed = keptForm(drafts, slot, form)
  assert.deepEqual(open(typed.drafts).form.tool, memo)
  const closed = keptForm(typed.drafts, typed.slot, null)
  assert.deepEqual(open(closed.drafts).form, { ...working, tool: memo })
})

test('text typed beside a saved tool comes back once the tool is done, and a second tool replaces neither', () => {
  const { drafts } = keptForm({}, 'mkt', working)
  const { form, slot } = open(drafts, { title: 'Order cups' })
  const both = keptForm(drafts, slot, { ...form, tool: { ...memo, id: 'proposal' } })
  const third = open(both.drafts, { title: 'Book the venue' })
  assert.deepEqual([third.form.title, third.form.tool ?? null], ['Book the venue', null])
  const all = keptForm(both.drafts, third.slot, third.form).drafts
  const first = open(all)
  assert.equal(first.form.tool?.id, 'client-memo')
  const second = open(keptForm(all, first.slot, null).drafts)
  assert.deepEqual([second.form.title, second.form.tool?.id], ['Order cups', 'proposal'])
})

test('a draft moved to another team leaves that team’s saved tool and its own old place alone', () => {
  const { drafts } = keptForm({}, 'mkt', working)
  const moved = keptForm(drafts, 'fin', { ...blank, title: 'Order cups' })
  assert.deepEqual(open(moved.drafts).form.tool, memo)
  const back = keptForm(moved.drafts, moved.slot, { ...blank, team: 'fin', title: 'Order cups' })
  assert.deepEqual(Object.keys(back.drafts), ['mkt', 'fin'])
})

test('a plain draft still takes the text a form is opened with', () => {
  const { drafts } = keptForm({}, 'mkt', { ...blank, title: 'Check the venue' })
  const { form } = open(drafts, { description: 'Ask about parking' })
  assert.deepEqual([form.title, form.description], ['Check the venue', 'Ask about parking'])
})

test('the issue leaves its description out only when the tool’s input holds that text', () => {
  const description = 'From: Mai'
  assert.equal(asked({ ...working, description }), '')
  assert.equal(asked({ ...working, description: 'The lift is late' }), 'The lift is late')
  assert.equal(asked({ ...working, description, tool: { ...memo, id: 'one-page-brief' } }), description)
  assert.equal(asked({ ...blank, description }), description)
  assert.equal(asked({ ...working, description, outside: true }), description)
})

test('creating an issue clears its slot with just the files sent on that issue', async () => {
  const { finishForm } = await import('./issueDrafts.ts')
  const { update, getState } = await import('../../lib/store.ts')
  update({ issueDrafts: { mkt: working, 'mkt:2': blank } })
  const ready = [{ fileId: 'file-1', name: 'report', size: 4, text: 'ok', lineCount: 1, truncated: false }]
  const calls: unknown[] = []
  finishForm('mkt', { clear: sent => calls.push(sent) }, ready)
  assert.deepEqual([getState().issueDrafts, calls], [{ 'mkt:2': blank }, [ready]])
})

test('an issue begun from a comment or as a copy is marked until its draft is gone, however much is edited', () => {
  for (const own of [{ description: 'The lift is late' }, { title: 'Pay', description: 'By Friday' }]) {
    const { form, slot } = open({}, own)
    assert.equal(form.filled, true)
    const { drafts, slot: kept } = keptForm({}, slot, { ...form, title: 'Mine', description: 'All mine' })
    assert.equal(open(drafts).form.filled, true)
    assert.equal('filled' in open(keptForm(drafts, kept, null).drafts).form, false)
  }
  assert.equal('filled' in blank, false)
})
