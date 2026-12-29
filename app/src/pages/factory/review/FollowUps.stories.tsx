import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { getState } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { standIn } from '../api.ts'
import { attempt, showReview, textOnly } from './fixtures.ts'

export default {
  title: 'Pages/Factory review follow-ups',
  id: 'pages-factory-review-follow-ups',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const offline = page('/work-order/WO-7/review', {
  setup: () => showReview({ attempts: [attempt(1, { evidence: textOnly() })] }),
  beforeEach: () => {
    Object.assign(standIn, { reachable: true, waitMs: 0 })
    return () => void Object.assign(standIn, { reachable: true, waitMs: 0 })
  },
})

async function keepOffline(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  const decision = within(await canvas.findByRole('region', { name: 'Decision' }))
  await userEvent.click(decision.getByRole('button', { name: 'Request changes' }))
  await userEvent.type(await decision.findByRole('textbox', { name: 'What should change?' }), 'Send it once.')
  await userEvent.click(await decision.findByRole('button', { name: 'Keep a lesson' }))
  await userEvent.type(decision.getByRole('textbox', { name: /^Lesson/ }), 'Check the filing status before every email.')
  await userEvent.click(decision.getByRole('button', { name: /^Request changes/ }))
  const follow = within(await canvas.findByRole('region', { name: 'From this review' }))
  standIn.reachable = false
  await userEvent.click(await follow.findByRole('button', { name: 'Keep' }))
  await waitFor(() => expect(follow.getByRole('alert')).toHaveTextContent('Legan can’t be reached, so this may not have been saved. Check your connection, then try again.'))
  return follow
}

export const LessonOffline: Story = {
  ...offline,
  name: 'A lesson that may not have been saved says so',
  play: async ({ canvasElement }) => { await keepOffline(canvasElement) },
}

export const LessonAgain: Story = {
  ...offline,
  name: 'A lesson is kept while Legan can’t be reached, then again',
  play: async ({ canvasElement }) => {
    const follow = await keepOffline(canvasElement)
    standIn.reachable = true
    await userEvent.click(follow.getByRole('button', { name: 'Keep' }))
    await waitFor(() => expect(getState().guidanceNotes?.[0]?.state).toBe('kept'))
    await waitFor(() => expect(follow.getByText('Lesson kept')).toBeVisible())
    await expect(follow.queryByRole('alert')).toBeNull()
  },
}
