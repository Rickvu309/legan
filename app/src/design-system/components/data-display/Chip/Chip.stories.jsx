import { useState } from 'react'
import { expect, userEvent, within } from 'storybook/test'
import { Inline, Stack, Text } from '../../../index.js'
import { Chip, LabelChip } from './Chip.jsx'

function FilterChip(args) {
  const [pressed, set] = useState(false)
  if (args.as !== 'button') return <Chip {...args} />
  return (
    <Stack align="start" gap={3}>
      <Chip {...args} aria-pressed={pressed} onClick={() => set(!pressed)} />
      <Text>Draft the launch email</Text>
      {!pressed && <Text>Review the webinar outline</Text>}
    </Stack>
  )
}

export default {
  title: 'Atoms/Data display/Chip',
  id: 'components-data-display-chip',
  component: Chip,
  render: args => <FilterChip {...args} />,
  args: { children: 'Email', dot: '#43987C' },
  argTypes: { dot: { control: 'color' }, icon: { control: 'text' }, as: { control: 'inline-radio', options: ['span', 'button'] } },
}

export const Playground = {}
export const WithIcon = { args: { icon: 'draftDoc', dot: undefined, children: 'Draft' } }
export const Clickable = {
  args: { as: 'button', icon: 'project', dot: undefined, children: 'Q1 launch' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const chip = c.getByRole('button', { name: 'Q1 launch' })
    await userEvent.click(chip)
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    await expect(c.queryByText('Review the webinar outline')).toBeNull()
    await userEvent.keyboard(' ')
    await expect(c.getByText('Review the webinar outline')).toBeVisible()
  },
}
export const Labels = { render: () => <Inline wrap><LabelChip id="email" /><LabelChip id="audience" /><LabelChip id="invoice" /></Inline> }
