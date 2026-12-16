import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/Workspace',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const WorkspaceHome = { ...page('/workspace'), name: 'Home' }
export const WorkspaceDocuments = { ...page('/workspace?tab=documents'), name: 'Workspace documents' }
export const EmptyHome = { ...page('/workspace', { fresh: true }), name: 'Empty home' }
