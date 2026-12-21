import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { Specimen, TypeScale } from '../docs/Specimens.tsx'

const meta = {
  parameters: { layout: 'padded', docs: { description: { component: 'Inter Variable uses 450 for reading and metadata, 500 for navigation and row titles, and 600 for headings. Each sample uses Text. Choose a row to copy its size token.' } } },
  title: 'Foundations/Typography',
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Scale: Story = { render: () => <Specimen><TypeScale /></Specimen> }

export const Compare: Story = {
  ...Scale,
  tags: ['!autodocs'],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const field = canvas.getByRole('textbox', { name: 'Preview text' })
    await userEvent.type(field, 'Thiết kế 0123')
    const samples = canvas.getAllByText('Thiết kế 0123')
    await document.fonts.ready
    const weights = samples.map(sample => getComputedStyle(sample).fontWeight)
    await expect(weights).toEqual(expect.arrayContaining(['400', '450', '500', '600']))
    await userEvent.click(canvas.getByRole('button', { name: 'Reset samples' }))
    await expect(field).toHaveValue('')
  },
}
