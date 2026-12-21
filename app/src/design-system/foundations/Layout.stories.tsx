import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor, within } from 'storybook/test'
import { SPACING, spacingToken } from '../components/primitives/Stack/Stack.tsx'
import { Specimen, SpacingScale, SpacingTable } from '../docs/Specimens.tsx'

const meta = {
  parameters: { layout: 'padded', docs: { description: { component: 'Stack and Inline use a four-pixel scale with half steps for tight spaces. Use shared dimensions to align toolbars and rows. Choose a row to copy its CSS variable.' } } },
  title: 'Foundations/Layout',
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Spacing: Story = {
  render: () => <Specimen title="Spacing scale"><SpacingScale /></Specimen>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const theme = getComputedStyle(canvasElement)
    for (const step of SPACING) {
      const token = spacingToken(step)
      const value = theme.getPropertyValue(token).trim()
      await expect(value).toBe(step * 4 + 'px')
      const sample = c.getByRole('button', { name: new RegExp('^Copy ' + token + '\\s') })
      await waitFor(() => expect(sample).toHaveTextContent(value))
    }
  },
}
export const Dimensions: Story = { render: () => <Specimen title="Component dimensions"><SpacingTable /></Specimen> }
