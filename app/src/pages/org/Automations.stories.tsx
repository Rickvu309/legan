import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { page, pageParameters } from '../StoryPage.jsx'
import { expectRoomyToolbar, narrowToolbar } from '../../design-system/testing/toolbar.ts'

const meta = {
  title: 'Pages/Automations header',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const FIND = 'Find automations'
const PICKER = 'Automations: My automations'

const openSearch = async (canvasElement: HTMLElement) => {
  const { bar } = await narrowToolbar(canvasElement, 320)
  const b = within(bar)
  const button = b.getByRole('button', { name: FIND })
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(button)
  const field = await b.findByRole('textbox', { name: FIND })
  await waitFor(() => expect(field).toHaveFocus())
  await expect(b.queryByRole('button', { name: PICKER }), 'the open field takes the picker’s room').toBeNull()
  await expectRoomyToolbar(bar)
  return { bar, b, field }
}

export const AutomationsHeaderNarrow: Story = {
  ...page('/automations'),
  name: 'Automations, the header holds one row at 320 with search as a button',
  play: async ({ canvasElement }) => { await narrowToolbar(canvasElement, 320) },
}

export const AutomationsSearchOpens: Story = {
  ...page('/automations'),
  name: 'Automations at 320, the search button opens the field with focus in it',
  play: async ({ canvasElement }) => { await openSearch(canvasElement) },
}

export const AutomationsSearchEscape: Story = {
  ...page('/automations'),
  name: 'Automations at 320, Escape closes the search and returns focus to its button',
  play: async ({ canvasElement }) => {
    const { b } = await openSearch(canvasElement)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(b.getByRole('button', { name: FIND })).toHaveFocus())
    await expect(b.queryByRole('textbox', { name: FIND })).toBeNull()
    await expect(b.getByRole('button', { name: PICKER })).toBeVisible()
  },
}

export const AutomationsSearchKeepsText: Story = {
  ...page('/automations'),
  name: 'Automations at 320, the search stays open while it holds text',
  play: async ({ canvasElement }) => {
    const { bar, b, field } = await openSearch(canvasElement)
    await userEvent.type(field, 'digest')
    await userEvent.tab()
    await expect(field, 'focus left the field').not.toHaveFocus()
    await expect(b.getByRole('textbox', { name: FIND })).toHaveValue('digest')
    await expect(b.queryByRole('button', { name: PICKER })).toBeNull()
    await expectRoomyToolbar(bar)
  },
}
