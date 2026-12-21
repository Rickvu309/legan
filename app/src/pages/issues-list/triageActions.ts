import type { ChannelMessage, Issue } from '../../../../shared/index.ts'
import { getState, update, patch } from '../../lib/store.ts'
import { logAudit } from '../../lib/audit.ts'
import { unreadCount } from '../assist/data.ts'
import { statusLabel, toast } from '../../design-system/index.ts'
import { navigate } from '../../lib/router.ts'
import { clock, logActivity, me } from '../issue/lib.ts'
import { acceptChanges, declineChanges, intake } from '../../lib/triage.ts'

type IncomingMessage = Omit<ChannelMessage, 'routing' | 'match' | 'issue'>

export function receiveMessage(message: IncomingMessage, { force = false }: { force?: boolean } = {}) {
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
        activity: { ...st.activity, [r.issue.id]: [r.activity!] },
        inbox, inboxUnread: unreadCount(inbox),
      }),
    }
  })
  return r
}

const issueOf = (id: string) => getState().issues.find(i => i.id === id)
const teamOf = (issue: Pick<Issue, 'team'>) => getState().teams.find(t => t.id === issue.team)

export function acceptIssues(ids: readonly string[]): string[] {
  const done: string[] = []
  for (const id of ids) {
    const issue = issueOf(id)
    const changes = acceptChanges(issue, teamOf(issue!))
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

export function declineIssues(ids: readonly string[], reason = ''): string[] {
  const done: string[] = []
  for (const id of ids) {
    const changes = declineChanges(issueOf(id), reason)
    if (!changes) continue
    patch('issues', id, changes)
    logActivity(id, changes.declined!.reason ? `declined the issue: ${changes.declined!.reason}` : 'declined the issue')
    logAudit(me(), 'Declined from Triage', id)
    done.push(id)
  }
  if (done.length) toast(done.length === 1 ? `${done[0]} declined` : `${done.length} issues declined`)
  return done
}
