import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { Divider } from './Divider.tsx'
import { Stack, Inline } from '../Stack/Stack.tsx'
import { Text } from '../Text/Text.tsx'

const meta = {
  title: 'Atoms/Primitives/Divider',
  id: 'components-primitives-divider',
  component: Divider,
  args: { orientation: 'horizontal', tone: 'separator', label: '' },
  argTypes: {
    orientation: { control: 'radio', options: ['horizontal', 'vertical'] },
    tone: { control: 'radio', options: ['separator', 'rule'] },
    label: { control: 'text', description: 'Optional centered text for a horizontal divider.' },
  },
  parameters: { docs: { description: { component: 'Separate adjacent groups or place a label between two sections.' } } },
} satisfies Meta<typeof Divider>
export default meta
type Story = StoryObj<typeof meta>

export const Playground: Story = {
  render: args => (
    <div style={{ width: 'min(320px, 80vw)', display: 'flex', justifyContent: 'center', minHeight: 40, alignItems: 'center' }}>
      <Divider {...args} />
    </div>
  ),
}

export const InContext: Story = {
  render: () => (
    <div style={{ width: 'min(320px, 80vw)' }}>
      <Stack gap={3}>
        <Text tone="heading" weight="medium">Section one</Text>
        <Divider />
        <Text tone="muted">Section two</Text>
        <Divider label="or" />
        <Inline gap={3}>
          <Text size="xs">Left</Text>
          <Divider orientation="vertical" />
          <Text size="xs">Right</Text>
        </Inline>
      </Stack>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const rules = c.getAllByRole('separator')
    await expect(rules).toHaveLength(3)
    const labeled = rules[1]!
    await expect(getComputedStyle(labeled).backgroundColor).toBe('rgba(0, 0, 0, 0)')
    for (const side of ['::before', '::after']) {
      const line = getComputedStyle(labeled, side)
      await expect(line.height).toBe('1px')
      await expect(line.backgroundColor).toBe(getComputedStyle(rules[0]!).backgroundColor)
    }
  },
}
