import test from 'node:test'
import assert from 'node:assert/strict'
import { canAgentRead } from '../../lib/issueFields.ts'
import { readCsv, guessAll, mapRows, importedIssues } from './importRows.ts'

const parseCsv = (input: string | Uint8Array) => readCsv(input).rows

const session = { me: 'me' }
const teams = [
  { id: 'cl', name: 'Client work', key: 'CL', joined: true, members: ['me'] },
  { id: 'mkt', name: 'Advisory', key: 'ADV', joined: true, members: ['me', 'ln'] },
]
const people = [{ id: 'me', name: 'Minh', email: 'minh@example.com' }, { id: 'ln', name: 'Lan', email: 'lan@example.com' }]
const projects = [{ id: 'launch', name: 'Launch', team: 'mkt' }, { id: 'follow', name: 'Follow up', team: 'cl' }]
const issues = [
  { id: 'ADV-7', title: 'Email', team: 'mkt', project: 'launch', status: 'in-review', assignee: 'me', dueSort: 14 },
  { id: 'ADV-9', title: 'Ads', team: 'mkt', project: 'launch', status: 'done', assignee: 'ln', dueSort: 17 },
  { id: 'ADV-10', title: 'Post', team: 'mkt', project: 'launch', status: 'canceled' },
  { id: 'CL-1', title: 'Invoice', team: 'cl', project: 'follow', status: 'backlog', dueSort: 24 },
  { id: 'CL-2', title: 'Billing', team: 'cl', status: 'backlog', importedPrivate: true },
]
const documents = [
  { id: 'brief', title: 'Brief', owner: 'ln', project: 'launch', access: [{ person: 'me', role: 'Can view' }] },
  { id: 'draft', title: 'Notes', owner: 'me', visibility: 'Only you', draft: true },
  { id: 'private', owner: 'ln', visibility: 'Restricted', team: 'mkt', access: [{ person: 'ln', role: 'Owner' }] },
  { id: 'manual', title: 'Manual', owner: 'ln', unlisted: true, visibility: 'Workspace', access: [] },
]
const state = { session, teams, people, issues, projects, documents, labels: [], updates: [], reviews: [], automationRuns: {}, savedViews: [] }
const ids = (rows: readonly { id: string }[]) => rows.map(r => r.id)

test('semicolon imports keep commas in titles and ignore the opening byte order mark', () => {
  assert.deepEqual(parseCsv('\uFEFF"Title";Owner;Due date\r\nPlan, review;Lan;2027-01-16'), [
    ['Title', 'Owner', 'Due date'], ['Plan, review', 'Lan', '2027-01-16'],
  ])
})

test('tab imports ignore separators inside quoted headings and values', () => {
  assert.deepEqual(parseCsv('"Title, ""task""; name"\tOwner\n"Plan\tand review"\tLan'), [
    ['Title, "task"; name', 'Owner'], ['Plan\tand review', 'Lan'],
  ])
})

test('a single column keeps punctuation in later rows', () => {
  assert.deepEqual(parseCsv('Title\nPlan, review; send\tnow'), [['Title'], ['Plan, review; send\tnow']])
})

test('import matches Vietnamese names, teams and emails in either Unicode form', () => {
  for (const form of ['NFC', 'NFD'] as const) {
    const other = form === 'NFC' ? 'NFD' : 'NFC'
    const person = { id: 'p', name: 'Nguyễn'.normalize(form), email: 'tú@example.com'.normalize(form) }
    const team = { id: 't', name: 'Kế hoạch'.normalize(form) }
    const rows = [person.name, person.email].map(owner => ['Plan', owner.normalize(other), team.name.normalize(other)])
    const result = mapRows(rows, ['Title', 'Owner', 'Team'], { people: [person], teams: [team] })
    assert.deepEqual(result.skipped, [])
    assert.deepEqual(result.ready.map(row => [row.assignee, row.team]), [['p', 't'], ['p', 't']])
  }
})

test('equivalent spellings of two owners stay ambiguous', () => {
  const owners = [{ id: 'a', name: 'Nguyễn' }, { id: 'b', name: 'Nguyễn'.normalize('NFD') }]
  const result = mapRows([['Plan', 'Nguyễn']], ['Title', 'Owner'], { teams, defaultTeam: teams[0], people: owners })
  assert.deepEqual(result.skipped.map(row => row.error), ['Unknown owner'])
})

