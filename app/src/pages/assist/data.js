// Data owned by the assist area: inbox, workbench runs, search history, agent panel state.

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
  runs: [],
  recents: [],
  searchView: { grouped: true, team: 'all', done: true },
  agentPanel: null,
  agentStarred: false,
})

export function fresh() {
  return { inbox: [], inboxUnread: 0, runs: [], recents: [], agentPanel: null }
}
