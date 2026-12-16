// Data owned by the assist area: inbox, chats (runs), agent sessions, the Work sidebar's view, search history, agent panel state.

export const MODELS = ['Claude Opus 5.5', 'Claude Sonnet 5.5', 'Claude Haiku 5.5']

export const unreadCount = inbox => inbox.filter(n => !n.read && !n.archived && !n.snoozed).length

// Demo agent sessions, timed from page load: one Legan is running, one waiting on a question, two done and read.
function demoSessions() {
  const at = minutesAgo => new Date(Date.now() - minutesAgo * 60000).toISOString()
  const session = (id, fields) => ({ id, issue: null, document: null, project: null, creator: 'mv', agent: 'claude', sessionId: 'demo-' + id, plan: null, folder: 'work-demo-' + id, ...fields })
  const run = (id, startedAt, endedAt) => ({ id, state: endedAt ? 'done' : 'running', startedAt, ...(endedAt && { endedAt }), agent: 'claude', model: 'sonnet' })
  const prompt = (runId, at, body) => ({ id: runId + '-ask', runId, at, type: 'prompt', body })
  const step = (runId, n, at, label, detail, state = 'done') => ({ id: `${runId}:s${n}`, runId, at, type: 'action', action: { tool: 'Read', label, detail, state } })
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
      title: 'Tighten the Q1 launch brief', project: 'q1-launch', document: 'q1-brief', createdAt: at(26),
      runs: [run('run-demo-brief', at(26), at(24))],
      activities: [
        prompt('run-demo-brief', at(26), 'Tighten the Q1 launch brief to one page.'),
        step('run-demo-brief', 1, at(25), 'Read Q1 launch brief', 'Revision 3'),
        { id: 'run-demo-brief-end', runId: 'run-demo-brief', at: at(24), type: 'elicitation', body: 'Keep the send on Jan 15, or move it to Jan 19 with the webinar?' },
      ],
    }),
    session('email', {
      title: 'Draft the Q1 launch email', project: 'q1-launch', createdAt: at(180), seenAt: at(170),
      runs: [run('run-demo-email', at(180), at(170))],
      activities: [
        prompt('run-demo-email', at(180), 'Draft the Q1 launch email for the 248 active customers.'),
        step('run-demo-email', 1, at(178), 'Read Q1 launch brief', 'Revision 3'),
        { id: 'run-demo-email-end', runId: 'run-demo-email', at: at(170), type: 'response', body: 'Revision 2 is ready for Lan’s review.\n\nI shortened the introduction to one sentence and kept the Jan 15 date.' },
      ],
    }),
    // Started from the email session, and marked done: Done shows it under its open parent, faded.
    session('subjects', {
      title: 'Write three subject lines', project: 'q1-launch', parent: 'email', createdAt: at(160), seenAt: at(150), doneAt: at(140),
      runs: [run('run-demo-subjects', at(160), at(150))],
      activities: [
        prompt('run-demo-subjects', at(160), 'Write three subject lines for the Q1 launch email.'),
        { id: 'run-demo-subjects-end', runId: 'run-demo-subjects', at: at(150), type: 'response', body: 'Three subject lines are ready.\n\n1. Q1 is here: what changes on Jan 15\n2. Your Q1 launch guide\n3. Everything new this quarter' },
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

export const data = () => ({
  inbox: [
    {
      id: 'n1', issue: 'MKT-1', who: 'ln', kind: 'mention', line: 'Lan mentioned you', time: '2h', read: true, archived: false, snoozed: null,
      body: {
        time: '8:58 AM', text: '@Quân I checked the list. All 12 unsubscribed customers are excluded.',
        card: { icon: 'members', title: 'Active customers', meta: ['248 included', '12 excluded'], to: '/review/MKT-1' },
        actions: ['review', 'issue'], reply: 'Reply to Lan…',
      },
    },
    {
      id: 'n2', issue: 'MKT-1', who: 'legan', kind: 'agent', line: 'Legan prepared revision 2', time: '2h', read: true, archived: false, snoozed: null,
      body: {
        time: '8:54 AM', text: 'I shortened the introduction to one sentence, as Lan asked. Revision 2 is ready for your review.',
        card: { icon: 'draftDoc', title: 'Q1 launch email', meta: ['Revision 2', 'Ready for your review'], to: '/review/MKT-1' },
        actions: ['review', 'issue'], reply: 'Reply to Legan…',
      },
    },
    {
      id: 'n3', issue: 'FIN-32', who: 'hp', kind: 'assigned', line: 'Hai assigned this to you', time: '3d', read: false, archived: false, snoozed: null,
      body: {
        time: 'Tue 4:20 PM', text: 'Invoice 1042 is still unpaid. Could you send the reminder before Friday?',
        card: { icon: 'docLink', title: 'Invoice 1042', meta: ['Due Friday', 'Reminder not sent'], to: '/issue/FIN-32' },
        actions: ['issue'], reply: 'Reply to Hai…',
      },
    },
  ],
  inboxUnread: 1,
  inboxView: { unreadOnly: false, filters: [], order: 'new', grouping: 'none', priorityInbox: false, showSnoozed: false, unreadFirst: false },
  runs: [
    {
      id: 'run-q1-check',
      kind: 'chat',
      title: 'Q1 launch readiness check',
      prompt: 'What is blocking the Q1 launch before Jan 15?',
      issue: null,
      team: 'mkt',
      project: 'q1-launch',
      status: 'ready',
      live: '2 items left before send',
      startedAt: '8:40 AM',
      createdAt: new Date(Date.now() - 50 * 60000).toISOString(),
      messages: [
        { id: 'm1', role: 'user', text: 'What is blocking the Q1 launch before Jan 15?', time: '8:40 AM' },
        { id: 'm2', role: 'assistant', text: 'Two sub-issues on MKT-1 remain open: Lan is confirming the 248 active recipients in MKT-92, and final approval on revision 2 sits with you in MKT-93.', time: '8:40 AM', elapsed: 4, steps: [{ title: 'Checked Q1 launch project', detail: '8 issues, 25% complete' }] },
      ],
      sources: [],
    },
  ],
  agentSessions: demoSessions(),
  workView: { collapseRunning: false, tip: true, ordering: 'activity', autoArchive: '1w', doneOpen: true },
  recents: ['launch email', 'invoice'],
  searchView: { order: 'relevance', done: true, filters: [] },
  agentPanel: null,
  workDraft: null,
  agentStarred: false,
})

export function fresh() {
  return { inbox: [], inboxUnread: 0, runs: [], agentSessions: [], workView: { collapseRunning: false, tip: true, ordering: 'activity', autoArchive: '1w', doneOpen: true }, recents: [], agentPanel: null, workDraft: null }
}
