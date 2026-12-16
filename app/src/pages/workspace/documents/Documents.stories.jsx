import { page, pageParameters } from '../../StoryPage.jsx'

export default {
  title: 'Pages/Documents',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const Documents = { ...page('/documents'), name: 'Recent' }
export const MyDocuments = { ...page('/documents?tab=mine'), name: 'My documents' }
export const SharedWithMe = { ...page('/documents?tab=shared'), name: 'Shared with me' }
export const Library = page('/library')
export const DocumentDetail = { ...page('/document/q1-brief'), name: 'Document detail' }
