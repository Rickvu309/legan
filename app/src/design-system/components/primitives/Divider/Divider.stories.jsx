import { expect, within } from 'storybook/test'
import { Divider } from './Divider.jsx'
import { Stack, Inline } from '../Stack/Stack.jsx'
import { Text } from '../Text/Text.jsx'

export default {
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
}

export const Playground = {
  render: args => (
    <div style={{ width: 'min(320px, 80vw)', display: 'flex', justifyContent: 'center', minHeight: 40, alignItems: 'center' }}>
      <Divider {...args} />
    </div>
  ),
}

export const InContext = {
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
    await expect(c.getAllByRole('separator').length).toBe(3)
  },
}
