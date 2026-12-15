import { getState, update, uid } from '../../lib/store.js'
import { agentDocument, agentIssue, canAssign } from './access.js'
import { findRelated } from './match.js'
import { askLegan } from '../reviews/model.js'
import { recipientStats } from '../reviews/data.js'
import { unreadCount } from './data.js'

export function updateInbox(fn) {
  update(s => { const inbox = fn(s.inbox); return { inbox, inboxUnread: unreadCount(inbox) } })
}

export const clock = () => new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

const sentence = s => { const t = s.trim().replace(/\s+/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1).replace(/[.!?]+$/, '') }

function plan(state, prompt, sources, given, project) {
  const { issues, docs } = findRelated(state, prompt, sources)
  const issue = given ? state.issues.find(i => i.id === given && agentIssue(state, i))
    : issues.find(i => !project || i.project === project) || null
  const doc = docs.find(d => sources.includes(d.id)) || (issue && state.documents.find(d => agentDocument(state, d) && issue.links?.includes(d.title))) || docs[0] || null
  const p = prompt.toLowerCase()
  const noun = /summar/.test(p) ? 'a summary' : /update/.test(p) ? 'an update' : 'a draft'
  const review = issue && state.reviews.find(r => r.issue === issue.id)
  const audience = review?.audience && recipientStats(review)
  const reviewer = state.people.find(p => p.id === review?.reviewers?.[0]?.person)
  const steps = [
    {
      title: doc ? 'Read the ' + doc.title.replace(/^Q\d\s+/, '').toLowerCase() : 'Read your linked items',
      detail: doc ? [doc.revision ? 'Revision ' + doc.revision : 'Latest version', '1 page'].join(', ') : 'Only the issues and files you link',
    },
    audience
      ? { title: 'Checked the audience', detail: `${audience.total} contacts, ${audience.unsub} unsubscribed` }
      : { title: 'Checked the details', detail: 'Owners, dates and status' },
    { title: 'Preparing ' + noun, detail: doc ? 'Working from the approved brief' : 'Working from your sources' },
    { title: 'Review the draft', detail: reviewer ? `${reviewer.name} reviews the draft.` : 'Check the draft before sharing it.' },
  ]
  return { issue, doc, noun, steps }
}

export function newRun({ prompt, kind = 'action', team, project, sources = [], issue = null, title, model, files = [], connection }) {
  const given = issue
  const state = getState()
  const projectTeam = state.projects.find(p => p.id === project)?.team
  if (project && (!projectTeam || !canAssign(state, projectTeam))) return null
  const item = state.issues.find(i => i.id === given)
  if (given && (!item || !agentIssue(state, item))) return null
  const issueTeam = item?.team
  const target = issueTeam || projectTeam || team
  if (!canAssign(state, target)) return null
  const text = prompt.trim()
  const id = uid('run')
  let run
  if (kind === 'chat') {
    run = { id, kind, title: title || sentence(text).slice(0, 60), prompt: text, issue, model, team: target || null, project: project || null, status: 'ready', startedAt: clock(), messages: [], sources }
  } else {
    // An issue handed over from a chat or the issue page grounds the run even when the prompt does not name it.
    const { issue, doc, noun, steps } = plan(state, text, sources, given, project)
    run = {
      id, kind, title: issue ? issue.title : sentence(text).slice(0, 60), prompt: text, issue: issue?.id || null, doc: doc?.id || null, noun,
      team: issue?.team || target || null, project: project || issue?.project || null,
      status: 'running', startedAt: clock(), started: Date.now(),
      steps: steps.map((s, i) => ({ ...s, state: i === 0 ? 'active' : 'todo' })), notes: [], sources,
    }
  }
  // This preview keeps attachment names in memory. No file contents are uploaded.
  run.files = files
  run.connection = state.connections.find(c => c.id === connection && c.status === 'connected')?.id
  run.model = model || state.agentModel
  run.sessionOnly = true
  update(s => ({ runs: [run, ...s.runs] }))
  return id
}

export const patchRun = (id, changes) => update(s => ({ runs: s.runs.map(r => r.id === id ? { ...r, ...(typeof changes === 'function' ? changes(r) : changes) } : r) }))

const STEP_MS = [1500, 1500, 2600]

