import { expect, within } from 'storybook/test'
import { Spinner } from './Spinner.jsx'
import { Inline } from '../../primitives/Stack/Stack.jsx'

export default {
  title: 'Atoms/Feedback/Spinner',
  id: 'components-feedback-spinner',
  component: Spinner,
  args: { size: 'md', tone: 'muted', active: true, delayed: false, label: 'Loading issues' },
  parameters: { docs: { description: { component: 'Show progress when the remaining time is unknown. Turn on delayed to avoid a flash during fast requests.' } } },
  argTypes: {
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'], description: 'Use 12, 16 or 20px, or pass a custom pixel size.' },
    tone: { control: 'inline-radio', options: ['muted', 'accent', 'inherit'] },
    label: { control: 'text', description: 'Name the task for assistive technology.' },
    active: { control: 'boolean', description: 'Visible while the operation is pending.' },
    delayed: { control: 'boolean', description: 'Wait 100ms before showing the spinner and keep it visible for at least 500ms.' },
  },
}

export const Playground = {}
export const Sizes = {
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
