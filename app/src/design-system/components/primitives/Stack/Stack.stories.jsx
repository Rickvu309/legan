import { expect, within } from 'storybook/test'
import { Stack, Inline } from './Stack.jsx'
import { Badge } from '../../data-display/Badge/Badge.jsx'
import { Text } from '../Text/Text.jsx'

export default {
  title: 'Components/Primitives/Stack',
  component: Stack,
}

export const Playground = {
  render: () => (
    <Stack gap={3}>
      <Text weight="semibold" tone="heading">Vertical Stack (12px gap)</Text>
      <Inline gap={2}>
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
