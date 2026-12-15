import { expect, within } from 'storybook/test'
import { Spinner } from './Spinner.jsx'
import { Inline } from '../../primitives/Stack/Stack.jsx'

export default {
  title: 'Components/Feedback/Spinner',
  component: Spinner,
}

export const Playground = {
  render: () => (
    <Inline gap={4}>
      <Spinner size="sm" />
      <Spinner size="md" />
      <Spinner size="lg" tone="accent" />
    </Inline>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getAllByRole('status').length).toBe(3)
  },
}
