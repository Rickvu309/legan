import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { page, pageParameters } from './StoryPage.jsx'
import { getState } from '../lib/store.js'
import { getRoute } from '../lib/router.js'

export default {
  title: 'Pages/Workflows',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const PinDocuments = {
  name: 'Pin documents',
  ...page('/documents', { fresh: true }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    for (const title of ['Weekly review (template)', 'Demo']) {
      await userEvent.click(await c.findByRole('button', { name: 'New document' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: /^New document/ }))
      await userEvent.type(await c.findByRole('textbox', { name: 'Title' }), title)
      await userEvent.click(c.getAllByRole('link', { name: 'Documents' }).at(-1))
      await c.findByRole('link', { name: title })
    }
    await userEvent.click(c.getByRole('button', { name: 'Choose documents' }))
    const picker = within(await screen.findByRole('menu', { name: 'Pinned documents' }))
    await waitFor(() => expect(screen.getByPlaceholderText('Search documents…')).toHaveFocus())
    await expect(picker.getAllByRole('menuitemcheckbox')).toHaveLength(2)
  },
}

export const SelectIssues = {
  name: 'Select issues',
  ...page('/issues'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const boxes = await c.findAllByRole('checkbox', { name: /^Select [A-Z]+-\d+$/ })
    boxes[0].focus()
    await userEvent.keyboard(' ')
    await expect(boxes[0]).toBeChecked()
    const keyboardState = await userEvent.keyboard('{Shift>}')
    await userEvent.click(boxes[2], { keyboardState })
    await userEvent.keyboard('{/Shift}', { keyboardState })
    await expect(boxes[1]).toBeChecked()
    await waitFor(() => expect(c.getByText('3 selected')).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await expect(c.queryByRole('toolbar', { name: 'Bulk actions' })).toBeNull()
    await expect(boxes[0]).not.toBeChecked()
  },
}

export const CreateTeam = {
  name: 'Create team',
  ...page('/teams'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Create team' }))
    const d = within(await screen.findByRole('dialog', { name: 'New team' }))
    const name = d.getByRole('textbox', { name: 'Team name' })
    const key = d.getByRole('textbox', { name: 'Identifier' })
    const submit = d.getByRole('button', { name: 'Create team' })
    await expect(name).toHaveFocus()
    await userEvent.click(submit)
    await expect(name).toHaveAccessibleDescription('Name your team')
    await expect(key).toHaveAccessibleDescription('2 to 5 letters or numbers')
    await userEvent.type(name, 'Research')
    await expect(key).toHaveValue('RES')
    await userEvent.click(submit)
    await expect(screen.queryByRole('dialog', { name: 'New team' })).toBeNull()
    await expect(await c.findByRole('row', { name: /Research RES/ })).toBeVisible()
  },
}

export const EditProfile = {
  name: 'Edit profile',
  ...page('/settings/account'),
  play: async () => {
    const name = await screen.findByRole('textbox', { name: 'Full name' })
    const before = name.value
    await userEvent.clear(name)
    await userEvent.type(name, 'Cancel this{Escape}')
    await expect(name).toHaveValue(before)
    await expect(name).not.toHaveFocus()
    await userEvent.clear(name)
    await userEvent.type(name, '  Linh Tran  {Enter}')
    await expect(name).toHaveValue('Linh Tran')
    await expect(name).not.toHaveFocus()
  },
}

export const ChangeTheme = {
  name: 'Change theme',
  ...page('/settings/appearance'),
  play: async ({ canvasElement }) => {
    const root = canvasElement.ownerDocument.documentElement
    const initial = root.dataset.theme
    const trigger = await screen.findByRole('button', { name: 'Interface theme: System' })
    const choose = async name => {
      await userEvent.click(trigger)
      await userEvent.click(await screen.findByRole('menuitemradio', { name }))
      await expect(trigger).toHaveAccessibleName('Interface theme: ' + name)
    }
    await choose('Dark')
    await expect(root).toHaveAttribute('data-theme', 'dark')
    await choose('Light')
    await expect(root).toHaveAttribute('data-theme', 'light')
    await choose('System')
    await expect(root).toHaveAttribute('data-theme', initial)
  },
}

export const ScheduleIssue = {
  name: 'Schedule issue',
  ...page('/issues'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const due = () => {
      const issue = c.getByRole('checkbox', { name: 'Select MKT-1' }).closest('[role=listitem]')
      return within(issue).getByRole('button', { name: /^Due date/ })
    }
    await userEvent.click(due())
    const calendar = within(await screen.findByRole('dialog', { name: 'Due date' }))
    await userEvent.click(calendar.getByRole('button', { name: 'January 18, 2027' }))
    await expect(due()).toHaveAccessibleName('Due date Jan 15')
    await userEvent.click(calendar.getByRole('button', { name: 'Set date' }))
    await expect(due()).toHaveAccessibleName('Due date Jan 18')
    await waitFor(() => expect(due()).toHaveFocus())
  },
}

export const FilterIssues = {
  name: 'Filter issues',
  ...page('/issues'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const trigger = await c.findByRole('button', { name: 'Filter' })
    const email = () => c.queryByRole('checkbox', { name: 'Select MKT-1' })
    await userEvent.click(trigger)
    await userEvent.type(await screen.findByRole('textbox', { name: 'Add filter…' }), 'labels{Enter}')
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: /^Email/ }))
    await expect(trigger).toHaveFocus()
    const label = within(c.getByRole('group', { name: 'Labels filter' }))
    await expect(email()).toBeInTheDocument()
    await userEvent.click(label.getByRole('button', { name: 'is' }))
    await waitFor(() => expect(label.getByRole('button', { name: 'is not' })).toBeVisible())
    await waitFor(() => expect(email()).toBeNull())
    await userEvent.click(c.getByRole('button', { name: 'Add filter' }))
    await userEvent.type(await screen.findByRole('textbox', { name: 'Filter…' }), 'labels{Enter}')
    await expect(await screen.findByRole('menuitemcheckbox', { name: /^Email/ })).toBeChecked()
    await userEvent.keyboard('{Escape}{Escape}')
    await userEvent.click(c.getByRole('button', { name: 'Clear all' }))
    await waitFor(() => expect(email()).toBeInTheDocument())
    await userEvent.click(trigger)
    await userEvent.type(await screen.findByRole('textbox', { name: 'Add filter…' }), 'launch email{Enter}')
    const text = c.getByRole('textbox', { name: 'Text contains' })
    await expect(text).toHaveValue('launch email')
    await userEvent.type(text, 'x')
    await waitFor(() => expect(email()).toBeNull())
    await userEvent.keyboard('{Escape}')
    await expect(c.queryByRole('toolbar', { name: 'Filters' })).toBeNull()
    await waitFor(() => expect(email()).toBeInTheDocument())
  },
}

