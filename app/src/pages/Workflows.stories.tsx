import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { expectedErrors } from '../design-system/testing/errors.ts'
import { inFrame, page, pageParameters } from './StoryPage.tsx'
import { getState, patch, update } from '../lib/store.ts'
import { getRoute, navigate } from '../lib/router.ts'

const meta = {
  title: 'Pages/Workflows',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const PinDocuments: Story = {
  name: 'Pin documents',
  ...page('/documents', { fresh: true }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    for (const title of ['Weekly review (template)', 'Demo']) {
      await userEvent.click(await c.findByRole('button', { name: 'New document' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: /^New document/ }))
      await userEvent.type(await c.findByRole('textbox', { name: 'Title' }), title)
      await userEvent.click(c.getAllByRole('link', { name: 'My documents' }).at(-1)!)
      await c.findByRole('link', { name: title })
    }
    await userEvent.click(c.getByRole('button', { name: 'Documents menu' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit pins' }))
    const picker = within(await screen.findByRole('menu', { name: 'Pinned documents' }))
    await waitFor(() => expect(screen.getByPlaceholderText('Search documents…')).toHaveFocus())
    await expect(picker.getAllByRole('menuitemcheckbox')).toHaveLength(2)
  },
}

export const SelectIssues: Story = {
  name: 'Select issues',
  ...page('/issues'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const boxes = await c.findAllByRole('checkbox', { name: /^Select [A-Z]+-\d+$/ })
    boxes[0]!.focus()
    await userEvent.keyboard(' ')
    await expect(boxes[0]).toBeChecked()
    const keyboardState = await userEvent.keyboard('{Shift>}')
    await userEvent.click(boxes[2]!, { keyboardState })
    await userEvent.keyboard('{/Shift}', { keyboardState })
    await expect(boxes[1]).toBeChecked()
    await waitFor(() => expect(c.getByText('3 selected')).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await expect(c.queryByRole('toolbar', { name: 'Bulk actions' })).toBeNull()
    await expect(boxes[0]).not.toBeChecked()
  },
}

export const CreateTeam: Story = {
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

export const EditProfile: Story = {
  name: 'Edit profile',
  ...page('/settings/account'),
  play: async () => {
    const name = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Full name' })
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

export const ChangeTheme: Story = {
  name: 'Change theme',
  ...page('/settings/appearance'),
  play: async ({ canvasElement }) => {
    const root = canvasElement.ownerDocument.documentElement
    const initial = (root.dataset as { theme?: string }).theme
    const trigger = await screen.findByRole('button', { name: 'Interface theme: System' })
    const choose = async (name: string) => {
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

export const ScheduleIssue: Story = {
  name: 'Schedule issue',
  ...page('/issues'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const due = () => {
      const issue = c.getByRole('checkbox', { name: 'Select ADV-1' }).closest<HTMLElement>('[role=listitem]')!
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

export const FilterIssues: Story = {
  name: 'Filter issues',
  ...page('/issues'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const trigger = await c.findByRole('button', { name: 'Filter' })
    const email = () => c.queryByRole('checkbox', { name: 'Select ADV-1' })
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
    await userEvent.click(c.getByRole('button', { name: 'Clear filters' }))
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

export const ProjectDates: Story = {
  name: 'Project dates',
  ...page('/project/q1-launch'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const trigger = (await c.findAllByRole('button', { name: /^Target date/ }))[0]!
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

export const CreateLabel: Story = {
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

export const ManageLabelGroup: Story = {
  name: 'Manage label group',
  ...page('/settings/labels'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const dialog = async (name: string) => within(await screen.findByRole('dialog', { name }))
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

async function planIssue(canvasElement: HTMLElement) {
  const c = within(canvasElement)
  await userEvent.click(await c.findByRole('button', { name: 'More build actions' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Plan the steps' }))
  const drawer = within(await c.findByRole('complementary', { name: 'Agent' }))
  const current = await drawer.findByRole('button', { name: 'ADV-1 Plan the steps, chat history' })
  await waitFor(() => expect(current).toBeVisible())
  await expect(drawer.getByRole('textbox', { name: 'Ask Legan' })).toHaveFocus()
  await waitFor(() => expect(drawer.getByRole('link', { name: 'Open in Work' })).toBeVisible())
  return drawer
}

export const PlanIssue: Story = {
  name: 'Plan issue',
  ...page('/issue/ADV-1'),
  play: async ({ canvasElement }) => {
    const drawer = await planIssue(canvasElement)
    await userEvent.click(drawer.getByRole('button', { name: 'ADV-1 Plan the steps, chat history' }))
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'New chat' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await expect(drawer.getByRole('button', { name: 'Chat options' })).toBeVisible()
  },
}

export const OpenChatInWork: Story = {
  name: 'Open chat in Work',
  ...page('/issue/ADV-1'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const drawer = await planIssue(canvasElement)
    await userEvent.click(drawer.getByRole('link', { name: 'Open in Work' }))
    await expect(await c.findByRole('textbox', { name: 'Reply' })).toBeVisible()
    await expect(canvasElement.ownerDocument.location.hash).toMatch(/^#\/workbench\/run/)
    await expect(c.queryByRole('complementary', { name: 'Agent' })).toBeNull()
    await waitFor(() => expect(c.getByRole('button', { name: /^Worked for / })).toBeVisible())
    await expect(c.getAllByRole('button', { name: 'Copy message' })).toHaveLength(2)
    await expect(c.getByRole('link', { name: 'ADV-92' })).toHaveAttribute('href', '#/issue/ADV-92')
    await expect(c.getByRole('link', { name: 'ADV-93' })).toHaveAttribute('href', '#/issue/ADV-93')
  },
}

export const ContinueDraftInWork: Story = {
  name: 'Continue draft in Work',
  ...page('/issue/ADV-1'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Agent' }))
    const drawer = within(await c.findByRole('complementary', { name: 'Agent' }))
    const prompt = 'Who owns this?'
    await userEvent.type(drawer.getByRole('textbox', { name: 'Ask Legan' }), prompt)
    await userEvent.click(drawer.getByRole('button', { name: 'Add to chat' }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: /^ADV-92 / }))
    await userEvent.keyboard('{Escape}')
    await userEvent.click(drawer.getByRole('link', { name: 'Open in Work' }))
    const draft = await c.findByRole('textbox', { name: 'Message Legan' })
    await expect(draft).toHaveValue(prompt)
    await expect(c.getByRole('button', { name: 'Remove ADV-1 Draft the client tax alert' })).toBeVisible()
    const sources = within(c.getByRole('group', { name: 'Chat sources' }))
    await expect(sources.getByText('ADV-92')).toBeVisible()
    await userEvent.click(sources.getByRole('button', { name: 'Remove ADV-92' }))
    await expect(c.queryByRole('button', { name: 'Remove ADV-92' })).toBeNull()
    await expect(draft).toHaveValue(prompt)
  },
}

export const OpenIssueInWork: Story = {
  name: 'Open issue in Work',
  ...page('/issue/ADV-84'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'More build actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Open in Work' }))
    await expect(await c.findByRole('button', { name: 'Remove ADV-84 Clean up the client mailing list' })).toBeVisible()
    await expect(getRoute().path).toBe('/workbench')
    await expect(getState().agentSessions.some(s => s.issue === 'ADV-84')).toBe(false)
  },
}

const COMMENT = 'Ask the client for the 2026 figures'
const UNREADABLE = {} as never

const heard: unknown[] = []
const faultsHeard = () => {
  heard.length = 0
  const back = expectedErrors()
  console.error = (...args: unknown[]) => { heard.push(...args) }
  return back
}
const saysToTheConsole = () => heard.some(one => one instanceof TypeError || String(one).includes('TypeError'))

export const PageCantBeShown: Story = {
  name: 'A page that can’t be shown leaves the sidebar and the comment being written',
  ...page('/issue/ADV-1', { beforeEach: faultsHeard }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Leave a comment…' }), COMMENT)
    patch('issues', 'ADV-1', { links: UNREADABLE })
    const said = await c.findByRole('alert')
    await expect(within(said).getByRole('heading', { name: 'This page can’t be shown' })).toBeVisible()
    await expect(within(said).getByRole('button', { name: 'Reload' })).toBeVisible()
    await expect(said).toHaveFocus()
    await expect(saysToTheConsole()).toBe(true)
    await expect(getState().composerDrafts['comment:ADV-1']).toBe(COMMENT)
    await userEvent.click(c.getAllByRole('link', { name: /^Inbox/ })[0]!)
    await waitFor(() => expect(c.queryByRole('alert')).toBeNull())
    await expect(getRoute().path).toBe('/inbox')
    patch('issues', 'ADV-1', { links: [] })
    navigate('/issue/ADV-1')
    await expect(await c.findByRole('textbox', { name: 'Leave a comment…' })).toHaveTextContent(COMMENT)
  },
}

const brokenIssue = () => patch('issues', 'ADV-1', { links: UNREADABLE })

export const PageCantBeShownStill: Story = { name: 'A page that can’t be shown', ...page('/issue/ADV-1', { setup: brokenIssue, beforeEach: expectedErrors }) }

export const PageCantBeShownDark: Story = { ...PageCantBeShownStill, name: 'A page that can’t be shown, dark', globals: { theme: 'dark' } }

export const PageCantBeShownPhone: Story = { ...inFrame('pages-workflows--page-cant-be-shown-still', 360, 'A page that can’t be shown'), name: 'A page that can’t be shown, 360 px' }

export const SettingsPageCantBeShown: Story = {
  name: 'A page of Settings that can’t be shown leaves the sidebar of Settings',
  ...page('/settings/labels', { beforeEach: expectedErrors }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('button', { name: 'New label' })
    update({ labelGroups: UNREADABLE })
    await expect(within(await c.findByRole('alert')).getByRole('heading', { name: 'This page can’t be shown' })).toBeVisible()
    await userEvent.click(c.getByRole('link', { name: 'Appearance' }))
    await waitFor(() => expect(c.queryByRole('alert')).toBeNull())
    await expect(getRoute().path).toBe('/settings/appearance')
  },
}

export const FactoryPageCantBeShown: Story = {
  name: 'A page of the Factory that can’t be shown leaves the sidebar of the Factory',
  ...page('/factory/onboarding/settings/phases', { beforeEach: expectedErrors }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('heading', { name: 'Phases' })
    update({ factoryPhases: UNREADABLE })
    await expect(within(await c.findByRole('alert')).getByRole('heading', { name: 'This page can’t be shown' })).toBeVisible()
    await userEvent.click(c.getByRole('link', { name: 'Labels' }))
    await waitFor(() => expect(c.queryByRole('alert')).toBeNull())
    await expect(getRoute().path).toBe('/factory/onboarding/settings/labels')
  },
}

const brokenFrame = () => update(s => ({ settings: { ...s.settings, preferences: null as never } }))

export const LeganCantBeShown: Story = {
  name: 'Legan can’t be shown',
  ...page('/inbox', { setup: brokenFrame, beforeEach: expectedErrors }),
  play: async ({ canvasElement }) => {
    const said = await within(canvasElement).findByRole('alert')
    await expect(within(said).getByRole('heading', { name: 'Legan can’t be shown' })).toBeVisible()
    await expect(within(said).getByRole('button', { name: 'Reload' })).toBeVisible()
  },
}

export const LeganCantBeShownDark: Story = { ...LeganCantBeShown, name: 'Legan can’t be shown, dark', globals: { theme: 'dark' } }

export const LeganCantBeShownPhone: Story = { ...inFrame('pages-workflows--legan-cant-be-shown', 360, 'Legan can’t be shown'), name: 'Legan can’t be shown, 360 px' }
