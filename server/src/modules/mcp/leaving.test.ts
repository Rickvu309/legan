import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as rules from './leaving.ts'

const GONE = new Set(['issues\0A-1', 'projects\0launch', 'documents\0d-1'])
type Written = Parameters<typeof rules.goesAlong>[0]
const PLACED = { title: 'Plan', project: 'launch', team: 'crew', visibility: 'Crew', pinnedToTeam: 'crew' }
const FREED = { title: 'Plan', project: null, team: null, visibility: 'Restricted', pinnedToTeam: null }
const row = (collection: string, before: Written['before'], data: Written['data'] = null, id = 'x'): Written => ({ collection, id, before, data })

function checkLinks(isLetGo: typeof import('./leaving.ts').isLetGo) {
  const held = { title: 'Pack', parent: 'A-1', project: 'launch' }
  const kept: Record<string, Written> = {
    'another field changes too': row('issues', held, { ...held, parent: null, title: 'Other' }),
    'the link went to something that is still there': row('issues', { ...held, parent: 'A-2' }, { ...held, parent: null }),
    'the link goes to another record': row('issues', held, { ...held, parent: 'A-3' }),
    'nothing changes': row('issues', held, held),
    'a list loses more': row('projects', { resources: ['d-1', 'd-2'] }, { resources: [] }),
    'it is deleted itself': row('issues', held),
    'the title of a document changes too': row('documents', PLACED, { ...FREED, title: 'Other' }),
    'the name of a project changes too': row('projects', { name: 'Year', resources: ['d-1'] }, { name: 'Other', resources: [] }),
    'a document opens up': row('documents', PLACED, { ...FREED, visibility: 'Workspace' }),
    'a document moves to another team': row('documents', PLACED, { ...FREED, team: 'other' }),
    'a document is pinned for another team': row('documents', PLACED, { ...FREED, pinnedToTeam: 'other' }),
    'a closed document opens up': row('documents', { ...PLACED, visibility: 'Only you' }, FREED),
    'a page whose parent went leaves its team': row('documents', { parent: 'd-1', team: 'crew' }, { parent: null, team: null }),
  }
  for (const [why, one] of Object.entries(kept)) assert.equal(isLetGo(one, GONE), false, why)
  assert.equal(isLetGo(row('issues', held, { ...held, parent: null }), GONE), true)
  assert.equal(isLetGo(row('issues', held, { ...held, project: null, changedAt: 'now' }), GONE), true)
  assert.equal(isLetGo(row('documents', { project: 'launch', team: 'crew', visibility: 'Crew' }, { project: null, visibility: 'Restricted' }), GONE), true)
  assert.equal(isLetGo(row('documents', PLACED, FREED), GONE), true)
  assert.equal(isLetGo(row('documents', { ...PLACED, visibility: 'Only you' }, { ...FREED, visibility: 'Only you' }), GONE), true)
  assert.equal(isLetGo(row('projects', { resources: ['d-1', 'd-2'] }, { resources: ['d-2'] }), GONE), true)
}

