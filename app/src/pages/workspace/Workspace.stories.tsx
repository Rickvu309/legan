import type { Meta, StoryObj } from '@storybook/react-vite'
import { page, pageParameters } from '../StoryPage.jsx'

const meta = {
  title: 'Pages/Workspace',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const WorkspaceHome: Story = { ...page('/workspace'), name: 'Home' }
export const WorkspaceDocuments: Story = { ...page('/workspace?tab=documents'), name: 'Workspace documents' }
export const EmptyHome: Story = { ...page('/workspace', { fresh: true }), name: 'Empty home' }
