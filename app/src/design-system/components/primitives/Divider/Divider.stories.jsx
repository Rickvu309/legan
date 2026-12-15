import { expect, within } from 'storybook/test'
import { Divider } from './Divider.jsx'
import { Stack, Inline } from '../Stack/Stack.jsx'
import { Text } from '../Text/Text.jsx'

export default {
  title: 'Components/Primitives/Divider',
  component: Divider,
}

export const Playground = {
  render: () => (
    <div style={{ width: 320 }}>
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
