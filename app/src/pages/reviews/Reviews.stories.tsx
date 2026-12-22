import type { Meta, StoryObj } from '@storybook/react-vite'
import { page, pageParameters } from '../StoryPage.tsx'

const meta = {
  title: 'Pages/Reviews',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Reviews: Story = { ...page('/reviews'), name: 'Review queue' }
export const ReviewsCreated: Story = { ...page('/reviews/created'), name: 'Created reviews' }
export const ReviewDetail: Story = { ...page('/review/ADV-1'), name: 'Review detail' }
export const Recipients: Story = page('/review/ADV-1?view=recipients')
export const ChooseRecipient: Story = { ...page('/review/FIN-32'), name: 'Choose recipient' }
