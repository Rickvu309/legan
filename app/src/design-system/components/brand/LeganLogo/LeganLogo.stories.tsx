import type { Meta, StoryObj } from '@storybook/react-vite'
import { LeganLogo } from './LeganLogo.tsx'

const meta = {
  title: 'Atoms/Brand/Legan logo',
  id: 'components-brand-legan-logo',
  component: LeganLogo,
  args: { size: 40 },
  argTypes: { size: { control: { type: 'range', min: 14, max: 96, step: 2 }, description: 'Width and height in pixels.' }, color: { control: false, description: 'The mark token follows the current theme.' } },
  parameters: { docs: { description: { component: 'The Legan mark is the landing page’s pine in light and a lighter pine in dark.' } } },
} satisfies Meta<typeof LeganLogo>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const Mark: Story = { render: () => <div className="inl" style={{ gap: 'var(--space-4)', alignItems: 'center' }}>{[16, 24, 40, 64].map(size => <LeganLogo key={size} size={size} />)}</div> }
