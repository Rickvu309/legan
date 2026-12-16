// Triage changes on the store: a message arrives, someone accepts or declines an issue.
import { getState, update, patch } from '../../lib/store.js'
import { logAudit } from '../../lib/audit.js'
import { unreadCount } from '../assist/data.js'
import { statusLabel, toast } from '../../design-system'
import { navigate } from '../../lib/router.js'
import { clock, logActivity, me } from '../issue/lib.js'
import { acceptChanges, declineChanges, intake } from './triage.js'

// Adds the message to its channel's log. A request for Triage also adds the issue, its activity and an Inbox notification.
export function receiveMessage(message, { force = false } = {}) {
  const s = getState()
  const r = intake(s, message, { time: clock(), force })
  update(st => {
    const listed = st.channelMessages.some(m => m.id === r.message.id)
    const inbox = r.notification ? [r.notification, ...st.inbox] : st.inbox
    return {
      channelMessages: listed ? st.channelMessages.map(m => m.id === r.message.id ? r.message : m) : [r.message, ...st.channelMessages],
      channels: { ...st.channels, [message.channel]: { ...st.channels[message.channel], lastMessageAt: message.receivedAt } },
      ...(r.issue && {
        issues: [r.issue, ...st.issues],
        activity: { ...st.activity, [r.issue.id]: [r.activity] },
        inbox, inboxUnread: unreadCount(inbox),
      }),
    }
  })
  return r
}

const issueOf = id => getState().issues.find(i => i.id === id)
const teamOf = issue => getState().teams.find(t => t.id === issue.team)

export function acceptIssues(ids) {
  const done = []
  for (const id of ids) {
    const issue = issueOf(id)
    const changes = acceptChanges(issue, teamOf(issue))
    if (!changes) continue
    patch('issues', id, changes)
    logActivity(id, `accepted the issue and moved it to ${statusLabel(changes.status)}`)
    logAudit(me(), 'Accepted from Triage', id)
    done.push(id)
  }
  if (done.length) {
    toast(done.length === 1 ? `${done[0]} accepted` : `${done.length} issues accepted`, done.length === 1 ? { action: 'View', onAction: () => navigate('/issue/' + done[0]) } : undefined)
  }
  return done
}

export function declineIssues(ids, reason = '') {
  const done = []
  for (const id of ids) {
    const changes = declineChanges(issueOf(id), reason)
    if (!changes) continue
    patch('issues', id, changes)
    logActivity(id, changes.declined.reason ? `declined the issue: ${changes.declined.reason}` : 'declined the issue')
    logAudit(me(), 'Declined from Triage', id)
    done.push(id)
  }
  if (done.length) toast(done.length === 1 ? `${done[0]} declined` : `${done.length} issues declined`)
  return done
}
