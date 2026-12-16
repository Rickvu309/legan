import { canAssign, agentIssue, agentDocument } from './access.js'
import { projectsWithProgress } from '../workspace/projectProgress.js'
import { documentRole, documentTeam } from '../workspace/documents/documentState.js'
import { statusLabel } from '../../design-system'
export const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd')
export const tokens = q => norm(q).split(/[^a-z0-9-]+/).filter(Boolean)

const personName = (state, id) => (id === 'legan' ? state.agent.name : state.people.find(p => p.id === id)?.name) || ''
const teamName = (state, id) => state.teams.find(t => t.id === id)?.name || ''

export const TYPES = [
  { id: 'all', label: 'All', noun: 'results' },
  { id: 'issues', label: 'Issues', noun: 'issues' },
  { id: 'projects', label: 'Projects', noun: 'projects' },
  { id: 'initiatives', label: 'Initiatives', noun: 'initiatives' },
  { id: 'documents', label: 'Documents', noun: 'documents' },
  { id: 'reviews', label: 'Reviews', noun: 'reviews' },
]
export const GROUPS = { issues: 'Issues', reviews: 'Reviews', documents: 'Documents', projects: 'Projects', initiatives: 'Initiatives' }

const REVIEW_DONE = ['sent', 'canceled', 'approved', 'discarded']
export const REVIEW_STATE = {
  draft: 'Private draft', waiting: 'Waiting for review', 'audience-approved': 'Ready for your review', recovered: 'Ready for your review',
  ready: 'Ready for review', 'changes-requested': 'Changes requested', changes: 'Changes requested', 'needs-input': 'Needs your input',
  failed: 'Not sent', delivering: 'Checking delivery', partial: 'Partly delivered', sent: 'Sent', approved: 'Approved', canceled: 'Canceled', discarded: 'Discarded',
}

function entries(state) {
  const out = []
  for (const i of state.issues) {
    out.push({
      type: 'issues', id: i.id, to: '/issue/' + i.id, title: i.title, code: i.id, status: i.status, team: i.team, done: i.status === 'done' || i.status === 'canceled',
      hay: [i.id, i.title, i.description, teamName(state, i.team)],
      meta: [teamName(state, i.team), personName(state, i.assignee), i.due ? 'Due ' + i.due : ''],
    })
  }
  // Reviews come from the review records, so every draft, request and sent email is findable.
  const as = state.session.me
  for (const r of state.reviews || []) {
    if (r.creator !== as && r.owner !== as && !r.reviewers?.some(p => p.person === as && p.requested)) continue
    const issue = state.issues.find(i => i.id === r.issue)
    out.push({
      type: 'reviews', id: r.id, to: '/review/' + r.id, title: r.name ?? r.title, team: issue?.team, done: REVIEW_DONE.includes(r.status),
      hay: [r.id, r.name, r.title, r.email?.subject, r.doc?.name, issue?.title],
      meta: ['Revision ' + (r.kind === 'doc' ? r.doc.rev : r.rev), REVIEW_STATE[r.status] || statusLabel(issue?.status || 'todo')],
    })
  }
  for (const d of state.documents) {
    if (!documentRole(d, state.session.me)) continue
    const team = documentTeam(d, state.projects)
    out.push({
      type: 'documents', id: d.id, to: '/document/' + d.id, title: d.title, team,
      hay: [d.title, teamName(state, team), state.projects.find(p => p.id === d.project)?.name],
      meta: [teamName(state, team), d.revision ? 'Revision ' + d.revision : '', d.updated ? 'Updated ' + d.updated : ''],
    })
  }
  for (const p of state.projects) {
    out.push({
      type: 'projects', id: p.id, to: '/project/' + p.id, title: p.name, team: p.team,
      hay: [p.name, p.summary, teamName(state, p.team)],
      meta: [teamName(state, p.team), p.lead ? 'Lead ' + personName(state, p.lead) : '', p.target ? 'Target ' + p.target : ''],
    })
  }
  for (const n of state.initiatives) {
    out.push({
      type: 'initiatives', id: n.id, to: '/initiative/' + n.id, title: n.name,
      hay: [n.name, personName(state, n.owner)],
      meta: [n.health, n.owner ? 'Owner ' + personName(state, n.owner) : '', n.target ? 'Target ' + n.target : ''],
    })
  }
  return out
}

// Every record search can reach under the current tab and filters, before anything is typed.
export function searchable(state, { type = 'all', team = 'all', done = true } = {}) {
  return entries(state)
    .filter(e => (type === 'all' || e.type === type) && (team === 'all' || e.team === team) && (done || !e.done))
    .map(e => ({ ...e, meta: e.meta.filter(Boolean) }))
}