test('CSV maps quoted fields and preserves corrected owner, date, priority and team', () => {
  const [header, ...rows] = parseCsv('Task,Owner,Team,Description,Due date,Priority\r\n"Plan, review",LAN@EXAMPLE.COM,Advisory,"one\ntwo",2027-01-16,High\r\n"Say ""hi""",,CL,,2027-02-01,Urgent\nFollow,me,mkt,,2027-02-29,none')
  const { ready, skipped } = mapRows(rows, guessAll(header!), { ...state, defaultTeam: teams[0] })
  assert.deepEqual(skipped.map(s => s.error), ['Missing owner', 'Use YYYY-MM-DD for the due date'])
  const made = importedIssues(state, [...ready, { ...skipped[0]!, assignee: 'ln' }, ...ready], 'me')
  assert.deepEqual(ids(made), ['ADV-11', 'CL-3', 'ADV-12'])
  assert.equal(made[0]!.title, 'Plan, review')
  assert.equal(made[0]!.description, 'one\ntwo')
  assert.equal(made[1]!.title, 'Say "hi"')
  assert.equal(made[1]!.assignee, 'ln')
  assert.equal(made[1]!.priority, 'urgent')
  assert.equal(made[1]!.due, 'Feb 1')
  assert.equal(canAgentRead(made[1]!), false)
  assert.equal(canAgentRead({ ...made[1]!, project: 'follow' }), true)
  assert.throws(() => parseCsv('Title\n"unclosed'), /closing quote/)
})

test('an ambiguous or invalid CSV field never silently assigns the wrong person or team', () => {
  const result = mapRows([['', 'me', 'cl'], ['A', 'Lan', 'cl'], ['B', 'me', 'unknown'], ['C', 'me', 'cl', 'wrong']],
    ['Title', 'Owner', 'Team', 'Priority'], { teams, people: [...people, { name: 'Lan', id: 'other' }] })
  assert.equal(result.ready.length, 0)
  assert.deepEqual(result.skipped.map(s => s.error), ['Missing title', 'Unknown owner', 'Unknown team', 'Unknown priority'])
})

test('a row with a title over the limit is imported with its title cut and its other fields whole', () => {
  const { ready } = mapRows([['a'.repeat(600), 'All of it', 'ADV']], ['Title', 'Description', 'Team'], { ...state, defaultTeam: teams[0] })
  const [made] = importedIssues(state, ready, 'me')
  assert.equal(made?.title, `${'a'.repeat(499)}…`)
  assert.equal(made?.description, 'All of it')
})

test('an imported issue keeps the creation date its file gives, as a day or as an exact time', () => {
  const [header, ...rows] = parseCsv('Title,Owner,Created at\nPlan,me,2026-11-03\nReview,me,2026-11-04T08:15:00.000Z\nSign,,2026-11-05T15:15:00+07:00')
  const { ready, skipped } = mapRows(rows, guessAll(header!), { ...state, defaultTeam: teams[0] })
  assert.deepEqual(skipped.map(s => s.error), ['Missing owner'])
  const made = importedIssues(state, [...ready, { ...skipped[0]!, assignee: 'ln' }], 'me')
  const day = new Date(made[0]!.createdAt!)
  assert.deepEqual([day.getFullYear(), day.getMonth() + 1, day.getDate()], [2026, 11, 3])
  assert.match(made[0]!.createdAt!, /^\d{4}-\d{2}-\d{2}T.*Z$/)
  assert.deepEqual(made.slice(1).map(i => i.createdAt), ['2026-11-04T08:15:00.000Z', '2026-11-05T08:15:00.000Z'])
})

test('an imported issue has no creation date when its file gives none', () => {
  for (const file of ['Title\nPlan', 'Title,Created\nPlan,']) {
    const [header, ...rows] = parseCsv(file)
    const { ready, skipped } = mapRows(rows, guessAll(header!), { ...state, defaultTeam: teams[0] })
    assert.equal(skipped.length, 0)
    const [made] = importedIssues(state, ready, 'me')
    assert.equal(made!.title, 'Plan')
    assert.equal('createdAt' in made!, false)
  }
})

