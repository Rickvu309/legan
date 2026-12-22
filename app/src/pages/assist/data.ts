import { AGENTS } from '../../lib/agent/computer.ts'
import type { ActivityAction, AgentSession, SessionActivity, SessionRun } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'

export const MODELS = AGENTS.claude.models.map(m => m.label)

export { unreadCount } from '../../lib/inbox.ts'

type SessionFields = Pick<AgentSession, 'title' | 'createdAt' | 'runs' | 'activities'> & Partial<AgentSession>

function demoSessions(now: number): AgentSession[] {
  const at = (minutesAgo: number): string => new Date(now - minutesAgo * 60000).toISOString()
  const session = (id: string, fields: SessionFields): AgentSession => ({ id, issue: null, document: null, project: null, creator: 'mv', agent: 'claude', sessionId: 'demo-' + id, plan: null, folder: 'work-demo-' + id, ...fields })
  const run = (id: string, startedAt: string, endedAt?: string): SessionRun => ({ id, state: endedAt ? 'done' : 'running', startedAt, ...(endedAt && { endedAt }), agent: 'claude', model: 'sonnet' })
  const prompt = (runId: string, at: string, body: string): SessionActivity => ({ id: runId + '-ask', runId, at, type: 'prompt', body })
  const step = (runId: string, n: number, at: string, label: string, detail: string, state: ActivityAction['state'] = 'done'): SessionActivity => ({ id: `${runId}:s${n}`, runId, at, type: 'action', action: { tool: 'Read', label, detail, state } })
  return [
    session('recipients', {
      title: 'Check the 248 active recipients', project: 'q1-launch', createdAt: at(3),
      runs: [run('run-demo-recipients', at(3))],
      activities: [
        prompt('run-demo-recipients', at(3), 'Check the 248 active recipients against the 12 unsubscribes before the Jan 15 send.'),
        { id: 'run-demo-recipients:t1', runId: 'run-demo-recipients', at: at(2), type: 'thought', body: 'I’ll compare the recipient list with the unsubscribes from the last two sends.' },
        step('run-demo-recipients', 1, at(1), 'Reading recipients.csv', '248 rows', 'active'),
      ],
    }),
    session('brief', {
      title: 'Tighten the tax alert brief', project: 'q1-launch', document: 'q1-brief', createdAt: at(26),
      runs: [run('run-demo-brief', at(26), at(24))],
      activities: [
        prompt('run-demo-brief', at(26), 'Tighten the tax alert brief to one page.'),
        step('run-demo-brief', 1, at(25), 'Read Tax alert brief', 'Revision 3'),
        { id: 'run-demo-brief-end', runId: 'run-demo-brief', at: at(24), type: 'elicitation', body: 'Keep the send on Jan 15, or move it to Jan 19 with the briefing?' },
      ],
    }),
    session('email', {
      title: 'Draft the client tax alert', project: 'q1-launch', createdAt: at(180), seenAt: at(170),
      runs: [run('run-demo-email', at(180), at(170))],
      activities: [
        prompt('run-demo-email', at(180), 'Draft the client tax alert for the 248 active clients.'),
        step('run-demo-email', 1, at(178), 'Read Tax alert brief', 'Revision 3'),
        { id: 'run-demo-email-end', runId: 'run-demo-email', at: at(170), type: 'response', body: 'Revision 2 is ready for Lan’s review.\n\nI shortened the introduction to one sentence and kept the Jan 15 date.' },
      ],
    }),
    session('subjects', {
      title: 'Write three subject lines', project: 'q1-launch', parent: 'email', createdAt: at(160), seenAt: at(150), doneAt: at(140),
      runs: [run('run-demo-subjects', at(160), at(150))],
      activities: [
        prompt('run-demo-subjects', at(160), 'Write three subject lines for the tax alert email.'),
        { id: 'run-demo-subjects-end', runId: 'run-demo-subjects', at: at(150), type: 'response', body: 'Three subject lines are ready.\n\n1. 2026 tax finalisation: what to prepare by Mar 31\n2. Three CIT changes that affect your return\n3. Your 2026 finalisation checklist' },
      ],
    }),
    session('nda', {
      title: 'Compare the two NDA templates', createdAt: at(1500), seenAt: at(1490), doneAt: at(1400),
      runs: [run('run-demo-nda', at(1500), at(1490))],
      activities: [
        prompt('run-demo-nda', at(1500), 'Compare our 2024 and 2025 NDA templates.'),
        { id: 'run-demo-nda-end', runId: 'run-demo-nda', at: at(1490), type: 'response', body: 'The 2025 template adds a three-year term.\n\nEverything else matches, word for word.' },
      ],
    }),
  ]
}

