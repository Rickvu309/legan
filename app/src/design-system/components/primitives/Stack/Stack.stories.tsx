import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { Stack, Inline, SPACING } from './Stack.tsx'
import { Badge } from '../../data-display/Badge/Badge.tsx'
import { Text } from '../Text/Text.tsx'

const meta = {
  title: 'Atoms/Primitives/Stack',
  id: 'components-primitives-stack',
  component: Stack,
  parameters: { docs: { description: { component: 'Stack arranges children vertically. Inline uses the same spacing scale horizontally. Use gap between siblings and padding around the whole group.' } } },
  args: { gap: 3, padding: 4, align: 'start', justify: 'start', wrap: false, fullWidth: false },
  argTypes: {
    gap: { control: 'select', options: SPACING, description: 'Space between children, in scale steps.' },
    padding: { control: 'select', options: SPACING, description: 'Space inside the group, in scale steps.' },
    align: { control: 'select', options: ['start', 'center', 'end', 'stretch', 'baseline'] },
    justify: { control: 'select', options: ['start', 'center', 'end', 'between'] },
    wrap: { control: 'boolean' },
    fullWidth: { control: 'boolean' },
    as: { control: 'text', description: 'Semantic element to render, such as section.' },
  },
  decorators: [Story => <div style={{ width: 'min(360px, 80vw)', background: 'var(--raised)', borderRadius: 'var(--r-card)' }}><Story /></div>],
} satisfies Meta<typeof Stack>
export default meta
type Story = StoryObj<typeof meta>

export const Playground: Story = {
  render: args => (
    <Stack {...args}>
      <Text weight="semibold" tone="heading">Foundations</Text>
      <Inline gap={args.gap} wrap>
        <Badge tone="accent">Tokens</Badge>
        <Badge>Atoms</Badge>
        <Badge>Molecules</Badge>
      </Inline>
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByText('Tokens')).toBeInTheDocument()
  },
}

export const Horizontal: Story = {
  args: { gap: 2, align: 'center', justify: 'between', wrap: true },
  render: args => <Inline {...args}>
    <Text tone="heading" weight="medium">Q1 launch</Text>
    <Badge tone="accent">In progress</Badge>
    <Text size="xs" tone="muted">8 issues</Text>
  </Inline>,
}
