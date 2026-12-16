// Issue area data: sub-issues and the comment thread for MKT-1 as designed and linked files.

export const data = state => ({
  issues: state.issues.map(i => {
    if (i.id === 'MKT-89') return { ...i, id: 'MKT-91', title: 'Check links against the brief', status: 'done', assignee: 'ln', creator: 'mv', labels: ['email'], due: 'Jan 14', dueSort: 14 }
    if (i.id === 'MKT-90') return { ...i, id: 'MKT-92', title: 'Confirm the 248 recipients', status: 'in-progress', assignee: 'ln', due: 'Jan 14', dueSort: 14 }
    if (i.id === 'MKT-91') return { ...i, id: 'MKT-93', title: 'Get final approval', status: 'todo', assignee: 'mv', due: 'Jan 15', dueSort: 15 }
    return i
  }),
  activity: {
    ...state.activity,
    'MKT-1': (state.activity['MKT-1'] || []).map(a => a.id === 'a4'
      ? { ...a, replies: [{ id: 'a4r', who: 'mv', text: 'I asked Legan to cut it to one sentence. Revision 2 is ready.', time: '8:54 AM', draft: { name: 'Q1 launch email', revision: 2 } }] }
      : a),
  },
  // Unsent New issue forms by team, kept when the composer closes without creating (NewIssue.jsx).
  issueDrafts: {},
  issueFiles: {
    'Q1 launch brief': {
      name: 'Q1 launch brief.pdf',
      title: 'Q1 launch brief',
      meta: ['Marketing', 'Revision 3', 'Jan 12, 2027'],
      sections: [
        { h: 'Audience', p: '260 contacts on the list. Exclude 12 who unsubscribed. Send to 248 active customers.' },
        { h: 'What changed', p: 'Customers can now review drafts, ask for changes and approve messages in one inbox.' },
        { h: 'Delivery', p: 'Send Jan 15 at 9:00 AM ICT. Lan checks the audience. Quân approves and sends one email per customer.' },
      ],
    },
  },
})

export function fresh() {
  return { issueFiles: {}, issueDrafts: {} }
}
