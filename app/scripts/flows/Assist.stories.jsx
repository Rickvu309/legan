import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.ts'
import { page } from '../../src/pages/StoryPage.tsx'
import { actions } from '../../src/shell/actions.ts'

export default { title: 'Checks/Assist', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

export const InboxUnreadKeepsOpenItem = {
  ...page('/inbox'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Unread only' }))
    const list = within(c.getByRole('listbox', { name: 'Notifications' }))
    await userEvent.click(list.getByRole('option', { name: /FIN-32/ }))
    await waitFor(() => expect(list.getByRole('option', { name: /FIN-32/ })).toHaveAttribute('aria-selected', 'true'))
    await expect(list.queryByLabelText('Unread')).toBeNull()
    await expect(c.queryByText('No notification selected')).toBeNull()
  },
}

export const SearchFindsEveryReview = {
  ...page('/search?q=invoice&type=reviews'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const results = within(await c.findByRole('listbox', { name: 'Search results' }))
    await expect(results.getByRole('option', { name: /^Review Follow up on/ })).toBeVisible()
    await expect(results.getByText('FIN-32')).toBeVisible()
  },
}

export const SearchRunsOnEnter = {
  ...page('/search'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const field = await c.findByRole('combobox', { name: 'Search' })
    await userEvent.type(field, 'invoice')
    await expect(c.queryByRole('listbox', { name: 'Search results' })).toBeNull()
    await userEvent.keyboard('{Enter}')
    const results = within(await c.findByRole('listbox', { name: 'Search results' }))
    await expect(results.getByRole('option', { name: /^Issue Follow up on invoice 1042/ })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect(field).not.toHaveFocus()
    await expect(field).toHaveValue('invoice')
    await userEvent.click(c.getByRole('button', { name: 'Clear search' }))
    const recent = within(await c.findByRole('listbox', { name: 'Recent searches' }))
    await expect(recent.getAllByRole('option')[0]).toHaveTextContent('invoice')
  },
}

const issueSession = issue => page('/work', { setup: () => '/work/' + actions.startWork({ issue }) })

export const WorkSessionShowsIssueAnswer = {
  ...issueSession('ADV-84'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Chat details' }))
    const details = within(await c.findByRole('complementary', { name: 'Chat details' }))
    await waitFor(() => expect(details.getByText('Done')).toBeVisible(), { timeout: 9000 })
    await waitFor(() => expect(details.getByRole('button', { name: /^draft\.md/ })).toBeVisible())
    const answer = canvasElement.querySelector('.as-ses-col .ses-response').textContent
    await userEvent.click(details.getByRole('link', { name: /^Issue: ADV-84/ }))
    const card = within(await c.findByRole('article', { name: 'Comment by Legan' }))
    await expect(card.getByText(answer)).toBeVisible()
    await expect(card.getByRole('button', { name: /^draft\.md/ })).toBeVisible()
  },
}

export const WorkStaysUntilMarkedDone = {
  ...page('/work'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const open = within(await c.findByRole('navigation', { name: 'Chats' }))
    const brief = /^Tighten the tax alert brief/
    open.getByRole('link', { name: brief }).focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Mark as done' }))
    await userEvent.click(c.getByRole('button', { name: /^Done/ }))
    const done = within(c.getByRole('region', { name: 'Done' }))
    await waitFor(() => expect(done.getByRole('link', { name: brief })).toBeVisible())
    await expect(open.queryByRole('link', { name: brief })).toBeNull()
    const row = done.getByRole('link', { name: brief }).closest('.wsess-item')
    await waitFor(() => expect(row).not.toHaveAttribute('data-shifting'))
    row.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 400, clientY: 400 }))
    await userEvent.click(within(row).getByRole('button', { name: 'Mark as not done' }))
    await waitFor(() => expect(open.getByRole('link', { name: brief })).toBeVisible())
    open.getByRole('link', { name: brief }).focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }))
    await expect(open.queryByRole('link', { name: brief })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Work options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Open archive' }))
    const archive = within(c.getByRole('navigation', { name: 'Archive' }))
    const archived = archive.getByRole('link', { name: brief }).closest('.wsess-item')
    archived.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 410, clientY: 410 }))
    await userEvent.click(within(archived).getByRole('button', { name: 'Unarchive' }))
    await userEvent.click(c.getByRole('button', { name: 'Back to Work' }))
    await waitFor(() => expect(within(c.getByRole('navigation', { name: 'Chats' })).getByRole('link', { name: brief })).toBeVisible())
  },
}

export const WorkedForOpensTools = {
  ...issueSession('ADV-84'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const worked = await waitFor(() => c.getByRole('button', { name: /^Worked for/ }), { timeout: 9000 })
    await waitFor(() => expect(worked).toHaveAttribute('aria-expanded', 'false'))
    await waitFor(() => expect(c.queryByRole('button', { name: /^Used \d+ tools?$/ })).toBeNull())
    await userEvent.click(worked)
    await expect(worked).toHaveAttribute('aria-expanded', 'true')
    const fold = worked.closest('.as-worked')
    const rows = within(fold).getAllByRole('list', { name: 'Tool steps' }).flatMap(list => within(list).getAllByRole('listitem'))
    await waitFor(() => expect(rows[0]).toBeVisible())
    await expect(within(fold).queryByRole('button', { name: /^Used \d+ tools?$/ })).toBeNull()
    await waitFor(() => expect(canvasElement.querySelector('.as-ses-col .ses-response')).toBeVisible())
  },
}