// Live search across the store. Every word must appear; title hits rank first.
export function searchAll(state, q, { type = 'all', team = 'all', done = true } = {}) {
  const toks = tokens(q)
  if (!toks.length) return []
  const hits = []
  for (const e of entries(state)) {
    if (type !== 'all' && e.type !== type) continue
    if (team !== 'all' && e.team !== team) continue
    if (!done && e.done) continue
    const hay = norm(e.hay.filter(Boolean).join(' '))
    if (!toks.every(t => hay.includes(t))) continue
    const title = norm(e.title + ' ' + (e.code || ''))
    const score = toks.reduce((s, t) => s + (title.includes(t) ? 3 : 1), 0)
    hits.push({ ...e, meta: e.meta.filter(Boolean), score })
  }
  return hits.sort((a, b) => b.score - a.score)
}

export function group(hits) {
  return Object.keys(GROUPS).map(type => ({ type, label: GROUPS[type], items: hits.filter(h => h.type === type) })).filter(g => g.items.length)
}

export function highlightParts(text, q) {
  const toks = tokens(q).filter(t => t.length > 0)
  if (!toks.length) return [{ t: text }]
  const re = new RegExp('(' + toks.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'ig')
  return String(text).split(re).map((t, i) => ({ t, hit: i % 2 === 1 })).filter(x => x.t !== '')
}

/* ---------- Grounded answers for the agent ---------- */

const STOP = new Set('the a an and or of to in on for with about my me i is are was be what whats which who when where how why do does did can could would should please tell show list give find us our it this that these those any all from at by as there their have has had will just now'.split(' '))
const content = q => tokens(q).filter(t => !STOP.has(t) && t.length > 1)

const cite = (kind, id, label, to) => ({ kind, id, label, to })
const issueCite = i => cite('issue', i.id, i.id, '/issue/' + i.id)
const projectCite = p => cite('project', p.id, p.name, '/project/' + p.id)
const docCite = d => cite('doc', d.id, d.title, '/document/' + d.id)

function scored(list, toks, fields) {
  return list.map(x => {
    const hay = norm(fields(x).filter(Boolean).join(' '))
    const s = toks.reduce((n, t) => n + (hay.includes(t) ? 1 : 0), 0)
    return { x, s }
  }).filter(r => r.s > 0).sort((a, b) => b.s - a.s)
}

// Search can list a private import for its owner. Agent answers and runs cannot read it.
function agentContext(state) {
  const issues = state.issues.filter(i => agentIssue(state, i))
  const documents = state.documents.filter(d => agentDocument(state, d))
  const projects = state.projects.filter(p => canAssign(state, p.team))
  return { ...state, issues, documents, projects: projectsWithProgress(projects, issues) }
}

export function findRelated(state, prompt, sources = []) {
  return related(agentContext(state), prompt, sources)
}

function related(state, prompt, sources) {
  const toks = content(prompt)
  const ids = (String(prompt).match(/\b[a-z0-9]{2,5}-\d+\b/gi) || []).map(s => s.toUpperCase())
  let issues = scored(state.issues, toks, i => [i.id, i.title, i.description, ...(i.labels || [])])
  const exact = [...new Set([...ids, ...sources])].map(id => state.issues.find(i => i.id === id)).filter(Boolean)
  const need = Math.max(1, Math.ceil(toks.length / 2))
  issues = [...exact, ...issues.filter(r => r.s >= need && !exact.includes(r.x)).map(r => r.x)]
  const projects = scored(state.projects, toks, p => [p.name, p.summary]).filter(r => r.s >= Math.min(need, 1)).map(r => r.x)
  const available = state.documents
  const linked = available.filter(d => sources.includes(d.id))
  const suggested = available.filter(d => !linked.includes(d) && (state.settings.agent.sources !== 'Linked only'
    || norm(prompt).includes(norm(d.title)) || issues.some(i => i.links?.includes(d.title))))
  const docs = [...linked, ...scored(suggested, toks, d => [d.title]).map(r => r.x)]
  return { toks, issues, projects, docs }
}

const who = (state, id) => state.people.find(p => p.id === id)?.name || 'Nobody'
const dueLine = i => (i.due ? `due ${i.due}` : 'no due date')

