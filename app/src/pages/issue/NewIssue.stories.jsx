import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/New issue',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

// Press C on a list: the composer opens with the title focused, so typing goes straight into it.
async function compose(canvasElement) {
  await within(canvasElement).findByRole('tab', { name: 'All issues' })
  await userEvent.keyboard('c')
  return within(await screen.findByRole('dialog', { name: 'New issue' }))
}

export const NewIssueComposer = {
  ...page('/team/mkt/issues'),
  name: 'New issue',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    const title = dialog.getByRole('textbox', { name: 'Issue title' })
    await waitFor(() => expect(title).toHaveFocus())
    await userEvent.keyboard('Book the launch venue')
    await expect(title).toHaveValue('Book the launch venue')
  },
}

// Expand fills the window like Linear's, and the button turns into Collapse.
export const NewIssueExpanded = {
  ...page('/team/mkt/issues'),
  name: 'New issue, expanded',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await userEvent.click(dialog.getByRole('button', { name: 'Expand' }))
    await expect(dialog.getByRole('button', { name: 'Collapse' })).toBeVisible()
  },
}

// The Create menu has one option, like Linear's: create the issue and start Legan on it.
export const NewIssueCreateAndBuild = {
  ...page('/team/mkt/issues'),
  name: 'New issue, create and build',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await userEvent.keyboard('Draft the launch FAQ')
    await userEvent.click(dialog.getByRole('button', { name: 'More create options' }))
    const build = await screen.findByRole('menuitem', { name: /Create issue & build/ })
    await expect(screen.getAllByRole('menuitem')).toHaveLength(1)
    await userEvent.click(build)
    const created = await screen.findByText(/^[A-Z]+-\d+ created$/)
    const id = created.textContent.split(' ')[0]
    await waitFor(() => expect(getState().issues.find(i => i.id === id)?.delegate).toBe('legan'))
  },
}

// The "…" chip holds Linear's More actions: a due date, a link to a document, and sub-issues typed under the description.
export const NewIssueMoreActions = {
  ...page('/team/mkt/issues'),
  name: 'New issue, more actions',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await userEvent.keyboard('Plan the webinar')
    await userEvent.click(dialog.getByRole('button', { name: 'More actions' }))
    const items = (await screen.findAllByRole('menuitem')).map(item => item.textContent.replace(/\s+/g, ''))
    await expect(items).toEqual(['Setduedate⇧D', 'Addlink…⌃⌥L', 'Addsub-issue⌃⇧O'])
    await userEvent.click(screen.getByRole('menuitem', { name: /Add sub-issue/ }))
    const sub = dialog.getByRole('textbox', { name: 'Sub-issue 1 title' })
    await waitFor(() => expect(sub).toHaveFocus())
    await userEvent.keyboard('Book speakers{Control>}{Alt>}l{/Alt}{/Control}')
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Q1 launch brief' }))
    await expect(dialog.getByRole('button', { name: 'Remove Q1 launch brief' })).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Create issue' }))
    const created = await screen.findByText(/^[A-Z]+-\d+ created$/)
    const id = created.textContent.split(' ')[0]
    const issues = getState().issues
    await expect(issues.find(i => i.id === id).links).toEqual(['Q1 launch brief'])
    await expect(issues.filter(i => i.parent === id).map(i => i.title)).toEqual(['Book speakers'])
  },
}

// ⌃ ⌥ T opens Templates with a search, grouped by team with this team first. A template from another team moves the issue there.
export const NewIssueTemplates = {
  ...page('/team/mkt/issues'),
  name: 'New issue, templates',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await userEvent.keyboard('{Control>}{Alt>}t{/Alt}{/Control}')
    const search = await screen.findByRole('textbox', { name: 'Apply template…' })
    await waitFor(() => expect(search).toHaveFocus())
    await expect(screen.getByText('Marketing', { selector: '.menu-label' })).toBeVisible()
    await userEvent.keyboard('client{Enter}')
    await expect(dialog.getByRole('textbox', { name: 'Issue title' })).toHaveValue('Client request')
    await expect(dialog.getByRole('button', { name: 'CL' })).toBeVisible()
  },
}

// The team chip opens a short list of teams with their keys and no search, like Linear's.
export const NewIssueTeamMenu = {
  ...page('/team/mkt/issues'),
  name: 'New issue, team menu',
  play: async ({ canvasElement }) => {
    const dialog = await compose(canvasElement)
    await userEvent.click(dialog.getByRole('button', { name: 'MKT' }))
    await expect(await screen.findByRole('menuitemradio', { name: 'Marketing MKT' })).toHaveAttribute('aria-checked', 'true')
    await expect(screen.queryByRole('textbox', { name: /team/i })).toBeNull()
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Finance FIN' }))
    await expect(dialog.getByRole('button', { name: 'FIN' })).toBeVisible()
  },
}

// Escape keeps what was typed: the next C in the team starts from the draft. A caller's title or description,
// such as New issue from a comment, wins over the draft's, and creating the issue clears the draft.
export const NewIssueKeepsDraft = {
  ...page('/team/mkt/issues'),
  name: 'New issue, draft kept',
  play: async ({ canvasElement }) => {
    const closed = () => waitFor(() => expect(screen.queryByRole('dialog', { name: 'New issue' })).toBeNull())
    await compose(canvasElement)
    await userEvent.keyboard('Check the venue{Escape}')
    await closed()
    let dialog = await compose(canvasElement)
    await expect(dialog.getByRole('textbox', { name: 'Issue title' })).toHaveValue('Check the venue')
    await userEvent.keyboard('{Escape}')
    await closed()
    actions.newIssue({ team: 'mkt', description: 'Ask the venue about parking' })
    dialog = within(await screen.findByRole('dialog', { name: 'New issue' }))
    await expect(dialog.getByRole('textbox', { name: 'Issue title' })).toHaveValue('Check the venue')
    await expect(dialog.getByRole('textbox', { name: 'Description' })).toHaveValue('Ask the venue about parking')
    await userEvent.click(dialog.getByRole('button', { name: 'Create issue' }))
    await closed()
    dialog = await compose(canvasElement)
    await expect(dialog.getByRole('textbox', { name: 'Issue title' })).toHaveValue('')
  },
}