function checkRows(goesAlong: typeof import('./leaving.ts').goesAlong) {
  const along: Written[] = [
    row('updates', { kind: 'project', target: 'launch' }), row('library', { doc: 'd-1' }), row('drafts', { value: 'Soon' }, null, 'launch'), row('activity', { value: [] }, null, 'A-1'),
    row('deletedDocuments', null, { doc: { id: 'd-1' } }, 'd-1'), row('initiatives', { name: 'Year', projects: ['launch', 'later'] }, { name: 'Year', projects: ['later'] }),
    row('storeValues', { value: ['d-1', 'd-2'] }, { value: ['d-2'] }, 'pins'), row('storeValues', { value: [{ kind: 'issue', id: 'A-1' }] }, { value: [] }, 'favorites\u001facct'), row('storeValues', { value: 2 }, { value: 1 }, 'reviewsPending'),
  ]
  for (const one of along) assert.equal(goesAlong(one, GONE), true, one.collection)
  const stays: Written[] = [
    row('updates', { kind: 'initiative', target: 'launch' }), row('updates', { kind: 'project', target: 'later' }), row('library', { doc: 'd-2' }), row('drafts', { value: 'Soon' }, null, 'later'), row('activity', { value: [] }, null, 'A-2'),
    row('deletedDocuments', null, { doc: { id: 'd-2' } }, 'd-1'), row('deletedDocuments', { doc: { id: 'd-1' } }, null, 'd-1'), row('initiatives', { name: 'Year', projects: ['launch'] }, { name: 'Other', projects: [] }),
    row('initiatives', { name: 'Year', projects: ['launch', 'later'] }, { name: 'Year', projects: [] }), row('initiatives', { projects: ['launch'] }), row('storeValues', { value: ['d-1', 'd-2'] }, { value: [] }, 'pins'),
    row('storeValues', { value: [{ kind: 'project', id: 'A-1' }] }, { value: [] }, 'favorites'), row('storeValues', { value: 1 }, { value: 2 }, 'reviewsPending'), row('storeValues', { value: {} }, { value: null }, 'settings'),
  ]
  stays.push(row('activity', { kind: 'comment', issue: 'A-2', text: 'Other' }, null, 'A-1'), row('activity', { issue: 'A-2', value: [] }, null, 'A-1'))
  for (const one of stays) assert.equal(goesAlong(one, GONE), false, JSON.stringify(one))
  assert.equal(goesAlong(row('storeValues', { value: 2 }, { value: 1 }, 'reviewsPending'), new Set(['projects\0launch', 'documents\0d-1'])), false)
}

test('the pending count needs a deletion', () => {
  assert.equal(rules.goesAlong(row('storeValues', { value: 3 }, { value: 1 }, 'reviewsPending'), new Set()), false)
})

test('a child retains visibility', () => {
  assert.equal(rules.isLetGo(row('documents', { parent: 'd-1', visibility: 'Only you' }, { parent: null, visibility: 'Workspace' }), GONE), false)
})

test('links and rows agree', () => {
  checkLinks(rules.isLetGo)
  checkRows(rules.goesAlong)
})

const variants = [
  ["field === 'changedAt'", "field === 'changedAt' || field === 'title'"],
  ["!left.includes('project')", 'false'],
  ["data?.[field] === 'Restricted'", 'true'],
  ["before?.[field] !== 'Only you'", 'true'],
  ["(data?.[field] ?? null) === null", "field === 'team' || (data?.[field] ?? null) === null"],
  ["(data?.[field] ?? null) === null", "field === 'pinnedToTeam' || (data?.[field] ?? null) === null"],
  ["return field === 'visibility'", "return field === 'title' ? true : field === 'visibility'"],
  ["if (collection === 'issues')", "if (collection === 'projects' && field === 'name') return true\n  if (collection === 'issues')"],
  ["isGone(before[field])", 'true'],
  ["!data[field]", 'true'],
  ["isDeepStrictEqual(data[field], before[field].filter(id => !isGone(id)))", 'true'],
  ["before?.['kind'] === 'project'", 'true'],
  ["isGone('projects', before['target'])", 'true'],
  ["isGone('documents', before?.['doc'])", 'true'],
  ["isGone('projects', plain)", 'true'],
  ["isGone('issues', id)", 'true'],
  ["!before?.['issue']", 'true'],
  ["Array.isArray(before?.['value'])", 'true'],
  ["fieldOf(data['doc'], 'id') === id", 'true'],
  ["isGone('documents', id)", 'true'],
  ["isDeepStrictEqual({ ...data, [field]: null }, { ...before, [field]: null })", 'true'],
  ["isDeepStrictEqual(data?.[field], listOf(before?.[field]).filter(item => !leaves(item)))", 'true'],
  ["fieldOf(one, 'kind') === 'issue'", 'true'],
  ["[...gone].some(key => key.startsWith('issues\\0'))", 'true'],
  ["data['value'] < Number(before?.['value'])", 'true'],
] as const

for (const [i, [from, to]] of variants.entries()) {
  test(`the checks distinguish case ${i + 1}`, async () => {
    const original = readFileSync(new URL('./leaving.ts', import.meta.url), 'utf8')
    const one = original.replace(from, to)
    assert.notEqual(one, original)
    const source = stripTypeScriptTypes(one)
    const changed = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`) as typeof rules
    assert.throws(() => {
      checkLinks(changed.isLetGo)
      checkRows(changed.goesAlong)
    }, assert.AssertionError)
  })
}