export const ProjectDates = {
  name: 'Project dates',
  ...page('/project/q1-launch'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const trigger = (await c.findAllByRole('button', { name: /^Target date/ }))[0]
    const dialog = async () => within(await screen.findByRole('dialog', { name: 'Target date' }))
    await expect(trigger).toHaveAccessibleName('Target date Jan 15')
    await userEvent.click(trigger)
    await userEvent.click((await dialog()).getByRole('button', { name: 'January 20, 2027' }))
    await userEvent.keyboard('{Escape}')
    await expect(trigger).toHaveAccessibleName('Target date Jan 15')
    await expect(trigger).toHaveFocus()
    await userEvent.click(trigger)
    const calendar = await dialog()
    await userEvent.click(calendar.getByRole('button', { name: 'January 22, 2027' }))
    await userEvent.click(calendar.getByRole('button', { name: 'Set date' }))
    for (const target of c.getAllByRole('button', { name: /^Target date/ })) {
      await expect(target).toHaveAccessibleName('Target date Jan 22')
    }
  },
}

export const CreateLabel = {
  name: 'Create label',
  ...page('/settings/labels'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'New label' }))
    const form = within(await screen.findByRole('dialog', { name: 'New label' }))
    const color = form.getByRole('textbox', { name: 'Color' })
    await userEvent.type(form.getByRole('textbox', { name: 'Name' }), 'Customer request')
    await userEvent.clear(color)
    await userEvent.type(color, 'zzz')
    await userEvent.click(form.getByRole('button', { name: 'Create label' }))
    await expect(color).toHaveAccessibleDescription(/Enter a color like/)
    const preset = form.getByRole('radio', { name: 'Rose' })
    await userEvent.click(preset)
    await expect(preset).toBeChecked()
    await expect(color).toHaveValue(preset.getAttribute('aria-description'))
    await userEvent.click(form.getByRole('button', { name: 'Create label' }))
    await expect(screen.queryByRole('dialog', { name: 'New label' })).toBeNull()
    await expect(await c.findByText('Customer request')).toBeVisible()
  },
}

