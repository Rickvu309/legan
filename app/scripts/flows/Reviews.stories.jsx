import { expect, screen, userEvent, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.js'
import { page } from '../../src/pages/StoryPage.jsx'

export default { title: 'Checks/Reviews', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

// Accepting a new revision updates the issue's Drafts list too.
export const ReviewRevisionUpdatesIssue = {
  ...page('/review/MKT-1'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Ask Legan to revise' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Ask Legan to revise' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Shorten' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Send to Legan' }))
    await userEvent.click(await c.findByRole('button', { name: 'Use revision 3' }))
    navigate('/issue/MKT-1')
    await expect(await c.findByText(', revision 3')).toBeVisible()
  },
}
