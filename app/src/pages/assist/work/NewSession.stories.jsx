import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState } from '../../../lib/store.js'
import { demoState } from '../../../lib/agent/computer.js'
import { isLive, latestRun } from '../../../lib/agent/agentSession.js'
import { stopWork } from '../sessions.js'
import { page, pageParameters } from '../../StoryPage.jsx'

export default {
  title: 'Pages/Work home',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const home = async canvasElement => {
  const c = within(canvasElement)
  await c.findByRole('radiogroup', { name: 'Mode' })
  return c
}

export const WorkHomeCode = {
  ...page('/workbench'),
  name: 'Work home, Code',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await expect(c.queryByRole('button', { name: /^Model:/ })).toBeNull()
    await userEvent.click(c.getByRole('radio', { name: 'Code' }))
    await expect(c.getByRole('button', { name: 'Model: Claude Opus' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Model: Claude Opus' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Sonnet' }))
    await expect(c.getByRole('button', { name: 'Model: Claude Sonnet' })).toBeVisible()
    const input = c.getByRole('textbox', { name: 'What should Legan work on?' })
    await userEvent.type(input, 'Tidy the launch notes{Enter}')
    await waitFor(() => expect(getState().agentSessions.find(s => s.title === 'Tidy the launch notes')?.model).toBe('sonnet'))
    const { id } = getState().agentSessions.find(s => s.title === 'Tidy the launch notes')
    stopWork(id)
    await waitFor(() => expect(isLive(latestRun(getState().agentSessions.find(s => s.id === id)))).toBe(false))
  },
}

export const WorkHomeComputer = {
  ...page('/workbench'),
  name: 'Work home, this computer',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    const chip = c.getByRole('button', { name: 'Quân’s MacBook Pro' })
    await expect(chip).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(chip)
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    await expect(c.getByRole('radio', { name: 'Code' })).toBeChecked()
    await expect(c.getByRole('button', { name: 'Start coding' })).toBeInTheDocument()
    await userEvent.click(c.getByRole('radio', { name: 'Chat' }))
    await expect(chip).toHaveAttribute('aria-pressed', 'false')
  },
}

export const WorkHomeDestinations = {
  ...page('/workbench'),
  name: 'Work home, more destinations',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'More destinations' }))
    const menu = within(await screen.findByRole('menu'))
    await waitFor(() => expect(menu.getByText('Code runs with')).toBeVisible())
    await expect(menu.getByText('Local')).toBeVisible()
    await expect(menu.getByRole('menuitemradio', { name: 'Claude Code' })).toHaveAttribute('aria-checked', 'true')
    await expect(menu.getByRole('menuitem', { name: 'This computer settings…' })).toBeVisible()
    await userEvent.click(menu.getByRole('menuitemradio', { name: 'Codex' }))
    await expect(c.getByRole('radio', { name: 'Code' })).toBeChecked()
    await expect(c.getByRole('button', { name: 'Model: GPT-5 Codex' })).toBeVisible()
  },
}

export const WorkHomeNoComputer = {
  ...page('/workbench', { setup: () => demoState('not_connected') }),
  name: 'Work home, no computer',
  play: async ({ canvasElement }) => {
    const c = await home(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'No computer' }))
    await userEvent.type(c.getByRole('textbox', { name: 'What should Legan work on?' }), 'Draft the launch FAQ{Enter}')
    await expect(await c.findByRole('button', { name: 'Connect this computer' }, { timeout: 5000 })).toBeVisible()
  },
}
