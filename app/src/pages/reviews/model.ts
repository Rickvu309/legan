import type { ActivityItem, Issue, NewInboxItem, Review, ReviewGroupTarget, ReviewLogEntry, ReviewRecipient, ReviewRevision, ReviewStatus } from '../../../../shared/index.ts'
import { nowIso } from '../../lib/feed.ts'
import type { AppState } from '../../lib/store.ts'
import { canAssign } from '../assist/access.ts'
import { sentences } from './revisions.ts'
export { diffBodies } from './revisions.ts'
import { useStore, update, getState, patch, uid } from '../../lib/store.ts'
import { logAudit } from '../../lib/audit.ts'
import { toast } from '../../design-system/index.ts'
import { CONTACTS, FAILED_AT, recipientStats } from './contacts.ts'
import { pendingCount } from './data.ts'
import { updateInbox } from '../assist/runs.ts'

type ReviewGroup = 'ready' | 'changes' | 'open' | 'draft' | 'done'

type QueueUi = Partial<Pick<AppState['reviewsUi'], 'kind' | 'order' | 'showDone'>>

const LIVE_GROUPS: readonly (ReviewGroup | null)[] = ['ready', 'changes', 'open', 'draft']

const groupTarget = (r: Review): ReviewGroupTarget => r.email!.to as ReviewGroupTarget

