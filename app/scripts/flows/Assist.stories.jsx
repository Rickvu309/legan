import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.js'
import { page } from '../../src/pages/StoryPage.jsx'

export default { title: 'Checks/Assist', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

// Opening an unread notification while only unreads show marks it read and keeps it open.
export const InboxUnreadKeepsOpenItem = {
  ...page('/inbox'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Show unreads only' }))
    const list = within(c.getByRole('listbox', { name: 'Notifications' }))
    await userEvent.click(list.getByRole('option', { name: /FIN-32/ }))
    await waitFor(() => expect(list.getByRole('option', { name: /FIN-32/ })).toHaveAttribute('aria-selected', 'true'))
    await expect(list.queryByLabelText('Unread')).toBeNull()
    await expect(c.queryByText('No notification selected')).toBeNull()
  },
}

// The Reviews tab searches the review records, not only issues with a drafts list.
export const SearchFindsEveryReview = {
  ...page('/search?q=invoice&type=reviews'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const results = within(await c.findByRole('listbox', { name: 'Search results' }))
    await expect(results.getByRole('option', { name: /^Follow up on/ })).toBeVisible()
    await expect(results.getByText('FIN-32')).toBeVisible()
  },
}

// Like Linear, typing only edits the query: Enter runs it and saves it to recent searches, and Escape leaves the field with the query kept.
export const SearchRunsOnEnter = {
  ...page('/search'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const field = await c.findByRole('combobox', { name: 'Search' })
    await userEvent.type(field, 'invoice')
    await expect(c.queryByRole('listbox', { name: 'Search results' })).toBeNull()
    await userEvent.keyboard('{Enter}')
    const results = within(await c.findByRole('listbox', { name: 'Search results' }))
    await expect(results.getByRole('option', { name: /Follow up on invoice 1042/ })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect(field).not.toHaveFocus()
    await expect(field).toHaveValue('invoice')
    await userEvent.click(c.getByRole('button', { name: 'Clear search' }))
    const recent = within(await c.findByRole('listbox', { name: 'Recent searches' }))
    await expect(recent.getAllByRole('option')[0]).toHaveTextContent('invoice')
  },
}

// The artifact shows the revision the review holds, not one ahead of it.
export const WorkArtifactShowsReviewRevision = {
  ...page('/workbench/run-mkt1'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const artifact = within(await c.findByRole('complementary', { name: 'Artifact' }))
    await expect(artifact.getByText('Revision 2')).toBeVisible()
    await expect(artifact.getByRole('button', { name: 'Review draft' })).toBeEnabled()
    await userEvent.click(artifact.getByRole('tab', { name: /^Diff/ }))
    await expect(artifact.getByText('Revision 1 to 2')).toBeVisible()
    await expect(artifact.getByText(/^We’re excited to introduce a simpler way/)).toBeVisible()
    await expect(artifact.getByText(/^Starting Jan 15, you can review every task/)).toBeVisible()
  },
}

// C in Work starts a new chat, as the New chat button shows, instead of opening New issue.
export const WorkCStartsNewChat = {
  ...page('/workbench/run-mkt1'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('textbox', { name: 'Reply' })
    canvasElement.ownerDocument.activeElement?.blur()
    await userEvent.keyboard('c')
    await waitFor(() => expect(canvasElement.ownerDocument.location.hash).toBe('#/workbench'))
    await expect(screen.queryByRole('dialog')).toBeNull()
  },
}

// A finished Code run on an issue with a review proposes the next revision in Reviews.
export const WorkRunProposesRevision = {
  ...page('/workbench'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(canvasElement.querySelector('.as-hero textarea')).toBeTruthy())
    await userEvent.type(canvasElement.querySelector('.as-hero textarea'), 'Draft the Q1 launch email for MKT-1{Enter}')
    const artifact = within(await c.findByRole('complementary', { name: 'Artifact' }))
    await waitFor(() => expect(artifact.getByRole('button', { name: 'Review draft' })).toBeEnabled(), { timeout: 8000 })
    await expect(artifact.getByText('Revision 3', { selector: '.as-art-meta span' })).toBeVisible()
    navigate('/review/MKT-1')
    await expect(await c.findByRole('button', { name: 'Use revision 3' })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Keep revision 2' })).toBeVisible()
  },
}

export const InboxContextKeepsUnread = {
  ...page('/inbox'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const row = await c.findByRole('option', { name: /Unread.*FIN-32/ })
    row.focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await expect(await screen.findByRole('menuitem', { name: /^Mark as read/ })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect(row).toHaveAttribute('aria-selected', 'false')
    await expect(row).toHaveAccessibleName(/Unread/)
    await userEvent.click(row)
    await userEvent.keyboard('h')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Tomorrow' }))
    await waitFor(() => expect(c.queryByRole('option', { name: /FIN-32/ })).toBeNull())
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await expect(await c.findByRole('option', { name: /FIN-32/ })).toBeVisible()
  },
}

export const FavoriteAgent = {
  ...page('/agent'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Add to favorites' }))
    navigate('/issues')
    await c.findByRole('checkbox', { name: 'Select MKT-1' })
    await userEvent.click(c.getByRole('link', { name: 'Legan' }))
    await userEvent.click(await c.findByRole('button', { name: 'Remove from favorites' }))
    await expect(c.queryByRole('link', { name: 'Legan' })).toBeNull()
  },
}

async function compose(canvasElement, tab) {
  await within(canvasElement).findByRole('tab', { name: 'Assigned' })
  await userEvent.keyboard('c')
  const dialog = within(await screen.findByRole('dialog', { name: 'New issue' }))
  await userEvent.click(dialog.getByRole('tab', { name: tab }))
  await expect(dialog.getByRole('button', { name: 'Send' })).toBeDisabled()
  await userEvent.click(dialog.getByRole('button', { name: 'Add' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Context' }))
  await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Brand voice guide' }))
  await userEvent.upload(dialog.getByLabelText('Attach files'), new File([''], 'plan.txt'))
  await userEvent.type(dialog.getByRole('textbox'), 'Summarize this')
  return dialog
}

export const ChatKeepsContextInWork = {
  ...page('/issues'),
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement, 'Chat')
    await userEvent.click(dialog.getByRole('button', { name: 'Send' }))
    const sources = async () => within(await screen.findByRole('group', { name: 'Chat sources' }))
    await expect((await sources()).getByText('Brand voice guide')).toBeVisible()
    await waitFor(() => expect(screen.getByText('plan.txt')).toBeVisible())
    await userEvent.click(screen.getByRole('link', { name: 'Open in Work' }))
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Legan agent' })).toBeNull())
    await expect((await sources()).getByText('Brand voice guide')).toBeVisible()
    await waitFor(() => expect(screen.getByText('plan.txt')).toBeVisible())
  },
}

export const CodeUsesSelectedDocument = {
  ...page('/issues'),
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement, 'Code')
    await userEvent.click(dialog.getByRole('button', { name: 'No connection' }))
    await screen.findByRole('menuitemradio', { name: 'Google Drive' })
    await expect(screen.queryByRole('menuitemradio', { name: 'Gmail' })).toBeNull()
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Google Drive' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Model' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Claude Sonnet 5.5' }))
    await expect(dialog.getByText('Claude Sonnet 5.5')).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(screen.getByText('plan.txt')).toBeVisible())
    await waitFor(() => expect(screen.getByText('Google Drive')).toBeVisible())
    const selected = within(await screen.findByRole('group', { name: 'Chat sources' }))
    await expect(selected.getByText('Brand voice guide')).toBeVisible()
    await expect((await screen.findAllByText(/read the brand voice guide/i))[0]).toBeVisible()
  },
}

export const ChatTitleStaysClickable = {
  ...page('/issues'),
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement, 'Chat')
    await userEvent.click(dialog.getByRole('button', { name: 'Send' }))
    await expect(await screen.findByRole('button', { name: 'Summarize this' })).toBeVisible()
  },
}
