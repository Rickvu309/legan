import { useContext, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { Frame, type FrameProps } from './Frame.tsx'
import { Sidebar, SidebarContext } from '../../layout/Sidebar/Sidebar.tsx'
import { Panel } from '../../layout/Panel/Panel.tsx'
import { EmptyState } from '../../components/feedback/EmptyState/EmptyState.tsx'
import { Icon } from '../../icons/Icon.tsx'

const destinations = [
  { id: 'home', icon: 'railHome', label: 'Home' },
  { id: 'inbox', icon: 'railInbox', label: 'Inbox', unread: true },
  { id: 'reviews', icon: 'railReviews', label: 'Reviews' },
]

interface FrameStoryArgs extends FrameProps {
  showSidebar: boolean
  narrow: boolean
}

const meta = {
  title: 'Templates/Frame',
  component: Frame,
  parameters: { layout: 'fullscreen', docs: { description: { component: 'Persistent navigation around a page. Pass destinations as navigation, a Sidebar as sidebar and a Panel or Collection as children. As in Linear, below 900px the panel fills the window beside the rail (no inset, corners or edge) and a navigation sidebar becomes a drawer opened from a 28px button in the panel header.' } } },
  args: { showSidebar: true, narrow: false },
  argTypes: {
    showSidebar: { control: 'boolean', table: { category: 'Example' } },
    narrow: { control: 'boolean', description: 'Shows the frame 860px wide, under Linear\'s 900px breakpoint.', table: { category: 'Example' } },
    navigation: { control: false, table: { type: { summary: 'Rail props' } } },
    sidebar: { control: false, description: 'Navigation slot. Supply a unique Sidebar id to persist width and visibility.' },
    children: { control: false, description: 'The current page.' },
  },
  render: function Example({ showSidebar, narrow }) {
    const [area, setArea] = useState('home')
    const [section, setSection] = useState('Issues')
    const name = destinations.find(item => item.id === area)!.label
    const title = area === 'home' && showSidebar ? section : name
    const sidebar = showSidebar && area === 'home' && (
      <Sidebar id="frame-story" label="Home" navigation>
        <div className="side-head"><span className="side-title">Home</span></div>
        {['Issues', 'Projects', 'Documents'].map(item => (
          <button key={item} type="button" className="nav-item" aria-current={section === item ? 'page' : undefined}
            onClick={() => setSection(item)}><Icon name={item.toLowerCase()} />{item}</button>
        ))}
      </Sidebar>
    )
    return (
      <Frame style={{ height: 'min(100dvh, 640px)', maxWidth: narrow ? 860 : undefined }} navigation={{ current: area, items: destinations, onNavigate: setArea }} sidebar={sidebar}>
        <Panel title={title}><EmptyState title={'No items in ' + title} /></Panel>
      </Frame>
    )
  },
} satisfies Meta<FrameStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const RailOnly: Story = { args: { showSidebar: false } }
export const Narrow: Story = {
  args: { narrow: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const trigger = await c.findByRole('button', { name: 'Expand navigation sidebar' })
    await expect(getComputedStyle(c.getByRole('main')).borderRadius).toBe('0px')
    await userEvent.click(trigger)
    const drawer = await screen.findByRole('dialog', { name: 'Home' })
    await expect(drawer).toHaveAttribute('aria-modal', 'true')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(trigger).toHaveFocus())
    await userEvent.click(trigger)
    const nav = within(await screen.findByRole('dialog', { name: 'Home' }))
    await userEvent.click(nav.getByRole('button', { name: 'Documents' }))
    await expect(c.getByRole('heading', { name: 'No items in Documents' })).toBeVisible()
    await expect(screen.queryByRole('dialog')).toBeNull()
  },
}
export const ChangeArea: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Inbox' }))
    await expect(c.getByRole('heading', { name: 'No items in Inbox' })).toBeVisible()
    await expect(c.queryByRole('complementary')).toBeNull()
  },
}

const FirstSize = () => {
  const { size } = useContext(SidebarContext)!
  const [first] = useState(size)
  return <Panel title="Size"><p>{'First drawn as ' + first}</p></Panel>
}
export const FirstRender: Story = { render: () => <Frame style={{ height: 320 }}><FirstSize /></Frame> }
export const FirstRenderAt390: Story = {
  render: () => <iframe title="Frame at 390px" src="iframe.html?id=templates-frame--first-render&viewMode=story" style={{ display: 'block', width: 390, height: 340, border: 0 }} />,
  play: async ({ canvasElement }) => {
    const frame = within(canvasElement).getByTitle<HTMLIFrameElement>('Frame at 390px')
    const first = await waitFor(() => within(frame.contentDocument!.body).getByText(/^First drawn as/), { timeout: 8000 })
    await expect(first.textContent, 'a phone never starts from the desktop frame').toBe('First drawn as compact')
  },
}
