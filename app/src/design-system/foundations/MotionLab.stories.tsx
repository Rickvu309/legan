import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { MotionLab, CurveRacers, DurationScale, KeyframeCards, LinearTechniques, PointerVsKeyboard } from './MotionLab.tsx'

const meta = {
  title: 'Foundations/Motion lab',
  component: MotionLab,
  parameters: { layout: 'padded', docs: { description: { component: 'Compare easing curves and durations from the current theme. Try the same interaction with a pointer and keyboard.' } } },
} satisfies Meta<typeof MotionLab>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {
  tags: ['!autodocs'],
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Play all' }))
    await waitFor(() => expect(c.getByRole('button', { name: 'Play all' })).toHaveAttribute('data-done'))
    const pop = c.getByRole('button', { name: /^Replay Pop Popover\b/ })
    await userEvent.click(pop)
    await expect(pop).toHaveAttribute('data-plays', '1')
  },
}

export const Curves: Story = {
  render: () => <CurveRacers />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Race' }))
    await expect(c.getByRole('button', { name: 'Race back' })).toBeInTheDocument()
  },
}

export const Durations: Story = {
  render: () => <DurationScale />,
  beforeEach: () => {
    const root = document.documentElement.style
    root.setProperty('--duration-fast', '.1s')
    return () => root.removeProperty('--duration-fast')
  },
  play: async ({ canvasElement }) => {
    const lab = within(canvasElement)
    await expect(await lab.findByRole('button', { name: /^100ms fast/ })).toBeVisible()
    await expect(lab.getByRole('button', { name: /^80ms instant/ })).toBeVisible()
  },
}

export const Keyframes: Story = {
  render: () => <KeyframeCards />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const enter = c.getByRole('button', { name: /^Replay Enter\b/ })
    await userEvent.click(enter)
    await userEvent.click(enter)
    await expect(enter).toHaveAttribute('data-plays', '2')
    await expect(c.queryByRole('button', { name: /^Replay (Pulse|Highlight flash)\b/ })).not.toBeInTheDocument()
  },
}

export const ProductionTechniques: Story = {
  name: 'Lists',
  render: () => <LinearTechniques />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Insert row' }))
    await expect(c.getByText('ADV-95')).toBeInTheDocument()
    await userEvent.click(c.getByRole('radio', { name: 'Board' }))
    await expect(c.getByRole('radio', { name: 'Board' })).toHaveAttribute('aria-checked', 'true')
  },
}

export const PointerAndKeyboard: Story = {
  name: 'Triggers',
  render: () => <PointerVsKeyboard />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const trigger = c.getByRole('button', { name: 'Open menu' })
    await userEvent.click(trigger)
    const menu = await screen.findByRole('menu', { name: 'View' })
    await expect(menu.closest('.popover')).not.toHaveAttribute('data-instant')
    await userEvent.click(trigger)
    trigger.focus()
    await userEvent.keyboard('{Enter}')
    const keyboardMenu = await screen.findByRole('menu', { name: 'View' })
    await expect(keyboardMenu.closest('.popover')).toHaveAttribute('data-instant')
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    await expect(c.getByText('Board view')).toBeVisible()
    await waitFor(() => expect(trigger).toHaveFocus())
  },
}
