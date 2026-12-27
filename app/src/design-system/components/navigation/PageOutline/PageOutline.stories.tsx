import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { PageOutline, type PageOutlineItem } from './PageOutline.tsx'

const dark = { globals: { theme: 'dark' } }

const ITEMS: PageOutlineItem[] = [
  { id: 'before-you-start', text: 'Before you start', depth: 2 },
  { id: 'install-the-runner', text: 'Install the runner', depth: 2 },
  { id: 'on-macos', text: 'On macOS', depth: 3 },
  { id: 'on-windows', text: 'On Windows', depth: 3 },
  { id: 'sign-in', text: 'Sign in', depth: 2 },
  { id: 'troubleshooting', text: 'Troubleshooting', depth: 2 },
]

const meta = {
  title: 'Molecules/Navigation/Page outline',
  id: 'components-navigation-page-outline',
  component: PageOutline,
  args: { items: ITEMS, label: 'On this page', active: 'install-the-runner' },
  argTypes: {
    items: { control: 'object', description: 'The page headings: { id, text, depth }. Depth 2 and 3 show; 3 is indented.' },
    label: { control: 'text', description: 'Heading above the list and the name of the landmark.' },
    active: { control: 'select', options: ITEMS.map(item => item.id), description: 'The section to mark before the reader scrolls.' },
    className: { table: { disable: true } },
  },
  decorators: [Story => <div style={{ width: 220 }}><Story /></div>],
} satisfies Meta<typeof PageOutline>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Light: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('navigation', { name: 'On this page' })).toBeInTheDocument()
    await expect(c.getByRole('link', { name: 'Install the runner' })).toHaveAttribute('aria-current', 'location')
    await userEvent.click(c.getByRole('link', { name: 'Sign in' }))
    await waitFor(() => expect(c.getByRole('link', { name: 'Sign in' })).toHaveAttribute('aria-current', 'location'))
  },
}

export const Dark: Story = { ...dark }

const ScrollPage = () => (
  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 220px', gap: 48, width: 'min(860px, 100%)' }}>
    <article style={{ font: 'var(--type-reading)', color: 'var(--body)' }}>
      {ITEMS.map(item => {
        const Heading = item.depth === 2 ? 'h2' : 'h3'
        return (
          <section key={item.id} style={{ minHeight: 420 }}>
            <Heading id={item.id} style={{ color: 'var(--heading)', scrollMarginTop: 24 }}>{item.text}</Heading>
            <p>Scroll the page. The outline marks the section you are reading.</p>
          </section>
        )
      })}
    </article>
    <div style={{ position: 'sticky', top: 24, alignSelf: 'start' }}>
      <PageOutline items={ITEMS} />
    </div>
  </div>
)

export const WhileScrolling: Story = {
  decorators: [Story => <Story />],
  render: () => <ScrollPage />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const current = (name: string) => waitFor(() => expect(c.getByRole('link', { name })).toHaveAttribute('aria-current', 'location'))
    await current('Before you start')
    window.scrollTo(0, document.documentElement.scrollHeight)
    await current('Troubleshooting')
    window.scrollTo(0, 0)
    await current('Before you start')
  },
}
