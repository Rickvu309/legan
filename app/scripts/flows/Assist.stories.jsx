import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.js'
import { page } from '../../src/pages/StoryPage.jsx'
import { startWork } from '../../src/pages/assist/sessions.js'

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
    await expect(results.getByRole('option', { name: /^Issue Follow up on invoice 1042/ })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect(field).not.toHaveFocus()
    await expect(field).toHaveValue('invoice')
    await userEvent.click(c.getByRole('button', { name: 'Clear search' }))
    const recent = within(await c.findByRole('listbox', { name: 'Recent searches' }))
    await expect(recent.getAllByRole('option')[0]).toHaveTextContent('invoice')
  },
}

// Legan's session on an issue, open in Work while the preview engine plays it.
const issueSession = issue => page('/workbench', { setup: () => '/workbench/' + startWork({ issue }) })

// Work shows the answer and file the issue holds, not another draft: the session's reply is Legan's comment on the issue.
export const WorkSessionShowsIssueAnswer = {
  ...issueSession('MKT-84'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Session details' }))
    const details = within(await c.findByRole('complementary', { name: 'Session details' }))
    await waitFor(() => expect(details.getByText('Done')).toBeVisible(), { timeout: 9000 })
    await expect(details.getByRole('button', { name: /^draft\.md/ })).toBeVisible()
    const answer = canvasElement.querySelector('.as-ses-col .ses-response').textContent
    await userEvent.click(details.getByRole('link', { name: /^MKT-84/ }))
    const card = within(await c.findByRole('article', { name: 'Comment by Legan' }))
    await expect(card.getByText(answer)).toBeVisible()
    await expect(card.getByRole('button', { name: /^draft\.md/ })).toBeVisible()
  },
}

// Like Linear's Workbench, work stays in the list until the person marks it done, whatever state it ended in.
// Done takes it to the panel at the bottom, Mark as not done brings it back, and Archive moves it to the archive with Undo.
export const WorkStaysUntilMarkedDone = {
  ...page('/workbench'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const open = within(await c.findByRole('navigation', { name: 'Chats' }))
    const brief = /^Tighten the Q1 launch brief/
    open.getByRole('link', { name: brief }).focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Mark as done' }))
    const done = within(c.getByRole('region', { name: 'Done' }))
    await expect(done.getByRole('link', { name: brief })).toBeVisible()
    await expect(open.queryByRole('link', { name: brief })).toBeNull()
    const row = done.getByRole('link', { name: brief }).closest('.wsess-item')
    await userEvent.click(within(row).getByRole('button', { name: 'Mark as not done' }))
    await expect(open.getByRole('link', { name: brief })).toBeVisible()
    open.getByRole('link', { name: brief }).focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }))
    await expect(open.queryByRole('link', { name: brief })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Work options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Open archive' }))
    const archive = within(c.getByRole('navigation', { name: 'Archive' }))
    await userEvent.click(within(archive.getByRole('link', { name: brief }).closest('.wsess-item')).getByRole('button', { name: 'Unarchive' }))
    await userEvent.click(c.getByRole('button', { name: 'Back to Work' }))
    await expect(within(c.getByRole('navigation', { name: 'Chats' })).getByRole('link', { name: brief })).toBeVisible()
  },
}

// Like Linear, a finished run folds its work: "Worked for…" opens to what Legan thought and "Used N tools",
// which opens to one row per tool. The answer stays in view below.
export const WorkedForOpensTools = {
  ...issueSession('MKT-84'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const worked = await waitFor(() => c.getByRole('button', { name: /^Worked for/ }), { timeout: 9000 })
    await expect(worked).toHaveAttribute('aria-expanded', 'false')
    await expect(c.queryByRole('button', { name: /^Used \d+ tools?$/ })).toBeNull()
    await userEvent.click(worked)
    await expect(worked).toHaveAttribute('aria-expanded', 'true')
    const tools = c.getAllByRole('button', { name: /^Used \d+ tools?$/ })[0]
    await userEvent.click(tools)
    await expect(tools).toHaveAttribute('aria-expanded', 'true')
    const rows = within(tools.closest('.as-tools-fold').querySelector('.as-tools')).getAllByRole('listitem')
    await waitFor(() => expect(rows[0]).toBeVisible())
    await expect(rows).toHaveLength(Number(tools.textContent.match(/\d+/)[0]))
    await expect(canvasElement.querySelector('.as-ses-col .ses-response')).toBeVisible()
  },
}

// The session header's menu is the Work row's: Mark as unread holds while the session is open, and Rename… (or ⇧R) renames it.
export const SessionHeaderMenu = {
  ...page('/workbench/email'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Session options' }))
    const rename = await screen.findByRole('menuitem', { name: /^Rename…/ })
    await waitFor(() => expect(rename).toBeVisible())
    await userEvent.click(screen.getByRole('menuitem', { name: 'Mark as unread' }))
    await userEvent.click(c.getByRole('button', { name: 'Session options' }))
    const read = await screen.findByRole('menuitem', { name: 'Mark as read' })
    await waitFor(() => expect(read).toBeVisible())
    await userEvent.click(screen.getByRole('menuitem', { name: /^Rename…/ }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Rename session' }))
    const name = dialog.getByRole('textbox', { name: 'Session name' })
    await userEvent.clear(name)
    await userEvent.type(name, 'Q1 launch email{Enter}')
    await waitFor(() => expect(canvasElement.querySelector('.as-sess-name')).toHaveTextContent('Q1 launch email'))
    canvasElement.ownerDocument.activeElement?.blur()
    await userEvent.keyboard('{Shift>}R{/Shift}')
    await expect(await screen.findByRole('dialog', { name: 'Rename session' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
  },
}

// The reply card sends on Enter and starts a new line on Shift+Enter.
export const ReplyCardKeys = {
  ...page('/workbench/email'),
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

// C in Work starts a new chat, as the New chat button shows, instead of opening New issue.
export const WorkCStartsNewChat = {
  ...page('/workbench/email'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('textbox', { name: 'Reply' })
    canvasElement.ownerDocument.activeElement?.blur()
    await userEvent.keyboard('c')
    await waitFor(() => expect(canvasElement.ownerDocument.location.hash).toBe('#/workbench'))
    await expect(screen.queryByRole('dialog')).toBeNull()
  },
}

// A finished run proposes its work and leaves the decision to the person: the issue stays In Progress, and the Inbox says Legan finished.
export const WorkRunWaitsForReview = {
  ...issueSession('MKT-84'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('button', { name: /^Worked for/ })).toBeVisible(), { timeout: 9000 })
    navigate('/issue/MKT-84')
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
    // Code starts Legan's session in Work. The message keeps its file and connection, and the details list
    // the document Legan was given with the request.
    await waitFor(() => expect(screen.getByText('plan.txt')).toBeVisible())
    await waitFor(() => expect(screen.getByText('Google Drive')).toBeVisible())
    await userEvent.click(await screen.findByRole('button', { name: 'Session details' }))
    const sources = within(await screen.findByRole('region', { name: 'Sources' }))
    await userEvent.click(sources.getByRole('button', { name: /^Brand voice guide/ }))
    await waitFor(() => expect(canvasElement.ownerDocument.location.hash).toBe('#/document/brand-voice'))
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
