import { expect, userEvent, waitFor, within } from 'storybook/test'
import { MotionLab, CurveRacers, DurationScale, KeyframeCards, LinearTechniques, PointerVsKeyboard } from './MotionLab.jsx'

export default {
  title: 'Foundations/Motion lab',
  component: MotionLab,
  parameters: { layout: 'padded', docs: { description: { component: 'Linear\'s motion system to play with: seven easing curves, six durations, the keyframe patterns and the keyboard-instant rule. Curves are literal values until tokens.css carries them.' } } },
}

export const Playground = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Play all' }))
    await waitFor(() => expect(c.getByRole('button', { name: 'Play all' })).toHaveAttribute('data-done'))
    const pop = c.getByRole('button', { name: 'Replay Pop' })
    await userEvent.click(pop)
    await expect(pop).toHaveAttribute('data-plays', '1')
  },
}

export const Curves = {
  render: () => <CurveRacers />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Race' }))
    await expect(c.getByRole('button', { name: 'Race back' })).toBeInTheDocument()
  },
}

export const Durations = { render: () => <DurationScale /> }

export const Keyframes = {
  render: () => <KeyframeCards />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const flash = c.getByRole('button', { name: 'Replay Highlight flash' })
    await userEvent.click(flash)
    await userEvent.click(flash)
    await expect(flash).toHaveAttribute('data-plays', '2')
  },
}

export const ProductionTechniques = {
  render: () => <LinearTechniques />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Insert row' }))
    await expect(c.getByText('MKT-95')).toBeInTheDocument()
    await userEvent.click(c.getByRole('radio', { name: 'Board' }))
    await expect(c.getByRole('radio', { name: 'Board' })).toHaveAttribute('aria-checked', 'true')
  },
}

export const PointerAndKeyboard = {
  render: () => <PointerVsKeyboard />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const trigger = c.getByRole('button', { name: 'Open menu' })
    await userEvent.click(trigger)
    await expect(c.getByRole('menu')).not.toHaveAttribute('data-instant')
    await userEvent.click(trigger)
    trigger.focus()
    await userEvent.keyboard('{Enter}')
    await expect(c.getByRole('menu')).toHaveAttribute('data-instant')
  },
}