test('a creation date column is not taken for the due date, and who created an issue is not a date', () => {
  assert.deepEqual(guessAll(['Title', 'Created date', 'Due date']), ['Title', 'Creation date', 'Due date'])
  assert.deepEqual(guessAll(['Title', 'created_at', 'Deadline']), ['Title', 'Creation date', 'Due date'])
  assert.deepEqual(guessAll(['Title', 'Created by', 'Creation date']), ['Title', 'Skip column', 'Creation date'])
})

test('a creation date Legan can’t read leaves the issue without one and is counted', () => {
  const { ready, skipped, undated } = mapRows([['A', '03/11/2026'], ['B', '2026-02-30'], ['C', '2026-02-30T08:00:00Z'], ['D', '2026-11-04T08:15:00']],
    ['Title', 'Creation date'], { ...state, defaultTeam: teams[0] })
  assert.equal(skipped.length, 0)
  assert.equal(undated, 4)
  assert.deepEqual(importedIssues(state, ready, 'me').map(i => 'createdAt' in i), Array(4).fill(false))
})

test('UTF-8 with or without a mark keeps Vietnamese letters', () => {
  for (const mark of ['', '\uFEFF']) {
    assert.deepEqual(parseCsv(new TextEncoder().encode(mark + 'Title,Owner\nĐề,Nguyên')), [['Title', 'Owner'], ['Đề', 'Nguyên']])
  }
})

test('Excel Unicode Text uses the mark to read both byte orders and tabs', () => {
  const text = '\uFEFFTitle\tOwner\r\nĐề\tNguyên'
  for (const little of [true, false]) {
    const data = new DataView(new ArrayBuffer(text.length * 2))
    for (let i = 0; i < text.length; i++) data.setUint16(i * 2, text.charCodeAt(i), little)
    assert.deepEqual(parseCsv(new Uint8Array(data.buffer)), [['Title', 'Owner'], ['Đề', 'Nguyên']])
  }
})

test('an invalid Windows byte or broken UTF-16 stops import before any row is used', () => {
  const windows = [...new TextEncoder().encode('Title\nValid\nNguy'), 0xea, 0x6e]
  for (const bytes of [windows, [0xff, 0xfe, 0x41], [0xfe, 0xff, 0x41], [0xff, 0xfe, 0, 0xd8], [0xfe, 0xff, 0xd8, 0]]) {
    assert.throws(() => parseCsv(new Uint8Array(bytes)), /CSV UTF-8/)
  }
})

test('empty and mark-only files still have no rows', () => {
  for (const bytes of [[], [0xef, 0xbb, 0xbf], [0xff, 0xfe], [0xfe, 0xff]]) {
    assert.deepEqual(parseCsv(new Uint8Array(bytes)), [])
  }
})

test('a literal question mark is valid UTF-8 and stays in the imported name', () => {
  assert.deepEqual(parseCsv(new TextEncoder().encode('Title\nNguy?n')), [['Title'], ['Nguy?n']])
})

function skippedNumbers(file: string) {
  const { rows: [header, ...rows], spreadsheetRows } = readCsv(file)
  return mapRows(rows, guessAll(header!), { ...state, defaultTeam: teams[0], spreadsheetRows: spreadsheetRows.slice(1) }).skipped.map(s => [s.row, s.error])
}

test('a skipped row has the number that the spreadsheet shows, where the heading is row 1', () => {
  assert.deepEqual(skippedNumbers('Title,Owner\nPlan,me\n,me\n"Two\nlines",nobody'), [[3, 'Missing title'], [4, 'Unknown owner']])
})

test('empty rows count in the number, above the heading too, and are not imported', () => {
  for (const end of ['\n', '\r\n', '\r']) {
    assert.deepEqual(skippedNumbers(['', 'Title;Owner', '', ';;', 'Plan;me', ' ; ', ';me', 'Call;nobody', ''].join(end)), [[7, 'Missing title'], [8, 'Unknown owner']])
  }
})

test('rows that come without their numbers are counted from the row below the heading', () => {
  const { ready, skipped } = mapRows([['Plan'], ['']], ['Title'], { ...state, defaultTeam: teams[0] })
  assert.deepEqual([...ready, ...skipped].map(r => r.row), [2, 3])
})

test('exact CSV field names take priority over earlier partial matches', () => {
  assert.deepEqual(guessAll(['Task ID', 'Title', 'Updated', 'Due date']), ['Skip column', 'Title', 'Skip column', 'Due date'])
})
