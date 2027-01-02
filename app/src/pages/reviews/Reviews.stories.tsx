import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { getState, update } from '../../lib/store.ts'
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

export const ReviewerName: Story = {
  ...page('/reviews', { setup: () => {
    const draft = getState().reviews.find(r => r.status === 'draft' && r.email && r.audience)!
    update(s => ({ reviews: s.reviews.map(r => r.id === draft.id ? { ...r, email: { ...r.email!, fromAddress: '' } } : r) }))
    return '/review/' + draft.id
  } }),
  play: async ({ canvasElement }) => {
    const from = await within(canvasElement).findByText('From')
    await expect(from.nextElementSibling).toHaveTextContent(/^Tuấn Đỗ$/)
  },
}
