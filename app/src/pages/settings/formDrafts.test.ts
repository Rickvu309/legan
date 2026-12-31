import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DocumentTemplate, PersonRole, TemplateField } from '../../../../shared/index.ts'
import { NO_CHANGES, accessSaved, editField, fieldsNow, removeField, templateSaved } from './formDrafts.ts'

const field = (id: string, more: Partial<TemplateField> = {}): TemplateField => ({ id, label: `Label ${id}`, required: false, ...more })
const opened = (): DocumentTemplate => ({
  id: 'memo', name: 'Memo', summary: 'Short', standard: '', layout: 'plain', guidelines: ['plain-words'], blocks: [{ id: 'b1', type: 'p', text: 'Dear' }], fields: [field('a'), field('b')],
  format: { paper: 'A4', width: 210, height: 297, margins: { top: 25, bottom: 25, left: 25, right: 25 }, font: 'Arial', size: 11, line: 1.15, indent: 0, after: 6, align: 'left' },
})
const none = NO_CHANGES.fields

test('a saved template keeps what others changed meanwhile, also inside the page format', () => {
  const theirs = opened()
  Object.assign(theirs, { summary: 'Theirs', guidelines: [], blocks: [{ id: 'b2', type: 'p', text: 'Their outline' }] })
  Object.assign(theirs.format, { size: 13, margins: { ...theirs.format.margins, left: 30 } })
  const saved = templateSaved(theirs, { ...NO_CHANGES, words: { name: ' Mine ' }, page: { font: 'Georgia' }, margins: { top: 10 } })
  assert.deepEqual(saved, { ...theirs, name: 'Mine', format: { ...theirs.format, font: 'Georgia', margins: { top: 10, bottom: 25, left: 30, right: 25 } } })
  assert.deepEqual(templateSaved(theirs, NO_CHANGES), theirs)
})

test('fields that others added, changed or removed stay so, beside the own changes', () => {
  const [a, b] = opened().fields as [TemplateField, TemplateField]
  const draft = { ...editField(removeField(none, [a, b], 'b'), a, { label: 'Mine' }), added: [field('mine')] }
  assert.deepEqual(fieldsNow([a, b], draft), [{ ...a, label: 'Mine' }, field('mine')])
  assert.deepEqual(fieldsNow([{ ...a, required: true }, b, field('theirs')], draft), [{ ...a, label: 'Mine', required: true }, field('theirs'), field('mine')])
  assert.deepEqual(fieldsNow([b], { ...none, added: [field('mine')] }), [b, field('mine')])
})

test('changed words keep a field, whoever removed it', () => {
  const [a, b] = opened().fields as [TemplateField, TemplateField]
  assert.deepEqual(fieldsNow([b], editField(none, a, { label: 'Mine' })), [b, { ...a, label: 'Mine' }])
  assert.deepEqual(fieldsNow([b], editField(editField(none, a, { label: 'Mine' }), { ...a, label: 'Mine' }, { label: a.label })), [b])
  assert.deepEqual(fieldsNow([{ ...a, label: 'Theirs' }, b], removeField(none, [a, b], 'a')), [{ ...a, label: 'Theirs' }, b])
})

test('a field that someone removed stays removed when only its options were changed', () => {
  const [a, b] = opened().fields as [TemplateField, TemplateField]
  assert.deepEqual(fieldsNow([b], editField(none, a, { required: true })), [b])
  assert.deepEqual(fieldsNow([{ ...a, required: true, multiline: true }, b], removeField(none, [a, b], 'a')), [b])
  assert.deepEqual(fieldsNow([b], editField(none, a, { placeholder: 'Mine' })), [b, { ...a, placeholder: 'Mine' }])
})

test('a field that comes back with other words can be removed again, and one that was added goes for good', () => {
  const [a, b] = opened().fields as [TemplateField, TemplateField]
  const theirs = [{ ...a, label: 'Theirs' }, b]
  assert.deepEqual(fieldsNow(theirs, removeField(removeField(none, [a, b], 'a'), theirs, 'a')), [b])
  const edited = editField(none, a, { label: 'Mine' })
  assert.deepEqual(fieldsNow([b], removeField(edited, [b], 'a')), [b])
  assert.deepEqual(removeField(editField({ ...none, added: [field('mine')] }, field('mine'), { label: 'Named' }), [a, b], 'mine'), none)
})

test('a field without a name is not saved, and names are trimmed', () => {
  const fields = { ...none, added: [field('x', { label: ' Due ' }), field('y', { label: ' ' })] }
  assert.deepEqual(templateSaved(opened(), { ...NO_CHANGES, fields }).fields.map(one => one.label), ['Label a', 'Label b', 'Due'])
})

test('saved access changes only the role and the teams that were switched', () => {
  const role: PersonRole = 'Member'
  const now = {
    people: [{ id: 'an', role, teams: ['law', 'tax'] }, { id: 'me', role: 'Admin' as PersonRole }],
    teams: [{ id: 'law', members: ['me', 'an'] }, { id: 'tax', members: ['an'] }, { id: 'ops', members: ['me'] }, { id: 'new', members: [] }],
  }
  const saved = accessSaved(now, 'an', 'me', null, new Map([['law', false], ['ops', true]]))
  assert.deepEqual(saved.people, [{ id: 'an', role, teams: ['tax', 'ops'] }, now.people[1]])
  assert.deepEqual(saved.teams, [{ id: 'law', members: ['me'] }, now.teams[1], { id: 'ops', members: ['me', 'an'] }, now.teams[3]])
  assert.equal(accessSaved(now, 'an', 'me', 'Admin', new Map()).people[0]?.role, 'Admin')
  assert.deepEqual(accessSaved(now, 'an', 'me', null, new Map()), now)
  assert.deepEqual(accessSaved(now, 'me', 'me', null, new Map([['tax', true]])).teams[1], { id: 'tax', members: ['an', 'me'], joined: true })
})

test('saved access leaves a team alone whose members aren’t known', () => {
  const now = { people: [{ id: 'an', role: 'Member' as PersonRole, teams: [] }], teams: [{ id: 'ops' }, { id: 'law', members: [] }] }
  const saved = accessSaved(now, 'an', 'me', null, new Map([['ops', true], ['law', true]]))
  assert.deepEqual(saved, { people: [{ id: 'an', role: 'Member', teams: ['law'] }], teams: [{ id: 'ops' }, { id: 'law', members: ['an'] }] })
})