// One timer per active step. Leaving a workspace pauses its work. Reopening
// the workspace resumes at the saved step, even after signing in again.
export function scheduleStep(id, step) {
  if (step < 0 || step >= STEP_MS.length) return
  const timer = setTimeout(() => {
    const run = getState().runs.find(r => r.id === id)
    if (run?.status !== 'running' || !canAssign(getState(), run.team) || run.steps[step]?.state !== 'active') return
    if (step === STEP_MS.length - 1) return finish(id)
    patchRun(id, r => ({ steps: r.steps.map((s, n) => n === step ? { ...s, state: 'done' } : n === step + 1 ? { ...s, state: 'active' } : s) }))
  }, STEP_MS[step])
  return () => clearTimeout(timer)
}

function finish(id) {
  const state = getState()
  const task = state.runs.find(r => r.id === id)
  const issue = state.issues.find(i => i.id === task.issue)
  const project = state.projects.find(p => p.id === task.project)
  const doc = state.documents.find(d => d.id === task.doc && agentDocument(state, d))
  const owner = state.people.find(p => p.id === issue?.assignee)
  const summary = [
    issue?.description || issue?.title || project?.summary || task.prompt,
    project?.name, owner?.name, issue?.due && 'Due ' + issue.due, doc?.title,
  ].filter(Boolean).join(', ')
  patchRun(id, r => ({
    status: 'ready', summary, finishedAt: clock(), finished: Date.now(),
    steps: r.steps.map((s, n) => n < 3 ? { ...s, state: 'done' } : { ...s, title: 'Ready for review', state: 'done' }),
  }))
  const run = getState().runs.find(r => r.id === id)
  update(s => ({ settings: { ...s.settings, agent: { ...s.settings.agent, draftsUsed: s.settings.agent.draftsUsed + 1 } } }))
  if (issue) {
    // The prepared draft lands in the issue's review as a proposed revision, so Reviews shows what the run made.
    let review = reviewFor(issue)
    if (review && review.kind === 'email' && review.creator === getState().session.me && EDITABLE.includes(review.status) && !review.proposal && !review.local && !review.conflict) {
      askLegan(review.id, run.prompt)
      review = reviewFor(issue)
    }
    const rev = review ? review.proposal?.n ?? review.rev : issue.drafts?.[0]?.revision
    const link = review ? reviewLink(issue) : '/workbench/' + run.id
    update(s => ({ activity: { ...s.activity, [issue.id]: [...(s.activity[issue.id] || []), {
      id: uid('act'), kind: 'event', who: 'legan', time: clock(), text: 'prepared ' + run.noun,
      link: { to: link, label: review ? 'Review draft' : 'Open in Work' },
    }] } }))
    if (!state.settings.notifications.draftReady) return
    updateInbox(list => [{
      id: uid('n'), issue: issue.id, who: 'legan', kind: 'agent', line: `Legan prepared ${run.noun} for you`, time: clock().replace(/\s?[AP]M/, ''), read: false, archived: false, snoozed: null,
      body: {
        time: clock(), text: `I finished ${run.noun} for ${issue.title}. Please review it before anything is sent.`,
        card: { icon: 'draftDoc', title: review?.name || review?.title || issue.drafts?.[0]?.name || issue.title, meta: [rev ? 'Revision ' + rev : 'New', 'Ready for your review'], to: link },
        actions: [review ? 'review' : null, 'issue'].filter(Boolean), reply: 'Reply to Legan…',
      },
    }, ...list])
  }
}

export function stopRun(id) {
  patchRun(id, r => ({ status: 'stopped', steps: r.steps.map(s => s.state === 'active' ? { ...s, state: 'todo' } : s) }))
}

export function retryRun(id) {
  const run = getState().runs.find(r => r.id === id)
  const first = run.steps.map((s, i) => ({ ...s, title: i === 3 ? 'Review the draft' : s.title, state: i === 0 ? 'active' : 'todo' }))
  patchRun(id, { status: 'running', steps: first, started: Date.now(), startedAt: clock() })
}

export function addNote(id, text) {
  patchRun(id, r => ({ notes: [...(r.notes || []), { id: uid('note'), text, time: clock() }] }))
}

const EDITABLE = ['draft', 'waiting', 'audience-approved', 'changes-requested', 'recovered']
export const reviewFor = issue => (issue && getState().reviews?.find(r => r.issue === issue.id)) || null
export const reviewLink = issue => {
  if (!issue) return '/reviews'
  const review = reviewFor(issue)
  return review ? '/review/' + review.id : '/issue/' + issue.id
}
