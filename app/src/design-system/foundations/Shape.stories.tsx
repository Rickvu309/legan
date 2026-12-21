import type { Meta, StoryObj } from '@storybook/react-vite'
import { Specimen, Radii, Shadows } from '../docs/Specimens.tsx'

const meta = {
  parameters: { layout: 'padded', docs: { description: { component: 'Choose a shape or shadow to copy its CSS variable.' } } },
  title: 'Foundations/Radius and elevation',
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Radius: Story = { render: () => <Specimen><Radii /></Specimen> }
export const Elevation: Story = { render: () => <Specimen><Shadows /></Specimen> }
