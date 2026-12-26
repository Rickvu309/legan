import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { Inline, Stack, Text } from '../../../index.ts'
import { Chip, LabelChip, type ChipProps } from './Chip.tsx'

function FilterChip(args: ChipProps) {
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

const meta = {
  title: 'Molecules/Data display/Chip',
  id: 'components-data-display-chip',
  component: Chip,
  render: args => <FilterChip {...args} />,
  args: { children: 'Email', dot: '#43987C' },
  argTypes: { dot: { control: 'color' }, icon: { control: 'text' }, as: { control: 'inline-radio', options: ['span', 'button'] } },
} satisfies Meta<typeof Chip>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const WithIcon: Story = { args: { icon: 'draftDoc', dot: undefined, children: 'Draft' } }
export const Clickable: Story = {
  args: { as: 'button', icon: 'project', dot: undefined, children: 'Tax alert' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const chip = c.getByRole('button', { name: 'Tax alert' })
    await userEvent.click(chip)
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    await expect(c.queryByText('Review the webinar outline')).toBeNull()
    await userEvent.keyboard(' ')
    await expect(c.getByText('Review the webinar outline')).toBeVisible()
  },
}
export const Labels: Story = { render: () => <Inline wrap><LabelChip id="email" /><LabelChip id="audience" /><LabelChip id="invoice" /></Inline> }
