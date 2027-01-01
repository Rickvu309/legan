import type { ChannelMessage, Issue } from '../../../../shared/index.ts'
import { getState, update, patch } from '../../lib/store.ts'
import { logAudit } from '../../lib/audit.ts'
import { unreadCount } from '../assist/data.ts'
import { statusLabel, toast } from '../../design-system/index.ts'
import { navigate } from '../../lib/router.ts'
import { clock, logActivity, me } from '../issue/lib.ts'
import { TRIAGE, acceptChanges, declineChanges, intake } from '../../lib/triage.ts'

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

type Left = { was: Issue; status: string }

function backToTriage(left: readonly Left[]): void {
  for (const { was, status } of left) {
    const now = issueOf(was.id)
    if (now?.status !== status) continue
    const { declined: _, ...rest } = now
    const back: Issue = { ...rest, status: TRIAGE, ...(was.declined && { declined: was.declined }) }
    update(s => ({ issues: s.issues.map(i => i.id === was.id ? back : i) }))
    logActivity(was.id, `changed status to ${statusLabel(TRIAGE)}`)
    logAudit(me(), 'Changed status to ' + statusLabel(TRIAGE), was.id)
  }
}

export function acceptIssues(ids: readonly string[]): string[] {
  const done: string[] = []
  const left: Left[] = []
  for (const id of ids) {
    const was = issueOf(id)
    const changes = was && acceptChanges(was, teamOf(was))
    if (!changes) continue
    left.push({ was, status: changes.status })
    patch('issues', id, changes)
    logActivity(id, `accepted the issue and moved it to ${statusLabel(changes.status)}`)
    logAudit(me(), 'Accepted from Triage', id)
    done.push(id)
  }
  if (done.length) {
    toast(done.length === 1 ? `${done[0]} accepted` : `${done.length} issues accepted`, {
      ...(done.length === 1 && { action: 'View', onAction: () => navigate('/issue/' + done[0]) }), undo: () => backToTriage(left),
    })
  }
  return done
}

export function declineIssues(ids: readonly string[], reason = ''): string[] {
  const done: string[] = []
  const left: Left[] = []
  for (const id of ids) {
    const was = issueOf(id)
    const changes = was && declineChanges(was, reason)
    if (!changes) continue
    left.push({ was, status: changes.status })
    patch('issues', id, changes)
    logActivity(id, changes.declined!.reason ? `declined the issue: ${changes.declined!.reason}` : 'declined the issue')
    logAudit(me(), 'Declined from Triage', id)
    done.push(id)
  }
  if (done.length) toast(done.length === 1 ? `${done[0]} declined` : `${done.length} issues declined`, { undo: () => backToTriage(left) })
  return done
}
