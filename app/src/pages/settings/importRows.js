import { dueFields, issueIdSource } from '../issue/fields.js'

export function parseCsv(text) {
  const out = []
  let row = [], cur = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += c }
    else if (c === '"') q = true
    else if (c === ',') { row.push(cur); cur = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; out.push(row); row = [] }
    else cur += c
  }
  if (cur !== '' || row.length) { row.push(cur); out.push(row) }
  if (q) throw new Error("A quoted value is missing its closing quote")
  return out.filter(r => r.some(x => x.trim() !== ''))
}

function guess(header) {
  const h = header.toLowerCase()
  if (/title|task|name|subject|summary/.test(h)) return 'Title'
  if (/desc|note|detail/.test(h)) return 'Description'
  if (/owner|assign/.test(h)) return 'Owner'
  if (/team|group/.test(h)) return 'Team'
  if (/due|deadline|date/.test(h)) return 'Due date'
  if (/priority/.test(h)) return 'Priority'
  return 'Skip column'
}
export function guessAll(headers) {
  const used = new Set()
  return headers.map(h => { const g = guess(h); if (g !== 'Skip column' && used.has(g)) return 'Skip column'; used.add(g); return g })
}

const normalize = text => (text || '').trim().toLowerCase()
const matches = (items, fields, value) => {
  const key = normalize(value)
  if (!key) return null
  // Prefer a unique id or email. Never assign a row based on an ambiguous display name.
  for (const field of fields) {
    const hits = items.filter(item => normalize(item[field]) === key)
    if (hits.length) return hits.length === 1 ? hits[0] : null
  }
  return null
}

function validDate(value) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function mapRows(rows, columns, { people, teams, defaultTeam }) {
  const ready = [], skipped = []
  rows.forEach((cells, i) => {
    const read = name => (cells[columns.indexOf(name)] || '').trim()
    const team = read('Team') ? matches(teams, ['id', 'key', 'name'], read('Team')) : defaultTeam
    const owner = matches(people, ['id', 'email', 'name'], read('Owner'))
    const date = read('Due date')
    const priority = normalize(read('Priority')) || 'none'
    const item = {
      row: i + 1, title: read('Title'), description: read('Description'),
      team: team?.id, assignee: owner?.id ?? null, dueDate: date || null,
      priority: priority === 'no priority' ? 'none' : priority,
    }
    let error = ''
    if (!item.title) error = 'Missing title'
    else if (!team) error = 'Unknown team'
    else if (date && !validDate(date)) error = 'Use YYYY-MM-DD for the due date'
    else if (!['none', 'urgent', 'high', 'medium', 'low'].includes(item.priority)) error = 'Unknown priority'
    else if (columns.includes('Owner') && !owner) error = read('Owner') ? 'Unknown owner' : 'Missing owner'
    if (error) skipped.push({ ...item, error })
    else ready.push(item)
  })
  return { ready, skipped }
}

export const needsOwner = row => row.error === 'Missing owner' || row.error === 'Unknown owner'

export function importedIssues(state, rows, creator) {
  const next = issueIdSource(state)
  return rows.map(({ team, title, description, priority, assignee, dueDate }) => ({
    id: next(team), team, title, description, creator, assignee, priority, ...dueFields(dueDate),
    project: null, status: 'backlog', subscribed: true, labels: [], parent: null, importedPrivate: true,
  }))
}
