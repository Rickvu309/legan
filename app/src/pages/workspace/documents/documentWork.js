// New documents from a template, new decks, and handing a document to Legan.
// A templated document keeps its template id and fields; its body starts as the template's outline in editor blocks.
// Asking Legan to work on a document goes through an issue, the way any work does: the document's linked issue,
// or a new one, and an agent session started on it with actions.startWork.
import { toast } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { getState, insert, patch, uid, update } from '../../../lib/store.js'
import { actions } from '../../../shell/actions.js'
import { clock, dueFields, nextIssueId } from '../../issue/lib.js'
import { availableTeam } from '../../org/teamState.js'
import { TODAY_SHORT, longDate, nowTime } from '../common.jsx'
import { createDeck } from './deckModel.js'
import { titleFromPrompt } from './documentBlocks.js'
import { documentScope, documentTeam } from './documentState.js'

const touch = () => ({ updated: TODAY_SHORT, group: 'week', touched: Date.now(), saved: nowTime() })
const fresh = blocks => blocks.map(b => ({ ...b, id: uid('b'), ...(b.rows ? { rows: b.rows.map(r => [...r]) } : {}) }))

export const templateOf = (doc, state = getState()) => doc?.template && !doc.kind ? state.documentTemplates.find(t => t.id === doc.template) : null
export const templateBlocks = tpl => fresh(tpl.blocks || tpl.skeleton?.() || [{ type: 'p', text: '' }])

// Where a new document lands: in a project (and its team), a team, the workspace, or the creator's drafts.
export function placement({ project, team, workspace } = {}) {
  const s = getState()
  if (project) {
    const p = s.projects.find(x => x.id === project)
    return { project, team: p?.team, visibility: s.teams.find(t => t.id === p?.team)?.name || 'Restricted', draft: false }
  }
  return documentScope(team ? { team } : workspace ? { scope: 'workspace' } : {}, s.teams.filter(availableTeam), s.settings.features?.documents?.access)
}

const today = () => {
  const d = new Date()
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
}

function linkToProject(id, project) {
  if (!project) return
  update(s => ({ projects: s.projects.map(p => p.id === project ? { ...p, resources: [...new Set([...(p.resources || []), id])] } : p) }))
}

export function createTemplatedDocument({ template, ...where }) {
  const s = getState()
  const tpl = s.documentTemplates.find(t => t.id === template)
  if (!tpl) return null
  const me = s.session.me
  const id = uid('doc')
  const body = templateBlocks(tpl)
  const fields = Object.fromEntries((tpl.fields || []).map(f => [f.id, f.id === 'date' ? today() : '']))
  insert('documents', {
    id, title: tpl.name, owner: me, pinned: false, revision: 1, template: tpl.id, fields, guidelines: [...(tpl.guidelines || [])],
    ...placement(where), body, revisions: [{ n: 1, who: me, date: longDate(TODAY_SHORT), body: fresh(body) }], ...touch(),
  }, true)
  linkToProject(id, where.project)
  return id
}

export function createBlankDocument(where) {
  const me = getState().session.me
  const id = uid('doc')
  const body = [{ id: uid('b'), type: 'p', text: '' }]
  insert('documents', { id, title: 'Untitled', owner: me, pinned: false, revision: 1, ...placement(where), body, revisions: [{ n: 1, who: me, date: longDate(TODAY_SHORT), body: fresh(body) }], ...touch() }, true)
  linkToProject(id, where.project)
  return id
}

export function createDeckDocument({ template, ...where }) {
  const id = createDeck({ template, place: { ...placement(where), ...touch() } })
  linkToProject(id, where.project)
  return id
}

export const openNew = id => id && navigate('/document/' + id)

// The issue Legan works on for this document: the open linked issue, or a new one in the document's team.
function issueFor(doc, prompt) {
  const s = getState()
  const linked = doc.issue && s.issues.find(i => i.id === doc.issue && !['done', 'canceled'].includes(i.status))
  if (linked) return linked.id
  const team = documentTeam(doc, s.projects) || s.teams.find(t => availableTeam(t) && t.joined)?.id
  if (!team) return null
  const me = s.session.me
  const id = nextIssueId(team)
  const noun = doc.kind === 'deck' ? 'deck' : 'document'
  insert('issues', {
    id, team, title: titleFromPrompt(prompt) || `Work on ${doc.title}`, description: `${prompt}\n\nThe ${noun}: ${doc.title}`,
    status: 'todo', priority: 'none', assignee: me, creator: me, labels: [], project: doc.project ?? null, ...dueFields(null),
    parent: null, subscribed: true, document: doc.id,
  }, true)
  update(st => ({ activity: { ...st.activity, [id]: [{ id: uid('act'), kind: 'event', who: me, text: `created the issue from the ${noun} ${doc.title}`, time: clock() }] } }))
  patch('documents', doc.id, { issue: id })
  return id
}

// Returns { issue, session }. The session id is null when Legan cannot start here; the issue stays linked either way.
export function askLeganOnDocument(docId, prompt) {
  const doc = getState().documents.find(d => d.id === docId)
  const text = prompt.trim()
  if (!doc || !text) return null
  const issue = issueFor(doc, text)
  if (!issue) {
    toast('Join a team before asking Legan')
    return null
  }
  const session = actions.startWork?.({ issue, prompt: text, project: doc.project ?? undefined, document: doc.id }) || null
  toast(session ? `Legan is working on ${issue}` : `Linked ${issue}. Legan can’t start on it here.`,
    { action: 'Open issue', onAction: () => navigate('/issue/' + issue) })
  return { issue, session }
}
