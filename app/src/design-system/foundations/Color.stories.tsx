import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { withTestClipboard } from '../docs/withTestClipboard.ts'
import { Specimen, COLORS, ColorGroup, ContrastPicker } from '../docs/Specimens.tsx'

const meta = {
  parameters: { layout: 'padded', docs: { description: { component: 'Switch themes to inspect each role. Choose a swatch to copy its CSS variable.' } } },
  title: 'Foundations/Color',
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Palette: Story = {
  render: () => <>{COLORS.map(([group, tokens]) => <Specimen key={group} title={group}><ColorGroup tokens={tokens} /></Specimen>)}</>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const samples = c.getAllByRole('button', { name: /^Copy --/ })
    await expect(samples).toHaveLength(COLORS.flatMap(([, tokens]) => tokens).length)
    const theme = getComputedStyle(canvasElement)
    for (const [, roles] of COLORS) {
      for (const [token] of roles) await expect(theme.getPropertyValue(token).trim()).not.toBe('')
    }
    const accent = await c.findByRole('button', { name: /^Copy --accent\s/ })
    const color = getComputedStyle(canvasElement).getPropertyValue('--accent').trim()
    await expect(color).not.toBe('')
    await waitFor(() => expect(accent).toHaveTextContent(color))
    await withTestClipboard(async user => {
      await user.click(accent)
      await expect(await navigator.clipboard.readText()).toBe('var(--accent)')
    })
  },
}

export const Contrast: Story = {
  render: () => <Specimen title="Text contrast"><ContrastPicker /></Specimen>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const result = c.getByRole('status')
    await waitFor(() => expect(result).toHaveTextContent('Passes for body text'))
    await userEvent.click(c.getByRole('button', { name: /^Text:/ }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: '--on-accent' }))
    await waitFor(() => expect(result).toHaveTextContent('Too low for body text'))
    await userEvent.click(c.getByRole('button', { name: '--caption' }))
    await expect(result).toHaveTextContent('Passes for body text')
    await expect(c.getByRole('button', { name: /^Text:/ })).toHaveTextContent('--caption')
  },
}
