import type { Meta, StoryObj } from '@storybook/react-vite'
import { page, pageParameters } from '../StoryPage.jsx'

const meta = {
  title: 'Pages/Views',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Views: Story = { ...page('/views'), name: 'All views' }
export const SavedView: Story = { ...page('/view/due-this-week'), name: 'Saved view' }
export const ViewsEmpty: Story = { ...page('/views', { fresh: true }), name: 'No views' }
