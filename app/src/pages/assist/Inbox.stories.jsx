import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/Inbox',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const Inbox = { ...page('/inbox'), name: 'Notifications' }
export const InboxIssue = { ...page('/inbox/n1'), name: 'Inbox issue' }
