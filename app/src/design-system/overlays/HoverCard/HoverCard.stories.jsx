import { expect, userEvent, waitFor, within } from 'storybook/test'
import { HoverCard } from './HoverCard.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'
import { Stack, Inline } from '../../components/primitives/Stack/Stack.jsx'
import { Text } from '../../components/primitives/Text/Text.jsx'
import { StatusIcon } from '../../components/data-display/Status/Status.jsx'
import { Badge } from '../../components/data-display/Badge/Badge.jsx'

export default {
  title: 'Overlays/HoverCard',
  component: HoverCard,
}

export const Playground = {
  render: () => (
    <HoverCard
      openDelay={60}
      content={
        <Stack gap={2}>
          <Inline gap={2}>
            <StatusIcon status="in-review" />
            <Text size="xs" mono tone="muted">MKT-1</Text>
            <Badge size="sm" tone="accent">In Review</Badge>
          </Inline>
          <Text size="sm" weight="medium" tone="heading">Draft the Q1 launch email</Text>
          <Text size="xs" tone="muted">Announce the Q1 launch to 248 active customers on Jan 15.</Text>
        </Stack>
      }
    >
      <Button kind="secondary">Hover or focus MKT-1</Button>
    </HoverCard>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const btn = c.getByRole('button', { name: 'Hover or focus MKT-1' })
    await userEvent.hover(btn)
    await waitFor(() => expect(within(document.body).getByText('Draft the Q1 launch email')).toBeInTheDocument())
  },
}
