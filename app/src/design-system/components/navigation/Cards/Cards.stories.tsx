import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { Card, Cards } from './Cards.tsx'

const dark = { globals: { theme: 'dark' } }

const FIRST = { title: 'Quickstart', href: '#/get-started/quickstart', icon: 'book', text: 'Send your first request and get a document back.' }

const CARDS = [
  FIRST,
  { title: 'Connect your computer', href: '#/get-started/connect-your-computer', icon: 'computer', text: 'Run Claude Code, Codex or Grok Build on your own machine.' },
  { title: 'Work', href: '#/product/work', icon: 'issues', text: 'Every request you send, in one list.' },
  { title: 'Email', href: '#/channels/email', icon: 'mail', text: 'Send work to Legan from your inbox.' },
]

const meta = {
  title: 'Molecules/Navigation/Cards',
  id: 'components-navigation-cards',
  component: Card,
  args: { title: FIRST.title, href: FIRST.href, icon: FIRST.icon, children: FIRST.text },
  argTypes: {
    title: { control: 'text', description: 'The page the card links to.' },
    href: { control: 'text', description: 'Where the card goes. The whole card is the link.' },
    icon: { control: 'text', description: 'A shared icon name. Leave it out for a text-only card.' },
    external: { control: 'boolean', description: 'For a link that leaves the site: it opens in a new tab and says so.' },
    children: { control: 'text', description: 'One line about the page.' },
    className: { table: { disable: true } },
  },
  render: args => (
    <Cards>
      <Card {...args} />
      {CARDS.slice(1).map(c => <Card key={c.title} title={c.title} href={c.href} icon={c.icon}>{c.text}</Card>)}
    </Cards>
  ),
  decorators: [Story => <div style={{ width: 'min(720px, 100%)' }}><Story /></div>],
} satisfies Meta<typeof Card>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Light: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getAllByRole('link')).toHaveLength(4)
    await expect(c.getByRole('link', { name: /Quickstart/ })).toHaveAttribute('href', FIRST.href)
  },
}

export const Dark: Story = { ...dark }

export const WithoutIcons: Story = {
  render: () => <Cards>{CARDS.map(c => <Card key={c.title} title={c.title} href={c.href}>{c.text}</Card>)}</Cards>,
}

export const LeavesTheSite: Story = {
  args: { title: 'Privacy', href: 'https://example.com/privacy', icon: 'shield', external: true, children: 'What is stored, and how long it stays.' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const out = c.getByRole('link', { name: /^Privacy \(opens in a new tab\)/ })
    await expect(out).toHaveAttribute('target', '_blank')
    await expect(out).toHaveAttribute('rel', 'noreferrer')
    await expect(c.getByRole('link', { name: /Email/ })).not.toHaveAttribute('target')
  },
}
