import type { AppState } from '../../lib/store.ts'

export const data = (state: AppState) => ({
  issues: state.issues.map(i => {
    if (i.id === 'ADV-89') return { ...i, id: 'ADV-91', title: 'Check links against the brief', status: 'done', assignee: 'ln', creator: 'mv', labels: ['email'], due: 'Jan 14', dueSort: 14 }
    if (i.id === 'ADV-90') return { ...i, id: 'ADV-92', title: 'Confirm the 248 recipients', status: 'in-progress', assignee: 'ln', due: 'Jan 14', dueSort: 14 }
    if (i.id === 'ADV-91') return { ...i, id: 'ADV-93', title: 'Get final approval', status: 'todo', assignee: 'mv', due: 'Jan 15', dueSort: 15 }
    return i
  }),
  activity: {
    ...state.activity,
    'ADV-1': (state.activity['ADV-1'] || []).map(a => a.id === 'a4'
      ? { ...a, replies: [{ id: 'a4r', who: 'mv', text: 'I asked Legan to cut it to one sentence. Revision 2 is ready.', time: '8:54 AM', draft: { name: 'Tax alert email', revision: 2 } }] }
      : a),
  },
  issueDrafts: {},
  composerDrafts: {},
  issueFiles: {
    'Tax alert brief': {
      name: 'Tax alert brief.pdf',
      title: 'Tax alert brief',
      meta: ['Advisory', 'Revision 3', 'Jan 12, 2027'],
      sections: [
        { h: 'Audience', p: '260 client contacts on the list. Exclude 12 who unsubscribed. Send to 248 active clients.' },
        { h: 'What changed', p: 'The finalisation is due Mar 31, 2027. Rules for deductible expenses and related-party costs changed.' },
        { h: 'Delivery', p: 'Send Jan 15 at 9:00 AM ICT. Lan checks the client list. Tuấn approves and sends one email per client.' },
      ],
    },
  },
})

export function fresh() {
  return { issueFiles: {}, issueDrafts: {}, composerDrafts: {} }
}
