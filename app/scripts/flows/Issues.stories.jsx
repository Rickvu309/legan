import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { navigate } from '../../src/lib/router.js'
import { page } from '../../src/pages/StoryPage.jsx'

export default { title: 'Checks/Issues', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

const card = (root, id) => root.querySelector(`.il-drag[data-id="${id}"]`)
const column = (root, name) => [...root.querySelectorAll('.il-drop')].find(c => within(c).queryByText(name, { selector: '*' }))

// Dropping a card on Done goes through the status setter: activity is logged and open sub-issues complete.
export const BoardDropCompletesSubIssues = {
  ...page('/team/mkt/issues?view=board&tab=all'),
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(card(canvasElement, 'MKT-1')).toBeTruthy())
    const from = card(canvasElement, 'MKT-1')
    const to = column(canvasElement, 'Done')
    const dataTransfer = new DataTransfer()
    from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }))
    to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }))
    to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
    from.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer }))
    navigate('/issue/MKT-1')
    const c = within(canvasElement)
    await expect(await c.findByText(/marked MKT-1 as Done/)).toBeVisible()
    for (const id of ['MKT-92', 'MKT-93']) await expect(c.getByRole('button', { name: `${id} is Done. Toggle done` })).toBeVisible()
  },
}

// Cmd or Ctrl click on a card selects it and stays on the board, like a row.
export const BoardModClickSelects = {
  ...page('/team/mkt/issues?view=board&tab=all'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const open = await c.findByRole('button', { name: /^MKT-82 / })
    open.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }))
    await waitFor(() => expect(c.getByText('1 selected')).toBeVisible())
    await expect(card(canvasElement, 'MKT-82')).toBeTruthy()
    await userEvent.keyboard('{Escape}')
  },
}

// J walks the cards in the order they appear: down a column, then on to the next column.
export const BoardKeysFollowColumns = {
  ...page('/team/mkt/issues?view=board&tab=all'),
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.il-drop .il-drag')).toBeTruthy())
    const order = [...canvasElement.querySelectorAll('.il-drop .il-drag')].map(el => el.dataset.id)
    await userEvent.keyboard('jj')
    await waitFor(() => expect(canvasElement.querySelector('.il-focused')?.closest('.il-drag')?.dataset.id).toBe(order[1]))
  },
}

// An issue the list shows under Subscribed reads as subscribed on its page.
export const IssueSubscriptionMatchesList = {
  ...page('/issues?tab=subscribed'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('checkbox', { name: 'Select MKT-93' })).toBeInTheDocument()
    navigate('/issue/MKT-93')
    await expect(await c.findByRole('button', { name: 'Unsubscribe' })).toBeVisible()
  },
}

// The star on an issue page and the row menu Favorite share one favorites list.
export const IssueFavoriteSyncsWithList = {
  ...page('/issue/MKT-84'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Add to favorites' }))
    await expect(c.getByRole('button', { name: 'Remove from favorites' })).toBeVisible()
    navigate('/issues')
    const row = (await c.findByRole('checkbox', { name: 'Select MKT-84' })).closest('[role=listitem]')
    await userEvent.pointer({ keys: '[MouseRight]', target: row })
    const item = await screen.findByRole('menuitem', { name: /Unfavorite/ })
    await waitFor(() => expect(item).toBeVisible())
    await userEvent.keyboard('{Escape}')
  },
}

// Linear sets the due date with Shift D.
export const ListShiftDOpensDueDate = {
  ...page('/issues'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('checkbox', { name: 'Select MKT-1' })
    await userEvent.keyboard('j')
    await userEvent.keyboard('{Shift>}D{/Shift}')
    await expect(await screen.findByRole('dialog', { name: 'Due date' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
  },
}

// Shift P moves the open issue to a project, as the row menu shortcut says.
export const IssueShiftPOpensProject = {
  ...page('/issue/MKT-84'),
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('textbox', { name: 'Title' })
    await userEvent.keyboard('{Shift>}P{/Shift}')
    await expect(await screen.findByPlaceholderText(/^Move to project/)).toBeVisible()
    await userEvent.keyboard('{Escape}')
  },
}

// "Assign an issue" on a person opens New issue with that person as the assignee.
export const AssignIssuePrefillsAssignee = {
  ...page('/person/ln'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Assign an issue' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New issue' }))
    const assignee = dialog.getByRole('button', { name: /Lan Nguyen/ })
    await waitFor(() => expect(assignee).toBeVisible())
    // Leave this open so the narrow preview checks the toolbar and the submit controls.
    await expect(dialog.getByRole('button', { name: 'Create issue' })).toBeVisible()
  },
}

export const UndoWhileCreating = {
  ...page('/issue/MKT-93'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Issue options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    await c.findByRole('tab', { name: 'All issues' })
    await userEvent.keyboard('c')
    const dialog = within(await screen.findByRole('dialog', { name: 'New issue' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Delegate to Legan' }))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Issue title' }), 'Check contract details')
    await userEvent.click(dialog.getByRole('button', { name: 'Create issue' }))
    await screen.findByText('MKT-94 created')
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await expect(await c.findByRole('textbox', { name: 'Title' })).toHaveValue('Get final approval')
    navigate('/issue/MKT-94')
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Title' })).toHaveValue('Check contract details'))
    await expect(c.queryByRole('link', { name: 'Open in Work' })).toBeNull()
  },
}

// A task is an issue: delegating a new issue to Legan from the assignee menu starts its session,
// which lives on the issue and opens full-screen in Work.
export const NewIssueStartsTask = {
  ...page('/issues'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('checkbox', { name: 'Select MKT-1' })
    await userEvent.keyboard('c')
    const dialog = within(await screen.findByRole('dialog', { name: 'New issue' }))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Issue title' }), 'Prepare client agenda')
    await userEvent.click(dialog.getByRole('button', { name: /^Assignee/ }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: /^Legan/ }))
    await userEvent.click(dialog.getByRole('button', { name: 'Create issue' }))
    await userEvent.click(await screen.findByRole('button', { name: 'View' }))
    const card = within(await c.findByRole('article', { name: 'Comment by Legan' }))
    await userEvent.click(card.getByRole('button', { name: 'Session options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Open in Work' }))
    // the session's name and its menu fade in, so wait for them to show
    await waitFor(() => expect(c.getByText('Prepare client agenda', { selector: '.as-sess-name' })).toBeVisible())
    await waitFor(() => expect(c.getByRole('button', { name: /^Worked for/ })).toBeVisible(), { timeout: 8500 })
    await userEvent.click(c.getByRole('button', { name: 'Session options' }))
    const openIssue = await screen.findByRole('menuitem', { name: 'Open issue' })
    await waitFor(() => expect(openIssue).toBeVisible())
    await userEvent.keyboard('{Escape}')
  },
}
