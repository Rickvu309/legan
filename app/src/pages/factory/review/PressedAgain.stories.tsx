import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ApiError } from '../../../lib/remote/index.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { factoryApi, standIn } from '../api.ts'
import { attempt, showReview, textOnly } from './fixtures.ts'

export default {
  title: 'Pages/Factory review pressed again',
  id: 'pages-factory-review-pressed-again',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const savedWithoutAnswer = () => {
  const all = factoryApi()
  const before = all.reviewAttempt
  let saved: string | null = null
  Object.assign(standIn, { reachable: true, waitMs: 0 })
  all.reviewAttempt = async (id, input) => {
    if (saved === null) {
      saved = input.requestId
      throw new ApiError({ code: 'internal', message: 'Something went wrong on our side. Try again.', status: 500 })
    }
    if (saved !== input.requestId) throw new ApiError({ code: 'review_changed', message: 'Attempt 1 was reviewed meanwhile. Read that review, then decide.', status: 409 })
    return before(id, input)
  }
  return () => { all.reviewAttempt = before }
}

export const SavedBeforeTheAnswerFailed: Story = {
  ...page('/work-order/WO-7/review', {
    setup: () => showReview({ attempts: [attempt(1, { evidence: textOnly() })] }),
    beforeEach: savedWithoutAnswer,
  }),
  name: 'A review that was saved before the answer failed shows as saved when it is pressed again',
  play: async ({ canvasElement }) => {
    const decision = within(await within(canvasElement).findByRole('region', { name: 'Decision' }))
    await userEvent.click(decision.getByRole('button', { name: 'Request changes' }))
    await userEvent.type(await decision.findByRole('textbox', { name: 'What should change?' }), 'Send it once.')
    const send = decision.getByRole('button', { name: /^Request changes/ })
    await userEvent.click(send)
    await waitFor(() => expect(decision.getByRole('alert')).toHaveTextContent('Something went wrong on our side. Try again.'))
    await waitFor(() => expect(send).toBeEnabled())
    await userEvent.click(send)
    await expect(await decision.findByText(/^You asked for changes/)).toBeVisible()
    await expect(decision.getByText('Send it once.')).toBeVisible()
  },
}
