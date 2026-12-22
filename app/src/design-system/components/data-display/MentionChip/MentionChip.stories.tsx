import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, within } from 'storybook/test'
import { MentionChip, type MentionChipProps } from './MentionChip.tsx'
import { Avatar, Button, Inline, Popover, Stack, Text, copyWithToast, usePerson, usePopover } from '../../../index.ts'

function Mention({ onClick, ...args }: MentionChipProps) {
  const preview = usePopover<HTMLButtonElement>()
  const person = usePerson(args.kind === 'person' ? args.avatarId : undefined)
  const name = args.label || person?.name || args.id
  return <>
    <MentionChip {...args} ref={preview.ref} aria-haspopup="dialog" aria-expanded={preview.open}
      onClick={event => { preview.toggle(); onClick?.(event) }} />
    {preview.open && <Popover anchor={preview.anchor} label={name} onClose={preview.close} width={248}>
      <Stack padding={3} gap={2}>
        <Inline>
          {person && <Avatar person={person} size={28} />}
          <Stack gap={0}>
            <Text weight="medium" tone="heading">{name}</Text>
            <Text size="xs" tone="muted">{person?.title || args.id || args.kind}</Text>
          </Stack>
        </Inline>
        {person?.email && <Button kind="ghost" icon="copy" size="sm" onClick={() => copyWithToast(person.email!, 'Email copied')}>
          {person.email}
        </Button>}
      </Stack>
    </Popover>}
  </>
}

const meta = {
  title: 'Molecules/Data display/Mention chip',
  id: 'components-data-display-mentionchip',
  component: MentionChip,
  render: args => <Mention {...args} />,
  args: { kind: 'person', avatarId: 'ln', label: 'Lan Nguyễn', onClick: fn() },
  argTypes: {
    kind: { control: 'inline-radio', options: ['person', 'issue', 'project', 'document'], description: 'What is mentioned.' },
    label: { control: 'text', description: "The name or title. For a person it defaults to the person's name." },
    id: { control: 'text', description: 'Issue id, like ADV-1. Shown before the title.' },
    avatarId: { control: 'text', description: 'Person id from the store (ln, mv, hp, tn, legan). Without it the chip shows @.' },
    onClick: { description: 'Makes the chip a button, for opening what it names.' },
    className: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: "Linear's inline mention pill (.35em radius). Flows inside prose without changing the line height." } } },
} satisfies Meta<typeof MentionChip>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: /Lan Nguyễn/ }))
    await expect(args.onClick).toHaveBeenCalled()
    const card = await screen.findByRole('dialog', { name: 'Lan Nguyễn' })
    await expect(card).toHaveTextContent('Senior associate')
    await expect(within(card).getByRole('button')).toHaveTextContent('lan@kestrel.example')
    await userEvent.keyboard('{Escape}')
  },
}

export const InlineProse: Story = {
  render: () => (
    <p style={{ maxWidth: 440, fontSize: 14, lineHeight: '22px', color: 'var(--body)' }}>
      <Mention avatarId="ln" kind="person" label="Lan Nguyễn" /> asked for a final read of{' '}
      <Mention kind="issue" id="ADV-1" label="Tax alert email" /> before Friday.
      {' '}Check the subject line against <Mention kind="document" label="Brand voice" />.
    </p>
  ),
}
