import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { PagerLinks } from './PagerLinks.tsx'

const dark = { globals: { theme: 'dark' } }
const previous = { title: 'Quickstart', href: '#/get-started/quickstart' }
const next = { title: 'How it fits together', href: '#/how-it-works/how-it-fits-together' }

const meta = {
  title: 'Molecules/Navigation/Pager links',
  id: 'components-navigation-pager-links',
  component: PagerLinks,
  args: { previous, next, label: 'More pages' },
  argTypes: {
    previous: { control: 'object', description: 'The page before this one: { title, href }.' },
    next: { control: 'object', description: 'The page after this one: { title, href }.' },
    label: { control: 'text', description: 'Accessible name of the navigation landmark.' },
    className: { table: { disable: true } },
  },
  decorators: [Story => <div style={{ width: 'min(640px, 100%)' }}><Story /></div>],
} satisfies Meta<typeof PagerLinks>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Light: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('navigation', { name: 'More pages' })).toBeInTheDocument()
    await expect(c.getByRole('link', { name: /Previous\s*Quickstart/ })).toHaveAttribute('rel', 'prev')
    await expect(c.getByRole('link', { name: /Next\s*How it fits together/ })).toHaveAttribute('rel', 'next')
  },
}

export const Dark: Story = { ...dark }

export const NextOnly: Story = { args: { previous: undefined } }

export const PreviousOnly: Story = { args: { next: undefined } }

export const LongTitles: Story = {
  args: {
    previous: { title: 'Connect your computer and choose Claude Code, Codex or Grok Build', href: '#/get-started/connect-your-computer' },
    next: { title: 'What runs on your computer and what runs on the server', href: '#/your-computer/what-runs-where' },
  },
}