export const SessionHeaderMenu = {
  ...page('/work/email'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Chat options' }))
    const rename = await screen.findByRole('menuitem', { name: /^Rename…/ })
    await waitFor(() => expect(rename).toBeVisible())
    await userEvent.click(screen.getByRole('menuitem', { name: 'Mark as unread' }))
    await userEvent.click(c.getByRole('button', { name: 'Chat options' }))
    const read = await screen.findByRole('menuitem', { name: 'Mark as read' })
    await waitFor(() => expect(read).toBeVisible())
    await userEvent.click(screen.getByRole('menuitem', { name: /^Rename…/ }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Rename chat' }))
    const name = dialog.getByRole('textbox', { name: 'Chat name' })
    await userEvent.clear(name)
    await userEvent.type(name, 'Tax alert email{Enter}')
    await waitFor(() => expect(canvasElement.querySelector('.as-sess-name')).toHaveTextContent('Tax alert email'))
    canvasElement.ownerDocument.activeElement?.blur()
    await userEvent.keyboard('{Shift>}R{/Shift}')
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Rename chat' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
  },
}

export const ReplyCardKeys = {
  ...page('/work/email'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const reply = await c.findByRole('textbox', { name: 'Reply' })
    await userEvent.type(reply, 'First line{Shift>}{Enter}{/Shift}second line')
    await expect(reply).toHaveValue('First line\nsecond line')
    await expect(c.getByRole('button', { name: 'Send' })).toBeEnabled()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(reply).toHaveValue(''))
    await waitFor(() => expect(c.getAllByText(/^First line/)[0]).toBeVisible())
    await expect(c.getByRole('button', { name: 'Stop responding' })).toBeVisible()
  },
}

export const WorkCStartsNewChat = {
  ...page('/work/email'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('textbox', { name: 'Reply' })
    canvasElement.ownerDocument.activeElement?.blur()
    await userEvent.keyboard('c')
    await waitFor(() => expect(canvasElement.ownerDocument.location.hash).toBe('#/work'))
    await expect(screen.queryByRole('dialog')).toBeNull()
  },
}

export const WorkRunWaitsForReview = {
  ...issueSession('ADV-84'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('button', { name: /^Worked for/ })).toBeVisible(), { timeout: 9000 })
    navigate('/issue/ADV-84')
    const card = within(await c.findByRole('article', { name: 'Comment by Legan' }))
    await expect(card.getByText('finished')).toBeVisible()
    await expect(c.getAllByText('In Progress').length).toBeGreaterThan(0)
    navigate('/inbox')
    await expect(await c.findByRole('option', { name: /Legan finished working on this/ })).toBeVisible()
  },
}

export const InboxContextKeepsUnread = {
  ...page('/inbox'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const row = await c.findByRole('option', { name: /Unread.*FIN-32/ })
    row.focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /^Mark as read/ })).toBeVisible())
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
    await c.findByRole('checkbox', { name: 'Select ADV-1' })
    await userEvent.click(c.getByRole('link', { name: 'Legan' }))
    await userEvent.click(await c.findByRole('button', { name: 'Remove from favorites' }))
    await expect(c.queryByRole('link', { name: 'Legan' })).toBeNull()
  },
}

async function compose(canvasElement, tab) {
  await within(canvasElement).findByRole('tab', { name: 'Assigned' })
  await waitFor(() => expect(actions.commandMenu).not.toBeNull())
  await userEvent.keyboard('c')
  const dialog = within(await screen.findByRole('dialog', { name: 'New issue' }))
  await userEvent.click(dialog.getByRole('tab', { name: tab }))
  await expect(dialog.getByRole('button', { name: 'Send' })).toBeDisabled()
  await userEvent.click(dialog.getByRole('button', { name: 'Add' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Context' }))
  await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'House style guide' }))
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
    await expect((await sources()).getByText('House style guide')).toBeVisible()
    await waitFor(() => expect(screen.getByText('plan.txt')).toBeVisible())
    await userEvent.click(screen.getByRole('link', { name: 'Open in Work' }))
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Agent' })).toBeNull())
    await expect((await sources()).getByText('House style guide')).toBeVisible()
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
    await userEvent.click(dialog.getByRole('button', { name: /^Model: / }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Claude Sonnet' }))
    await expect(dialog.getByRole('button', { name: 'Model: Claude Sonnet' })).toHaveTextContent('Sonnet')
    await userEvent.click(dialog.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(screen.getByText('plan.txt')).toBeVisible())
    await waitFor(() => expect(screen.getByText('Google Drive')).toBeVisible())
    await userEvent.click(await screen.findByRole('button', { name: 'Chat details' }))
    const sources = within(await screen.findByRole('region', { name: 'Sources' }))
    await userEvent.click(sources.getByRole('button', { name: /^House style guide/ }))
    await waitFor(() => expect(canvasElement.ownerDocument.location.hash).toBe('#/document/brand-voice'))
  },
}

export const ChatTitleStaysClickable = {
  ...page('/issues'),
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement, 'Chat')
    await userEvent.click(dialog.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Summarize this, chat history' })).toBeVisible())
  },
}