export const ManageLabelGroup = {
  name: 'Manage label group',
  ...page('/settings/labels'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const dialog = async name => within(await screen.findByRole('dialog', { name }))
    await userEvent.click(await c.findByRole('button', { name: 'New group' }))
    const create = await dialog('New group')
    await userEvent.type(create.getByRole('textbox', { name: /Group name/ }), 'Customer tags{Enter}')
    const actions = await c.findByRole('button', { name: 'Actions for Customer tags' })
    await userEvent.click(actions)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rename group' }))
    const edit = await dialog('Rename group')
    const input = edit.getByRole('textbox', { name: /Group name/ })
    await expect(input).toHaveValue('Customer tags')
    await userEvent.clear(input)
    await userEvent.type(input, 'Operations{Enter}')
    await expect(await c.findByRole('button', { name: 'Actions for Operations' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Audience' }))
    const label = await dialog('Edit label')
    await expect(label.getByRole('textbox', { name: /Name/ })).toHaveValue('Audience')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(c.getByRole('button', { name: 'Audience' })).toHaveFocus())
  },
}

async function planIssue(canvasElement) {
  const c = within(canvasElement)
  await userEvent.click(await c.findByRole('button', { name: 'Choose build agent' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Plan the steps' }))
  const drawer = within(await c.findByRole('complementary', { name: 'Legan agent' }))
  await expect(await drawer.findByRole('button', { name: 'MKT-1 Plan the steps' })).toBeVisible()
  await expect(drawer.getByRole('textbox', { name: 'Ask Legan' })).toHaveFocus()
  const link = drawer.getByRole('link', { name: 'Open in Work' })
  const text = canvasElement.ownerDocument.createRange()
  text.selectNodeContents(link.firstChild)
  await expect(text.getClientRects()).toHaveLength(1)
  return drawer
}

export const PlanIssue = {
  name: 'Plan issue',
  ...page('/issue/MKT-1'),
  play: async ({ canvasElement }) => {
    const drawer = await planIssue(canvasElement)
    await userEvent.click(drawer.getByRole('button', { name: 'MKT-1 Plan the steps' }))
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'New chat' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await expect(drawer.getByRole('button', { name: 'Chat options' })).toBeVisible()
  },
}

export const OpenChatInWork = {
  name: 'Open chat in Work',
  ...page('/issue/MKT-1'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const drawer = await planIssue(canvasElement)
    const link = drawer.getByRole('link', { name: 'Open in Work' })
    const target = link.hash
    await userEvent.click(link)
    await expect(await c.findByRole('textbox', { name: 'Reply' })).toBeVisible()
    await expect(canvasElement.ownerDocument.location.hash).toBe(target)
    await expect(c.queryByRole('complementary', { name: 'Legan agent' })).toBeNull()
    await waitFor(() => expect(c.getByRole('button', { name: /^Worked for / })).toBeVisible())
    await expect(c.getAllByRole('button', { name: 'Copy message' })).toHaveLength(2)
    await expect(c.getByRole('link', { name: 'MKT-92' })).toHaveAttribute('href', '#/issue/MKT-92')
    await expect(c.getByRole('link', { name: 'MKT-93' })).toHaveAttribute('href', '#/issue/MKT-93')
  },
}

export const ContinueDraftInWork = {
  name: 'Continue draft in Work',
  ...page('/issue/MKT-1'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Agent' }))
    const drawer = within(await c.findByRole('complementary', { name: 'Legan agent' }))
    const prompt = 'Who owns this?'
    await userEvent.type(drawer.getByRole('textbox', { name: 'Ask Legan' }), prompt)
    await userEvent.click(drawer.getByRole('button', { name: 'Add to chat' }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: /^MKT-92 / }))
    await userEvent.keyboard('{Escape}')
    await userEvent.click(drawer.getByRole('link', { name: 'Open in Work' }))
    const draft = await c.findByRole('textbox', { name: 'Ask Legan about MKT-1…' })
    await expect(draft).toHaveValue(prompt)
    await expect(c.getByRole('button', { name: 'Issue: MKT-1 Draft the Q1 launch email' })).toBeVisible()
    const sources = within(c.getByRole('group', { name: 'Chat sources' }))
    await expect(sources.getByText('MKT-92')).toBeVisible()
    await userEvent.click(sources.getByRole('button', { name: 'Remove MKT-92' }))
    await expect(c.queryByRole('group', { name: 'Chat sources' })).toBeNull()
    await expect(draft).toHaveValue(prompt)
  },
}

export const OpenIssueInWork = {
  name: 'Open issue in Work',
  ...page('/issue/MKT-84'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Choose build agent' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Open in Work' }))
    await expect(await c.findByRole('button', { name: 'Issue: MKT-84 Prepare the audience survey' })).toBeVisible()
    await expect(getRoute().path).toBe('/workbench')
    await expect(getState().agentSessions.some(s => s.issue === 'MKT-84')).toBe(false)
  },
}
