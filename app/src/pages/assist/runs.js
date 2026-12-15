import { getState, update, uid } from '../../lib/store.js'
import { findRelated } from './match.js'

export const unreadCount = inbox => inbox.filter(n => !n.read && !n.archived && !n.snoozed).length
export function updateInbox(fn) {
  update(s => { const inbox = fn(s.inbox); return { inbox, inboxUnread: unreadCount(inbox) } })
}

export const clock = () => new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

const sentence = s => { const t = s.trim().replace(/\s+/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1).replace(/[.!?]+$/, '') }

function plan(state, prompt, sources) {
  const { issues, docs } = findRelated(state, prompt, sources)
  const issue = issues[0] || null
  const doc = docs.find(d => sources.includes(d.id)) || (issue && state.documents.find(d => issue.links?.includes(d.title))) || docs[0] || null
  const p = prompt.toLowerCase()
  const noun = /summar/.test(p) ? 'a summary' : /update/.test(p) ? 'an update' : 'a draft'
  const audience = issue && (issue.labels?.includes('email') || issue.labels?.includes('audience')) || /email|send|customer|audience/.test(p)
  const steps = [
    {
      title: doc ? 'Read the ' + doc.title.replace(/^Q\d\s+/, '').toLowerCase() : 'Read your linked items',
      detail: doc ? [doc.revision ? 'Revision ' + doc.revision : 'Latest version', '1 page'].join(', ') : 'Only the issues and files you link',
    },
    audience
      ? { title: 'Checked the audience', detail: '260 contacts, 12 unsubscribed' }
      : { title: 'Checked the details', detail: 'Owners, dates and status' },
    { title: 'Preparing ' + noun, detail: doc ? 'Working from the approved brief' : 'Working from your sources' },
    { title: 'Review the draft', detail: issue?.reviewers?.length ? 'Lan checks the list. Only you can send.' : 'You check it. Only you can send.' },
  ]
  return { issue, doc, noun, steps }
}

export function newRun({ prompt, kind = 'action', team, project, sources = [], issue = null, title, model }) {
  const state = getState()
  const text = prompt.trim()
  const id = uid('run')
  let run
  if (kind === 'chat') {
    run = { id, kind, title: title || sentence(text).slice(0, 60), prompt: text, issue, model, team: team || 'mkt', project: project || null, status: 'ready', startedAt: clock(), messages: [], sources }
  } else {
    const { issue, doc, noun, steps } = plan(state, text, sources)
    run = {
      id, kind, title: issue ? issue.title : sentence(text).slice(0, 60), prompt: text, issue: issue?.id || null, doc: doc?.id || null, noun,
      team: team || issue?.team || state.teams[0]?.id || 'mkt', project: project || issue?.project || null,
      status: 'running', startedAt: clock(), started: Date.now(),
      steps: steps.map((s, i) => ({ ...s, state: i === 0 ? 'active' : 'todo' })), notes: [], sources,
    }
  }
  run.sessionOnly = true
  update(s => ({ runs: [run, ...s.runs] }))
  if (kind !== 'chat') schedule(id)
  return id
}

export const patchRun = (id, changes) => update(s => ({ runs: s.runs.map(r => r.id === id ? { ...r, ...(typeof changes === 'function' ? changes(r) : changes) } : r) }))

const timers = new Map()
const STEP_MS = [1500, 1500, 2600]

function schedule(id, from = 0) {
  clearTimeout(timers.get(id))
  const tick = i => {
    const t = setTimeout(() => {
      const run = getState().runs.find(r => r.id === id)
      if (!run || run.status !== 'running') return
      if (i < 2) {
        patchRun(id, r => ({ steps: r.steps.map((s, n) => n === i ? { ...s, state: 'done' } : n === i + 1 ? { ...s, state: 'active' } : s) }))
        tick(i + 1)
      } else finish(id)
    }, STEP_MS[i])
    timers.set(id, t)
  }
  tick(from)
}

function finish(id) {
  patchRun(id, r => ({
    status: 'ready', finishedAt: clock(), finished: Date.now(),
    steps: r.steps.map((s, n) => n < 3 ? { ...s, state: 'done' } : { ...s, title: 'Ready for review', state: 'done' }),
  }))
  const run = getState().runs.find(r => r.id === id)
  const issue = getState().issues.find(i => i.id === run.issue)
  if (issue) {
    updateInbox(list => [{
      id: uid('n'), issue: issue.id, who: 'legan', kind: 'agent', line: `Legan prepared ${run.noun} for you`, time: clock().replace(/\s?[AP]M/, ''), read: false, archived: false, snoozed: null,
      body: {
        time: clock(), text: `I finished ${run.noun} for ${issue.title}. Please review it before anything is sent.`,
        card: { icon: 'draftDoc', title: issue.drafts?.[0]?.name || issue.title, meta: [issue.drafts?.[0] ? 'Revision ' + issue.drafts[0].revision : 'New', 'Ready for your review'], to: reviewLink(issue) },
        actions: [issue.drafts?.length ? 'review' : null, 'issue'].filter(Boolean), reply: 'Reply to Legan…',
      },
    }, ...list])
  }
}

export function stopRun(id) {
  clearTimeout(timers.get(id))
  patchRun(id, r => ({ status: 'stopped', steps: r.steps.map(s => s.state === 'active' ? { ...s, state: 'todo' } : s) }))
}

export function retryRun(id) {
  const run = getState().runs.find(r => r.id === id)
  const first = run.steps.map((s, i) => ({ ...s, title: i === 3 ? 'Review the draft' : s.title, state: i === 0 ? 'active' : 'todo' }))
  patchRun(id, { status: 'running', steps: first, started: Date.now(), startedAt: clock() })
  schedule(id)
}

export function addNote(id, text) {
  patchRun(id, r => ({ notes: [...(r.notes || []), { id: uid('note'), text, time: clock() }] }))
}

export const reviewLink = issue => issue ? (issue.drafts?.length ? '/review/' + issue.id : '/issue/' + issue.id) : '/reviews'
