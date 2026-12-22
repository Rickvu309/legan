import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { DiffView, type DiffHunk } from './DiffView.tsx'

const hunks: DiffHunk[] = [
  {
    header: '@@ -12,7 +12,8 @@ export function launchEmail(audience) {',
    lines: [
      { type: 'context', oldNum: 12, newNum: 12, text: '  const draft = legan.draft({' },
      { type: 'remove', oldNum: 13, text: "    subject: 'Our Tax alert'," },
      { type: 'add', newNum: 13, text: "    subject: 'Meet the new Kestrel Co planner'," },
      { type: 'add', newNum: 14, text: "    preview: 'Out Jan 15 for every customer'," },
      { type: 'context', oldNum: 14, newNum: 15, text: '    audience,' },
      { type: 'context', oldNum: 15, newNum: 16, text: '  })' },
    ],
  },
  {
    header: '@@ -31,4 +32,4 @@ export function schedule(draft) {',
    lines: [
      { type: 'remove', oldNum: 31, text: "  return draft.sendAt('2027-01-14T09:00')" },
      { type: 'add', newNum: 32, text: "  return draft.sendAt('2027-01-15T09:00')" },
      { type: 'context', oldNum: 32, newNum: 33, text: '}' },
    ],
  },
]

const meta = {
  title: 'Organisms/Layout/Diff view',
  id: 'layout-diffview',
  component: DiffView,
  args: { filename: 'campaigns/q1-launch/email.js', status: 'modified', hunks, collapsible: true, defaultOpen: true },
  argTypes: {
    filename: { control: 'text', description: 'Path of the changed file.' },
    status: { control: 'inline-radio', options: ['modified', 'added', 'deleted'], description: 'What happened to the file.' },
    additions: { control: 'number', description: 'Lines added. Defaults to counting the hunks.' },
    deletions: { control: 'number', description: 'Lines removed. Defaults to counting the hunks.' },
    hunks: { control: 'object', description: '[{ header, lines: [{ type: context | add | remove, oldNum, newNum, text }] }]' },
    collapsible: { control: 'boolean', description: 'The file head folds the body.' },
    defaultOpen: { control: 'boolean', description: 'Start unfolded.' },
    className: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: "Linear's unified diff card: file head with +N/-N, a two-number gutter, and soft green and red line tints." } } },
  decorators: [Story => <div style={{ width: 'min(640px, 100%)' }}><Story /></div>],
} satisfies Meta<typeof DiffView>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const AddedFile: Story = {
  args: {
    filename: 'campaigns/q1-launch/audience.sql',
    status: 'added',
    collapsible: false,
    hunks: [{
      header: '@@ -0,0 +1,4 @@',
      lines: [
        { type: 'add', newNum: 1, text: 'select email, first_name' },
        { type: 'add', newNum: 2, text: 'from customers' },
        { type: 'add', newNum: 3, text: "where plan = 'active'" },
        { type: 'add', newNum: 4, text: '  and unsubscribed_at is null;' },
      ],
    }],
  },
}

export const Collapsible: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const head = c.getByRole('button', { name: /email\.js/ })
    await expect(head).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(head)
    await expect(head).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(head)
    await expect(head).toHaveAttribute('aria-expanded', 'true')
  },
}
