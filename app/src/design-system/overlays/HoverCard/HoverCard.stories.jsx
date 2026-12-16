import { expect, userEvent, waitFor, within } from 'storybook/test'
import { HoverCard } from './HoverCard.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'
import { Stack, Inline } from '../../components/primitives/Stack/Stack.jsx'
import { Text } from '../../components/primitives/Text/Text.jsx'
import { StatusIcon } from '../../components/data-display/Status/Status.jsx'
import { Badge } from '../../components/data-display/Badge/Badge.jsx'

export default {
  title: 'Molecules/Overlays/Hover card',
  id: 'overlays-hovercard',
  component: HoverCard,
  parameters: { docs: { description: { component: 'Preview a record on hover or keyboard focus (a click does not open it). Escape dismisses the description. Use Popover when a preview needs interactive controls.' } } },
  args: { side: 'bottom', align: 'start', gap: 6, width: 280, openDelay: 60, closeDelay: 120, disabled: false },
  argTypes: {
    side: { control: 'select', options: ['bottom', 'top', 'right'] },
    align: { control: 'select', options: ['start', 'end'] },
    width: { control: { type: 'range', min: 200, max: 440, step: 20 } },
    openDelay: { control: { type: 'number', min: 0, max: 800, step: 20 } },
    closeDelay: { control: { type: 'number', min: 0, max: 800, step: 20 } },
  },
}

export const Playground = {
  render: args => (
    <HoverCard {...args}
      content={
        <Stack gap={2}>
          <Inline gap={2}>
            <StatusIcon status="in-review" />
            <Text variant="card-id" tone="muted">MKT-1</Text>
            <Badge size="sm" tone="neutral">In review</Badge>
          </Inline>
          <Text size="sm" weight="medium" tone="heading">Draft the Q1 launch email</Text>
          <Text size="xs" tone="muted">Announce the Q1 launch to 248 active customers on Jan 15.</Text>
        </Stack>
      }
    >
      <Button href="./?path=/story/pages--issue" target="_top">MKT-1</Button>
    </HoverCard>
  ),
}

export const Dismiss = {
  render: Playground.render,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const btn = c.getByRole('link', { name: 'MKT-1' })
    await userEvent.hover(btn)
    const body = within(document.body)
    await expect(await body.findByRole('tooltip')).toHaveTextContent('Draft the Q1 launch email')
    await userEvent.unhover(btn)
    await waitFor(() => expect(body.queryByRole('tooltip')).not.toBeInTheDocument())
    await userEvent.tab()
    await expect(btn).toHaveFocus()
    await waitFor(() => expect(btn).toHaveAccessibleDescription(/Draft the Q1 launch email/))
    await userEvent.keyboard('{Escape}')
    await expect(btn).toHaveFocus()
    await expect(btn).not.toHaveAttribute('aria-describedby')
    await expect(body.queryByRole('tooltip')).not.toBeInTheDocument()
  },
}
