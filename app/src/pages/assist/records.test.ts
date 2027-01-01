import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findRecords, searchElsewhere, searchProject, withKey, type FoundRecord } from './records.ts'

const PLAIN = { recent: [], commands: [], shortcuts: [], inside: true, results: null }

const record = (key: string, title: string, kind = 'Requirement', project = 'a'): FoundRecord => ({
  id: key, key, title, kind, project, to: `/${key}`, icon: '', words: () => '', lines: () => [], when: () => '', place: project === 'a' ? 'Client portal' : 'Payroll', done: false, lead: null,
  created: '2027-01-10T08:00:00.000Z', updated: '2027-01-10T08:00:00.000Z',
})
const records = [
  record('REQ-10', 'Export invoices'), record('REQ-1', 'Nhắc hạn thanh toán'), record('REQ-2', 'Đối soát', 'Requirement', 'b'),
  record('WO-1', 'Send the reminder', 'Work order'), record('WO-11', 'Reminder table', 'Work order', 'b'), record('BP-1', 'Uses REQ 1 rules', 'Blueprint'),
]
const keys = (q: string, project: string | null = null) => findRecords({ ...PLAIN, project, records }, q).map(one => one.record.key)

test('a key is found however it is typed, and the whole key comes first', () => {
  for (const q of ['REQ-1', 'req1', 'req 1', 'Req-1 ']) assert.equal(keys(q)[0], 'REQ-1', q)
  assert.deepEqual(keys('wo 1'), ['WO-1', 'WO-11'])
  assert.deepEqual(keys('req1'), ['REQ-1', 'REQ-10'])
})

test('a typed hyphen counts in a key with digits before it, and without one both readings match', () => {
  const quarters = ['Q4-12', 'Q41-2', 'Q4-1'].map(key => record(key, 'Report'))
  const matching = (q: string) => findRecords({ ...PLAIN, project: null, records: quarters }, q).flatMap(one => one.whole ? [one.record.key] : [])
  for (const q of ['Q4-12', 'q4-12', ' q4 - 12 ']) assert.deepEqual(matching(q), ['Q4-12'], q)
  for (const q of ['q412', 'Q4 12']) assert.deepEqual(matching(q), ['Q4-12', 'Q41-2'], q)
  for (const q of ['', 'q4', 'q4-']) assert.deepEqual(matching(q), [], q)
})

test('a key typed without its hyphen finds every issue it can mean, and nothing typed finds none', () => {
  const issues = [{ id: 'A1-1' }, { id: 'A1-11' }, { id: 'A11-1' }]
  const ids = (q: string) => withKey(issues, q).map(issue => issue.id)
  assert.deepEqual(ids('a111'), ['A1-11', 'A11-1'])
  assert.deepEqual(ids('A11-1'), ['A11-1'])
  for (const q of ['', '  ']) assert.deepEqual(ids(q), [], q)
})

test('Vietnamese matches with and without accents', () => {
  for (const q of ['nhac han', 'nhắc hạn', 'thanh toan nhac']) assert.deepEqual(keys(q), ['REQ-1'], q)
  assert.deepEqual(keys('doi soat'), ['REQ-2'])
})

test('records of the open project come first, but not before a whole key', () => {
  assert.deepEqual(keys('reminder', 'b'), ['WO-11', 'WO-1'])
  assert.deepEqual(keys('reminder', 'a'), ['WO-1', 'WO-11'])
  assert.equal(keys('wo1', 'b')[0], 'WO-1')
})

test('nothing typed, nothing found', () => {
  assert.deepEqual(keys('  '), [])
  assert.deepEqual(findRecords(null, 'req'), [])
})

test('in a project the exact key or title comes first, then titles that start with the words, then any match, then the text', () => {
  const written = (key: string, title: string, lines: string[] = [], project = 'a') => ({ ...record(key, title, key.startsWith('WO') ? 'Work order' : 'Requirement', project), lines: () => lines })
  const list = [
    written('REQ-4', 'Clients want a reminder'), written('REQ-5', 'Nightly job', ['Every night it looks for invoices and will remind clients who have not paid by then.']), written('REQ-6', 'Remind clients before an invoice is due'),
    written('REQ-7', 'Remind clients'), written('WO-8', 'Late: remind clients again'), written('REQ-9', 'Remind clients elsewhere', [], 'b'),
  ]
  const found = { ...PLAIN, project: 'a', records: list }
  assert.deepEqual(searchProject(found, 'remind clients').map(one => one.record.key), ['REQ-7', 'REQ-6', 'WO-8', 'REQ-4', 'REQ-5'])
  assert.equal(searchProject(found, 'remind clients').at(-1)!.line, '…looks for invoices and will remind clients who have not paid by then.')
  assert.deepEqual(searchProject(found, 'remind clients', 'Work order').map(one => one.record.key), ['WO-8'])
  assert.deepEqual(searchProject(found, 'req9').map(one => one.record.key), ['REQ-9'])
  assert.deepEqual(searchProject(found, ' '), [])
  assert.deepEqual(searchElsewhere(found, 'remind clients').map(one => one.record.key), ['REQ-9'])
  assert.deepEqual(searchElsewhere(found, 'req9'), [])
  assert.deepEqual(searchProject(found, 'remind clients', null, 2).map(one => one.record.key), ['REQ-7', 'REQ-6', 'WO-8', 'REQ-4'])
  assert.deepEqual(searchProject({ ...found, project: null }, 'remind clients').map(one => one.record.key), ['REQ-7', 'REQ-6', 'REQ-9', 'WO-8', 'REQ-4', 'REQ-5'])
})

test('the line around a match begins and ends with a whole character, and is no longer than before', () => {
  for (const sign of ['👋', '👨‍👩‍👧', '🇻🇳']) for (let shift = 0; shift < sign.length; shift++) {
    const line = `${'x'.repeat(shift)}${sign.repeat(40)} needle ${sign.repeat(40)}`
    const [hit] = searchProject({ ...PLAIN, project: 'a', records: [{ ...record('REQ-1', 'Plan'), lines: () => [line] }] }, 'needle')
    const shown = hit!.line!.replace(/^…|…$/g, '')
    const letters = (text: string) => [...new Intl.Segmenter().segment(text)].map(({ segment }) => segment)
    assert.ok(shown.includes(' needle ') && letters(shown).every(letter => letter === sign || /^[a-z ]$/.test(letter)), JSON.stringify(shown))
    assert.ok(shown.length <= 28 + 6 + 56, `${shown.length}`)
  }
})

test('the line around a match shows the match, also in a line that writes its marks as characters of their own', () => {
  const lineOf = (form: 'NFC' | 'NFD') => {
    const line = `${'Ễ ấ ộ '.repeat(20)}Nhắc hạn ${'ễ ấ ộ '.repeat(20)}`.normalize(form)
    return searchProject({ ...PLAIN, project: 'a', records: [{ ...record('REQ-1', 'Plan'), lines: () => [line] }] }, 'nhac han')[0]!.line!.normalize('NFC')
  }
  for (const form of ['NFC', 'NFD'] as const) assert.match(lineOf(form), /^….*Nhắc hạn .*…$/)
})
