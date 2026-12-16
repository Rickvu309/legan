// Data owned by the assist area: inbox, workbench runs, search history, agent panel state.

export const MODELS = ['Claude Opus 5.5', 'Claude Sonnet 5.5', 'Claude Haiku 5.5']

export const unreadCount = inbox => inbox.filter(n => !n.read && !n.archived && !n.snoozed).length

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
  inboxView: { filter: 'all', order: 'new', showRead: true },
  runs: [
    {
      id: 'run-mkt1',
      kind: 'action',
      title: 'Draft the Q1 launch email',
      prompt: 'Draft the Q1 launch email from the approved brief for all 248 active customers.',
      issue: 'MKT-1',
      doc: 'q1-brief',
      noun: 'revision 2 for review',
      team: 'mkt',
      project: 'q1-launch',
      status: 'ready',
      startedAt: '8:52 AM',
      finishedAt: '8:54 AM',
      started: 1799891520000,
      finished: 1799891536000,
      steps: [
        { title: 'Read the launch brief', detail: 'Revision 3, 1 page', state: 'done' },
        { title: 'Checked the audience', detail: '260 contacts, 12 unsubscribed', state: 'done' },
        { title: 'Prepared revision 2', detail: 'Shortened intro to one sentence as Lan requested', state: 'done' },
        { title: 'Ready for review', detail: 'Lan checks the list. Only you can send.', state: 'done' },
      ],
      notes: [],
      sources: [],
    },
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
      messages: [
        { id: 'm1', role: 'user', text: 'What is blocking the Q1 launch before Jan 15?', time: '8:40 AM' },
        { id: 'm2', role: 'assistant', text: 'Two sub-issues on MKT-1 remain open: Lan is confirming the 248 active recipients in MKT-92, and final approval on revision 2 sits with you in MKT-93.', time: '8:40 AM', elapsed: 4, steps: [{ title: 'Checked Q1 launch project', detail: '8 issues, 25% complete' }] },
      ],
      sources: [],
    },
  ],
  recents: ['launch email', 'invoice'],
  recentResults: [{ type: 'issues', id: 'MKT-1' }, { type: 'projects', id: 'q1-launch' }, { type: 'documents', id: 'q1-brief' }],
  searchView: { grouped: true, team: 'all', done: true },
  agentPanel: null,
  workDraft: null,
  agentStarred: false,
})

export function fresh() {
  return { inbox: [], inboxUnread: 0, runs: [], recents: [], recentResults: [], agentPanel: null, workDraft: null }
}
