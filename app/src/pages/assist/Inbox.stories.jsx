import { update } from '../../lib/store.js'
import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/Inbox',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const notice = (id, extra) => ({ id, issue: 'MKT-1', who: 'legan', kind: 'agent', at: new Date().toISOString(), read: false, archived: false, snoozed: null, ...extra })
const prepend = (...notes) => () => update(s => ({ inbox: [...notes, ...s.inbox] }))

export const Inbox = { ...page('/inbox'), name: 'Notifications' }
export const InboxIssue = { ...page('/inbox/n1'), name: 'Inbox issue' }
export const InboxIssueChat = {
  ...page('/inbox/n-asked', { setup: prepend(notice('n-asked', { session: 'brief', line: 'Legan needs your input' })) }),
  name: 'Inbox issue with a chat',
}
export const InboxIssueOneEvent = { ...page('/inbox/n3'), name: 'Inbox issue with one event' }
export const InboxLongEvent = {
  ...page('/inbox/n-long', { setup: prepend(notice('n-long', {
    who: 'ln', kind: 'mention', line: 'Lan Nguyen mentioned you in a reply on the launch thread',
    body: { text: '@Tuấn could you check whether the second paragraph still promises the Jan 15 date, since the webinar moved to Jan 19 and the customer list was refreshed this morning?' },
  })) }),
  name: 'Inbox long event',
}