let minutes = 8 * 60 + 54
export function stamp() {
  minutes += 1
  const h = Math.floor(minutes / 60), m = minutes % 60
  return `${h > 12 ? h - 12 : h}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}
const withDate = (t: string, day = 'Jan 15') => `${day}, ${t} ICT`

export function ageLabel(min: number) {
  if (min <= 0) return 'now'
  if (min < 60) return `${min}m`
  if (min < 1440) return `${Math.floor(min / 60)}h`
  return `${Math.floor(min / 1440)}d`
}

export const useReviews = () => useStore(s => s.reviews)
export const useAs = () => useStore(s => s.reviewsAs)
export const useUi = () => useStore(s => s.reviewsUi)
export const useReview = (id: string) => useStore(s => s.reviews.find(r => r.id === id))
export const body = (r: Review) => r.revisions!.find(v => v.n === r.rev)?.body ?? ''
export const personName = (id: string) => id === 'legan' ? 'Legan' : (getState().people.find(p => p.id === id)?.name ?? id)
export const firstName = (id: string) => id === 'legan' ? 'Legan' : (getState().people.find(p => p.id === id)?.first ?? id)

export function counts(r: Review) {
  const s = recipientStats(r)
  return s
}

export function groupOf(r: Review, as: string): ReviewGroup | null {
  if (r.status === 'discarded') return null
  const mine = r.reviewers?.find(p => p.person === as)
  if (r.creator === as) {
    if (['audience-approved', 'recovered'].includes(r.status)) return 'ready'
    if (['waiting', 'changes-requested', 'needs-input', 'failed', 'delivering', 'partial'].includes(r.status)) return 'open'
    if (r.status === 'draft') return 'draft'
    return 'done'
  }
  if (mine && mine.requested) {
    if (r.status === 'draft') return null
    if (['sent', 'approved', 'canceled'].includes(r.status)) return 'done'
    if (mine.decision === 'changes' || r.status === 'changes') return 'changes'
    if (mine.decision === 'approved') return 'done'
    return 'ready'
  }
  return null
}

export function tabOf(r: Review, as: string) {
  if (r.creator === as) return 'created'
  if (r.reviewers?.some(p => p.person === as && p.requested)) return 'review'
  return null
}

export function iconOf(r: Review, group: ReviewGroup | null, as: string) {
  if (group === 'done') return 'rvDone'
  if (group === 'changes') return 'rvReply'
  if (group === 'draft') return 'rvPencil'
  if (r.kind === 'doc' || (r.kind === 'digest' && r.owner !== as)) return 'rvDocRow'
  return 'rvMail'
}

export function trailOf(r: Review, group: ReviewGroup | null) {
  if (group === 'open' || group === 'ready') {
    if (r.status === 'needs-input') return 'rvChat'
    if (['failed', 'changes-requested', 'partial'].includes(r.status)) return 'rvAlert'
  }
  return null
}

export function buildQueue(reviews: Review[], as: string, tab: string, ui: QueueUi = {}) {
  const order: ReviewGroup[] = tab === 'review' ? ['ready', 'changes', 'open', 'done'] : ['ready', 'open', 'draft', 'done']
  const names: Record<ReviewGroup, string> = { ready: 'Ready for review', changes: 'Changes requested', open: 'Open', draft: 'Draft', done: 'Done' }
  const buckets: Partial<Record<ReviewGroup, Review[]>> = Object.fromEntries(order.map(k => [k, []]))
  for (const r of reviews) {
    if (tabOf(r, as) !== tab) continue
    if (ui.kind && ui.kind !== 'all' && (r.kind === 'digest' ? 'email' : r.kind) !== ui.kind) continue
    const g = groupOf(r, as)
    if (g) buckets[g]?.push(r)
  }
  const dir = ui.order === 'oldest' ? -1 : 1
  return order.map(k => ({ key: k, label: names[k], items: buckets[k]!.sort((a, b) => (a.age - b.age) * dir) }))
    .filter(g => g.items.length && !(g.key === 'done' && ui.showDone === false))
}

export function tabCount(reviews: Review[], as: string, tab: string) {
  return reviews.filter(r => tabOf(r, as) === tab && LIVE_GROUPS.includes(groupOf(r, as))).length
}

function commit(id: string, fn: (r: Review) => Review) {
  update(s => ({
    reviews: s.reviews.map(r => r.id === id ? { ...fn(r), age: 0 } : { ...r, age: r.age + (r.age < 1440 ? 1 : 0) }),
  }))
  update(s => ({ reviewsPending: pendingCount(s.reviews) }))
}

export function log(id: string, entry: Omit<ReviewLogEntry, 'id'>) {
  commit(id, r => ({ ...r, log: [...(r.log || []), { id: uid('l'), ...entry }] }))
}

function activity(issue: string | null, who: string, text: string, kind: ActivityItem['kind'] = 'event', time = stamp()): string | undefined {
  if (!issue || !getState().issues.some(i => i.id === issue)) return
  const id = uid('a')
  update(s => ({ activity: { ...s.activity, [issue]: [...(s.activity[issue] || []), { id, issue, kind, who, text, time }] } }))
  return id
}
function notify(r: Review, who: string, line: string, text: string, state: string, comment?: string) {
  if (!r.issue || !getState().issues.some(i => i.id === r.issue)) return
  const prefs = getState().settings.notifications
  if (state === 'Sent' ? !prefs.emailSent : !prefs.agentInput) return
  const time = stamp()
  updateInbox((list: AppState['inbox']) => [{
    id: uid('n'), issue: r.issue, who, kind: who === 'legan' ? 'agent' : 'mention', line, at: nowIso(), time: time.replace(/\s?[AP]M/, ''), read: false, archived: false, snoozed: null, ...(comment && { comment }),
    body: { time, text, card: { icon: 'draftDoc', title: r.name ?? r.title, meta: ['Revision ' + r.rev, state], to: '/review/' + r.id }, actions: ['issue'], reply: `Reply to ${personName(who)}…` },
  } satisfies NewInboxItem, ...list])
}
const setIssue = (issue: string | null, changes: Partial<Issue>) => { if (issue && getState().issues.some(i => i.id === issue)) patch('issues', issue, changes) }

export const setAs = (person: string) => update(s => ({ reviewsAs: person, reviewsUi: { ...s.reviewsUi, tab: null } }))
export const setUi = (changes: Partial<AppState['reviewsUi']>) => update(s => ({ reviewsUi: { ...s.reviewsUi, ...changes } }))
export const setOffline = (on: boolean) => update({ reviewsOffline: on })

export function reviseBody(text: string, prompt: string) {
  const paras = text.split('\n\n')
  const framed = paras.length >= 3
  const mid = framed ? paras.slice(1, -1) : paras
  const q = prompt.toLowerCase()
  const build = (fn: (m: string, i: number) => string) => (framed ? [paras[0], ...mid.map(fn), paras.at(-1)] : mid.map(fn)).join('\n\n')
  let next
  if (/short|one sentence|concise|trim|brief/.test(q)) {
    next = build(m => {
      const s = sentences(m)
      const trimmed = m.replace(', make edits or ask for a change', ' or ask for a change')
      if (trimmed !== m) return trimmed
      return s.length > 1 ? s.slice(0, s.length - 1).join(' ') : m
    })
  } else if (/warm|friend|kind|thank/.test(q)) {
    next = build((m, i) => i === 0 && !m.includes('Thank you') ? m + ' Thank you for being with us from the start.' : m)
  } else if (/voice|style|tone/.test(q)) {
    next = build(m => m.replace('you can review', 'you’ll be able to review').replace('Open Reviews to check', 'Open Reviews and check').replace('ask for a change', 'ask me for a change'))
  } else {
    next = build(m => m.replace(/^Starting Jan 15,/, 'From Jan 15,'))
  }
  if (next === text) next = build(m => m.startsWith('From Jan 15,') ? m.replace('From Jan 15,', 'Starting Jan 15,') : m.replace(/^Starting Jan 15,/, 'From Jan 15,'))
  if (next === text) next = build((m, i) => i === 0 ? m + ' We’re glad you’re here.' : m)
  return next
}

function expire(r: Review): Review {
  const reviewers = (r.reviewers || []).map(p => p.decision ? { ...p, decision: null } : p)
  if (['audience-approved', 'waiting', 'changes-requested'].includes(r.status)) return { ...r, reviewers: reviewers.map(p => ({ ...p, requested: false })), status: 'draft' }
  return r
}

function pushRevision(id: string, text: string, by: string, extra: Partial<Pick<ReviewRevision, 'prompt' | 'promptBy' | 'promptAt'>> = {}) {
  commit(id, r => {
    const n = r.rev! + 1
    const next = { ...r, rev: n, revisions: [...r.revisions!, { n, by, at: stamp(), body: text, ...extra }] }
    return expire(next)
  })
  const r = getState().reviews.find(x => x.id === id)
  const issue = r && getState().issues.find(i => i.id === r.issue)
  if (r && issue?.drafts?.length) setIssue(issue.id, { drafts: issue.drafts.map(d => d.name === (r.name ?? r.title) ? { ...d, revision: r.rev! } : d) })
}

export function saveEdit(id: string, text: string) {
  const r = getState().reviews.find(x => x.id === id)!
  if (text.trim() === body(r).trim()) { toast('No changes to save'); return false }
  if (getState().reviewsOffline || navigator.onLine === false) {
    commit(id, x => ({ ...x, local: { body: text, at: stamp() } }))
    return 'offline'
  }
  const wasOpen = r.status !== 'draft'
  pushRevision(id, text, r.creator === 'legan' ? r.owner : 'mv')
  toast(wasOpen && r.reviewers?.length ? `Saved revision ${r.rev! + 1}. Earlier approvals expired` : `Saved revision ${r.rev! + 1}`)
  activity(r.issue, 'mv', `edited the draft (revision ${r.rev! + 1})`)
  return true
}

export function askLegan(id: string, prompt: string) {
  const r = getState().reviews.find(x => x.id === id)
  if (!r || !canAssign(getState(), getState().issues.find(i => i.id === r.issue)?.team)) return
  const text = reviseBody(body(r), prompt)
  commit(id, x => ({ ...x, proposal: { n: x.rev! + 1, body: text, prompt, at: stamp(), by: 'mv' } }))
}

export function acceptProposal(id: string) {
  const r = getState().reviews.find(x => x.id === id)!
  const p = r.proposal!
  commit(id, x => ({ ...x, proposal: null }))
  pushRevision(id, p.body, 'legan', { prompt: p.prompt, promptBy: p.by, promptAt: p.at })
  activity(r.issue, 'legan', `prepared revision ${p.n} for review`)
  toast(`Revision ${p.n} is now the draft`)
}

export function rejectProposal(id: string) {
  const r = getState().reviews.find(x => x.id === id)!
  commit(id, x => ({ ...x, proposal: null }))
  toast(`Revision ${r.rev} retained`)
}

export function requestReview(id: string) {
  const r = getState().reviews.find(x => x.id === id)!
  commit(id, x => ({ ...x, status: 'waiting', feedback: null, reviewers: x.reviewers.map(p => ({ ...p, requested: true, decision: null, note: null })) }))
  activity(r.issue, 'mv', `requested Lan’s review of revision ${r.rev}`)
}

export function rerequestReview(id: string) {
  const r = getState().reviews.find(x => x.id === id)!
  const n = recipientStats(r).included
  commit(id, x => ({ ...x, status: 'waiting', feedback: null, reviewers: x.reviewers.map(p => ({ ...p, requested: true, decision: null })) }))
  activity(r.issue, 'mv', `requested a new audience check of ${n} recipients`)
  toast(`Lan will review the updated list of ${n} recipients`)
}

export function withdraw(id: string) {
  commit(id, x => ({ ...x, status: 'draft', reviewers: x.reviewers.map(p => ({ ...p, requested: false, decision: null })) }))
  toast('Request withdrawn')
}

export function approveAudience(id: string) {
  const r = getState().reviews.find(x => x.id === id)!
  const s = recipientStats(r)
  const time = stamp()
  commit(id, x => ({
    ...x, status: 'audience-approved',
    reviewers: x.reviewers.map(p => ({ ...p, decision: 'approved', at: time })),
    log: [...(x.log || []), { id: uid('l'), state: 'ok', title: 'Lan Nguyễn approved the audience', sub: `Revision ${x.rev}, ${s.included} included, ${s.unsub} excluded`, time, who: 'ln' }],
  }))
  setIssue('ADV-92', { status: 'done' })
  activity(r.issue, 'ln', `approved the audience for revision ${r.rev}`, 'event', time)
  setAs('mv')
  toast('Audience approved')
}

export function returnToOwner(id: string, note: string) {
  const r = getState().reviews.find(x => x.id === id)!
  const time = stamp()
  commit(id, x => {
    const audience = x.audience!
    const first = !(audience.extraUnsub || []).length
    const aud = first
      ? { ...audience, extraUnsub: [3, 7], previous: recipientStats(x).included, removed: [{ id: 3, at: '8:58' }, { id: 7, at: '8:58' }] }
      : audience
    return {
      ...x, status: 'changes-requested', audience: aud, feedback: { by: 'ln', text: note, at: time },
      reviewers: x.reviewers.map(p => ({ ...p, decision: 'changes', note, at: time })),
    }
  })
  const comment = activity(r.issue, 'ln', note, 'comment', time)
  notify(r, 'ln', 'Lan requested changes to the audience', note, 'Changes requested', comment)
  setAs('mv')
  toast('Returned to Tuấn')
}

export function sendBlock(s: AppState, review: Review) {
  if (s.settings.agent.sendThrough === 'Drafts only') return 'Drafts only'
  if (s.reviewsOffline) return 'Offline'
  if (review.owner !== s.session.me) return null
  const gmail = s.connections.find(c => c.id === 'gmail')
  if (gmail?.status !== 'connected') return gmail?.status === 'needs-signin' ? 'Reconnect Gmail' : 'Connect Gmail'
  return null
}

function canSend(review: Review | undefined, ...statuses: ReviewStatus[]): review is Review {
  const s = getState()
  return !!review && review.owner === s.reviewsAs && statuses.includes(review.status) &&
    !review.proposal && !review.local && !review.conflict && !sendBlock(s, review)
}

export function approveAndSend(id: string) {
  const r = getState().reviews.find(x => x.id === id)
  if (!canSend(r, 'audience-approved') || !r.audience || !r.reviewers.some(p => p.decision === 'approved')) return
  const s = recipientStats(r)
  const t1 = stamp()
  const approve: ReviewLogEntry = { id: uid('l'), state: 'ok', title: `Tuấn Đỗ approved revision ${r.rev}`, sub: `${s.included} recipients from tuan@kestrel.example`, time: t1, who: 'mv' }
  if (r.gmail === 'ok') {
    const t2 = stamp()
    commit(id, x => ({
      ...x, status: 'sent', sentAt: withDate(t2), accepted: s.included, failed: [],
      log: [...x.log, approve, { id: uid('l'), state: 'ok', title: `Gmail accepted all ${s.included} messages`, sub: `${r.issue} marked done automatically`, time: t2 }],
    }))
    finishIssue(r, `approved revision ${r.rev} and sent ${s.included} emails`, `Gmail accepted all ${s.included} messages`)
  } else {
    const t2 = stamp()
    commit(id, x => ({
      ...x, status: 'delivering',
      log: [...x.log, approve, { id: uid('l'), state: 'wait', title: 'Awaiting Gmail confirmation', sub: 'Sending is paused to prevent duplicates.', time: t2 }],
    }))
    activity(r.issue, 'mv', `approved revision ${r.rev} for ${s.included} recipients`)
  }
}

function finishIssue(r: Review, text: string, line: string) {
  setIssue(r.issue, { status: 'done' })
  if (r.issue === 'ADV-1') setIssue('ADV-93', { status: 'done' })
  activity(r.issue, 'mv', text)
  notify(r, 'legan', line, `${r.issue} is marked done.`, 'Sent')
}

export function checkAgain(id: string) {
  const r = getState().reviews.find(x => x.id === id)!
  const s = recipientStats(r)
  const extra = r.audience?.extraUnsub || []
  const failed = FAILED_AT.filter(i => !CONTACTS[i]!.unsub && !extra.includes(i)).slice(0, 12)
  const t = stamp()
  commit(id, x => ({
    ...x, status: 'partial', failed, accepted: s.included - failed.length, sentAt: withDate(t),
    log: [...x.log.filter(l => l.state !== 'wait'), { id: uid('l'), state: 'bad', title: `Gmail accepted ${s.included - failed.length} of ${s.included} messages`, sub: `${failed.length} failed. The accepted messages won’t be sent again.`, time: t }],
  }))
  activity(r.issue, 'legan', `Gmail accepted ${s.included - failed.length} of ${s.included} messages. ${failed.length} failed`)
  notify(r, 'legan', `Gmail accepted ${s.included - failed.length} of ${s.included} messages`, `${failed.length} messages failed. Review them before anything is retried.`, 'Partial delivery')
}

export function retryFailed(id: string) {
  const r = getState().reviews.find(x => x.id === id)
  if (!canSend(r, 'partial') || !r.failed?.length) return
  const s = recipientStats(r)
  const n = r.failed.length
  const t = stamp()
  commit(id, x => ({
    ...x, status: 'sent', failed: [], accepted: s.included, sentAt: withDate(t),
    log: [...x.log, { id: uid('l'), state: 'ok', title: `Gmail accepted the remaining ${n} messages`, sub: `Total accepted is now ${s.included}. ${r.issue} marked done automatically`, time: t }],
  }))
  finishIssue(r, `retried ${n} failed messages. All ${s.included} are accepted`, `Gmail accepted the remaining ${n} messages`)
  toast(`All ${n} retries accepted`)
}

export function setGmail(id: string, mode: string) { commit(id, x => ({ ...x, gmail: mode })) }

export function sendSingle(id: string) {
  const r = getState().reviews.find(x => x.id === id)
  if (!canSend(r, 'draft', 'recovered') || r.audience) return
  const to = r.email!.to
  if (!to || !('address' in to) || !to.address) return
  const t = stamp()
  commit(id, x => ({
    ...x, status: 'sent', sentAt: withDate(t, 'Jan 15'),
    log: [...(x.log || []), { id: uid('l'), state: 'ok', title: `Tuấn Đỗ approved revision ${x.rev}`, sub: `1 recipient from tuan@kestrel.example`, time: t }, { id: uid('l'), state: 'ok', title: `Gmail accepted 1 message`, sub: `${r.issue} marked done automatically`, time: stamp() }],
  }))
  finishIssue(r, `approved and sent the message to ${to.name}`, 'Gmail accepted 1 message')
  toast(r.id === 'FIN-32' ? 'Invoice reminder sent' : 'Meeting follow-up sent')
}

export function approveDoc(id: string) {
  const r = getState().reviews.find(x => x.id === id)!
  const at = 'Jan 18, 9:12 AM ICT'
  commit(id, x => ({ ...x, status: 'approved', reviewers: x.reviewers.map(p => ({ ...p, decision: 'approved', at })) }))
  setIssue(r.issue, { status: 'done' })
  activity(r.issue, 'mv', `approved revision ${r.doc!.rev} of the launch FAQ`, 'event', '9:12 AM')
}

export function requestDocChanges(id: string, text: string) {
  const r = getState().reviews.find(x => x.id === id)!
  const at = 'Jan 18, 9:12 AM ICT'
  commit(id, x => ({ ...x, status: 'changes', feedback: { by: 'mv', text, at }, reviewers: x.reviewers.map(p => ({ ...p, decision: 'changes', note: text, at })) }))
  setIssue(r.issue, { status: 'in-progress' })
  activity(r.issue, 'mv', text, 'comment', '9:12 AM')
}

function canResolveDigest(id: string) {
  const { reviews, reviewsAs } = getState()
  return reviews.some(r => r.id === id && r.kind === 'digest' && r.owner === reviewsAs && r.status === 'ready')
}

export function sendDigest(id: string) {
  if (!canResolveDigest(id) || !canSend(getState().reviews.find(r => r.id === id), 'ready')) return
  const t = stamp()
  commit(id, x => ({
    ...x, status: 'sent', sentAt: `${x.digest!.date} at ${t}`,
    log: [
      { id: uid('l'), state: 'ok', title: personName(x.owner) + ' approved the digest', sub: groupTarget(x).label + ', ' + groupTarget(x).count, time: t },
      { id: uid('l'), state: 'ok', title: 'Digest sent to ' + groupTarget(x).label, sub: groupTarget(x).count, time: stamp() },
    ],
  }))
  const review = getState().reviews.find(r => r.id === id)!
  logAudit(review.owner, 'Approved and sent ' + review.title)
  toast('Digest sent')
}
export function discardDigest(id: string) {
  if (!canResolveDigest(id)) return
  commit(id, x => ({ ...x, status: 'discarded' }))
  toast('Digest discarded')
}

export function chooseRecipient(id: string, option: ReviewRecipient, source = 'option') {
  const r = getState().reviews.find(x => x.id === id)!
  const first = option.name.split(' ')[0]!
  const greet = source === 'option' && option.address.startsWith('mai@') ? 'Hi Mai,' : 'Hi there,'
  const note = option.address.startsWith('mai@') ? { title: 'Recipient confirmed', sub: 'Mai confirmed she handles payment.' }
    : source === 'custom' ? { title: 'Recipient entered', sub: 'You typed this address.' } : { title: 'Recipient confirmed', sub: 'You chose the billing contact.' }
  commit(id, x => ({
    ...x, status: 'draft', recipientNote: note,
    email: { ...x.email!, to: { name: option.name, address: option.address } },
    revisions: x.revisions!.map(v => ({ ...v, body: v.body.replace(/^Hi [^,]+,/, greet) })),
  }))
  activity(r.issue, 'mv', `chose ${option.address} for the invoice reminder`)
  return first
}

export function cancelDraft(id: string) {
  commit(id, x => ({ ...x, status: 'canceled' }))
  toast('Draft canceled')
}

export function reconnectGmail() {
  const s = getState()
  const mailbox = s.connections.find(c => c.id === 'gmail')
  if (!mailbox || mailbox.status === 'connected') return
  const paused = mailbox.status === 'needs-signin'
  const drafts = s.reviews.filter(r => r.status === 'failed' && r.failure?.reason === 'Gmail disconnected' && r.owner === s.session.me)
  patch('connections', 'gmail', {
    status: 'connected', reconnectedAt: paused ? 'Jan 15, 2027, 8:56 AM' : null,
    draftRestored: paused && drafts.length > 0,
  })
  for (const draft of drafts) {
    commit(draft.id, r => ({ ...r, status: 'recovered' }))
    activity(draft.issue, 'legan', 'recovered the draft after Gmail reconnected')
  }
  logAudit(paused ? 'gmail' : s.session.me, paused ? 'Reconnected Gmail' : 'Connected Gmail')
}

export function syncLocal(id: string) {
  const r = getState().reviews.find(x => x.id === id)!
  if (navigator.onLine === false) { toast('Still offline'); return 'offline' }
  setOffline(false)
  if (r.local!.body.trim() === body(r).trim()) { commit(id, x => ({ ...x, local: null })); toast('Back online'); return 'synced' }
  commit(id, x => ({ ...x, conflict: { mine: x.local!.body, mineAt: x.local!.at, online: body(x), onlineRev: x.rev! } }))
  return 'conflict'
}

export function resolveConflict(id: string, keep: string) {
  const r = getState().reviews.find(x => x.id === id)!
  const mine = r.conflict!.mine
  commit(id, x => ({ ...x, conflict: null, local: null }))
  if (keep === 'mine') { pushRevision(id, mine, 'mv'); toast(`Your edits are revision ${r.rev! + 1}`) }
  else toast(`Revision ${r.rev} retained`)
}

export function discardLocal(id: string) { commit(id, x => ({ ...x, local: null, conflict: null })) }

export { recipientStats }