export const data = () => demoData(Date.now())

const demoData = (now: number) => ({
  inbox: [
    {
      id: 'n1', issue: 'ADV-1', who: 'ln', kind: 'mention', line: 'Lan mentioned you', time: '2h', read: true, archived: false, snoozed: null,
      body: {
        time: '8:58 AM', text: '@Tuấn I checked the list. All 12 unsubscribed clients are excluded.',
        card: { icon: 'members', title: 'Active clients', meta: ['248 included', '12 excluded'], to: '/review/ADV-1' },
        actions: ['review', 'issue'], reply: 'Reply to Lan…',
      },
    },
    {
      id: 'n2', issue: 'ADV-1', who: 'legan', kind: 'agent', line: 'Legan prepared revision 2', time: '2h', read: true, archived: false, snoozed: null,
      body: {
        time: '8:54 AM', text: 'I shortened the introduction to one sentence, as Lan asked. Revision 2 is ready for your review.',
        card: { icon: 'draftDoc', title: 'Tax alert email', meta: ['Revision 2', 'Ready for your review'], to: '/review/ADV-1' },
        actions: ['review', 'issue'], reply: 'Reply to Legan…',
      },
    },
    {
      id: 'n3', issue: 'FIN-32', who: 'hp', kind: 'assigned', line: 'Hải assigned this to you', time: '3d', read: false, archived: false, snoozed: null,
      body: {
        time: 'Tue 4:20 PM', text: 'Invoice 1042 is still unpaid. Could you send the reminder before Friday?',
        card: { icon: 'docLink', title: 'Invoice 1042', meta: ['Due Friday', 'Reminder not sent'], to: '/issue/FIN-32' },
        actions: ['issue'], reply: 'Reply to Hải…',
      },
    },
  ],
  inboxUnread: 1,
  inboxView: { unreadOnly: false, filters: [], order: 'new', grouping: 'none', priorityInbox: false, showSnoozed: false, unreadFirst: false },
  runs: [
    {
      id: 'run-q1-check',
      kind: 'chat',
      title: 'Tax alert readiness check',
      prompt: 'What is blocking the client tax alert before Jan 15?',
      issue: null,
      team: 'mkt',
      project: 'q1-launch',
      status: 'ready',
      live: '2 items left before send',
      startedAt: '8:40 AM',
      createdAt: new Date(now - 50 * 60000).toISOString(),
      messages: [
        { id: 'm1', role: 'user', text: 'What is blocking the client tax alert before Jan 15?', time: '8:40 AM' },
        { id: 'm2', role: 'assistant', text: 'Two sub-issues on ADV-1 remain open: Lan is confirming the 248 active recipients in ADV-92, and final approval on revision 2 sits with you in ADV-93.', time: '8:40 AM', elapsed: 4, steps: [{ title: 'Checked Tax alert project', detail: '8 issues, 25% complete' }] },
      ],
      sources: [],
    },
  ],
  agentSessions: demoSessions(now),
  workView: { collapseRunning: false, tip: true, ordering: 'activity', autoArchive: '1w', doneOpen: true },
  recents: ['tax alert', 'invoice'],
  searchView: { order: 'relevance', done: true, filters: [] },
  agentPanel: null,
  workDraft: null,
  agentStarred: false,
}) satisfies Partial<AppState>

export function fresh() {
  return { inbox: [], inboxUnread: 0, runs: [], agentSessions: [], workView: { collapseRunning: false, tip: true, ordering: 'activity', autoArchive: '1w', doneOpen: true }, recents: [], agentPanel: null, workDraft: null } satisfies Partial<AppState>
}