export function answer(workspace, prompt, { sources = [], issue, project } = {}) {
  const state = agentContext(workspace)
  const p = norm(prompt)
  const { toks, issues, projects, docs } = related(state, prompt, sources)
  const selected = project && state.projects.find(p => p.id === project)
  if (selected && !projects.includes(selected)) projects.unshift(selected)
  const current = issue && state.issues.find(i => i.id === issue)
  if (current && !issues.length && !projects.length && !docs.length) issues.push(current)
  const empty = !state.issues.length && !state.projects.length && !state.documents.length
  if (empty) return { text: 'Your workspace is empty, so there is nothing to read yet. Create an issue or a document and I can answer from it.', cites: [] }
  if (/^(hi|hello|hey|help)\b/.test(p) || !toks.length && !issues.length && !docs.length && !projects.length) {
    return { text: 'I answer from your issues, projects and documents. Ask about a due date, an owner, a status, or a summary. I only draft; you approve every send.', cites: [] }
  }

  if (p.startsWith('plan the steps for ') && issues.length) {
    const parent = issues[0]
    const children = state.issues.filter(i => i.parent === parent.id)
    const open = children.filter(i => !['done', 'canceled'].includes(i.status))
    if (open.length) {
      const text = open.map((row, index) => `${index + 1}. ${row.title}${row.due ? ' by ' + row.due : ''}.`).join('\n')
      return { text, cites: open.map(issueCite) }
    }
    if (children.length) return { text: 'All sub-issues are closed.', cites: [issueCite(parent)] }
    return { text: [parent.title, parent.description, parent.due && 'Due ' + parent.due].filter(Boolean).join('\n'), cites: [issueCite(parent)] }
  }
  const wantsDraft = /\b(draft|write|prepare|compose)\b/.test(p)
  if (wantsDraft && issues[0]) {
    const i = issues[0]
    return {
      text: `I can prepare that from ${i.id}, ${i.title}. I will read the linked sources, check the details and leave a draft for review. Nothing is sent without your approval.`,
      cites: [issueCite(i)], task: prompt,
    }
  }
  const wantsDue = /\b(due|deadline|overdue|soon|when)\b/.test(p)
  const wantsWho = /\b(who|assigned|owner|owns|lead|leads)\b/.test(p)
  if ((wantsDue || wantsWho) && issues.length) {
    const list = issues.slice(0, 3)
    const text = list.map(i => {
      const bits = []
      if (wantsDue) bits.push(`${i.id} is ${dueLine(i)}`)
      if (wantsWho) bits.push(`${wantsDue ? 'owned' : i.id + ' is owned'} by ${who(state, i.assignee)}`)
      return bits.join(', ') + `, ${statusLabel(i.status).toLowerCase()}.`
    }).join(' ')
    return { text, cites: list.map(issueCite) }
  }
  if (wantsDue) {
    const open = state.issues.filter(i => i.status !== 'done' && i.status !== 'canceled').sort((a, b) => (a.dueSort ?? 99) - (b.dueSort ?? 99)).slice(0, 4)
    return { text: 'These are due next: ' + open.map(i => `${i.id} (${i.due || 'no date'})`).join(', ') + '.', cites: open.map(issueCite) }
  }
  if (wantsWho && projects.length) {
    const list = projects.slice(0, 2)
    return { text: list.map(pr => `${who(state, pr.lead)} leads ${pr.name}.`).join(' '), cites: list.map(projectCite) }
  }
  if (/\b(status|progress|health|how is|going)\b/.test(p) && (projects.length || issues.length)) {
    const parts = [], cites = []
    for (const pr of projects.slice(0, 2)) { parts.push(`${pr.name} is ${String(pr.health).toLowerCase()}, ${pr.progress}% done, target ${pr.target}.`); cites.push(projectCite(pr)) }
    if (!projects.length) for (const i of issues.slice(0, 3)) { parts.push(`${i.id} is ${statusLabel(i.status).toLowerCase()}.`); cites.push(issueCite(i)) }
    return { text: parts.join(' '), cites }
  }
  if (/\b(summar|overview|recap)/.test(p) && (projects.length || docs.length || issues.length)) {
    const cites = []
    let text = ''
    if (projects[0] && !sources.includes(docs[0]?.id) && !sources.includes(issues[0]?.id)) {
      const pr = projects[0]; cites.push(projectCite(pr))
      const its = state.issues.filter(i => i.project === pr.id)
      text = `${pr.summary || pr.name} ${its.length} issues, ${its.filter(i => i.status === 'done').length} done. Target ${pr.target}.`
    } else if (issues[0]) {
      const i = issues[0]; cites.push(issueCite(i))
      text = `${i.id}: ${i.title}. ${i.description || ''} It is ${statusLabel(i.status).toLowerCase()}, ${dueLine(i)}, owned by ${who(state, i.assignee)}.`.replace(/\s+/g, ' ')
    } else {
      const d = docs[0]; cites.push(docCite(d))
      text = `${d.title} was updated ${d.updated}${d.revision ? ', revision ' + d.revision : ''}.`
    }
    return { text, cites }
  }

  if (issues.length || projects.length || docs.length) {
    const cites = [...issues.slice(0, 3).map(issueCite), ...projects.slice(0, 1).map(projectCite), ...docs.slice(0, 2).map(docCite)]
    const lines = []
    for (const i of issues.slice(0, 3)) lines.push(`${i.id}, ${i.title}, is ${statusLabel(i.status).toLowerCase()} and ${dueLine(i)}.`)
    if (projects[0]) lines.push(`The project is ${projects[0].name}, ${projects[0].progress}% done.`)
    if (docs[0]) lines.push(`Related: ${docs.slice(0, 2).map(d => d.title).join(' and ')}.`)
    return { text: 'Here is what I found. ' + lines.join(' '), cites }
  }
  return { text: 'I could not find anything about that in your issues, projects or documents. Try an issue ID such as MKT-1, or a project name.', cites: [] }
}
