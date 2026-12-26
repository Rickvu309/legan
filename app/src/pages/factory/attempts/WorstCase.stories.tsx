import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { page, pageParameters } from '../../StoryPage.tsx'
import { answersAtOnce, attempt, evidence, show } from './samples.ts'

const meta = {
  title: 'Pages/Work order attempts, worst case',
  id: 'pages-attempts-worst-case',
  tags: ['!autodocs'],
  parameters: pageParameters,
  beforeEach: () => answersAtOnce,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const files = [{ path: 'server/schedule.ts', change: 'modified' as const, added: 1, removed: 0 }]

export const OneLineAdded: Story = {
  ...page('/work-order/WO-1', { setup: () => show({ stage: 'review', attempts: [attempt(1, 'done', { evidence: evidence({ files }) })] }) }),
  name: 'A build that added one line says so in the singular to a screen reader',
  play: async ({ canvasElement }) => {
    const card = within(await within(canvasElement).findByRole('article', { name: 'Attempt 1' }))
    await expect(await card.findByRole('link', { name: /1 file changed/ })).toHaveAccessibleName(/\b1 line added, 0 removed/)
  },
}
