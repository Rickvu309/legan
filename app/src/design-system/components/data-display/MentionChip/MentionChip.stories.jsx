import { expect, fn, userEvent, within } from 'storybook/test'
import { MentionChip } from './MentionChip.jsx'

export default {
  title: 'Molecules/Data display/Mention chip',
  id: 'components-data-display-mentionchip',
  component: MentionChip,
  args: { kind: 'person', avatarId: 'ln', label: 'Lan Nguyen', onClick: fn() },
  argTypes: {
    kind: { control: 'inline-radio', options: ['person', 'issue', 'project', 'document'], description: 'What is mentioned.' },
    label: { control: 'text', description: "The name or title. For a person it defaults to the person's name." },
    id: { control: 'text', description: 'Issue id, like MKT-1. Shown before the title.' },
    avatarId: { control: 'text', description: 'Person id from the store (ln, mv, hp, tn, legan). Without it the chip shows @.' },
    onClick: { description: 'Makes the chip a button, for opening what it names.' },
    className: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: "Linear's inline mention pill (.35em radius). Flows inside prose without changing the line height." } } },
}

export const Playground = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: /Lan Nguyen/ }))
    await expect(args.onClick).toHaveBeenCalled()
  },
}

export const InlineProse = {
  render: () => (
    <p style={{ maxWidth: 520, fontSize: 14, lineHeight: '22px', color: 'var(--body)', fontWeight: 400 }}>
      <MentionChip kind="person" avatarId="ln" label="Lan Nguyen" /> asked <MentionChip kind="person" avatarId="legan" label="Legan" /> to draft the
      announcement for <MentionChip kind="issue" id="MKT-1" label="Send Q1 launch email" />. It belongs to <MentionChip kind="project" label="Q1 launch" /> and
      follows the tone in <MentionChip kind="document" label="Brand voice" />. Loop in <MentionChip kind="person" label="Hai Pham" /> before Jan 15.
    </p>
  ),
}
