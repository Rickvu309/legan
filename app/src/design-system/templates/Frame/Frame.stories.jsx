import { useState } from 'react'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { Frame } from './Frame.jsx'
import { Sidebar } from '../../layout/Sidebar/Sidebar.jsx'
import { Panel } from '../../layout/Panel/Panel.jsx'
import { EmptyState } from '../../components/feedback/EmptyState/EmptyState.jsx'
import { Icon } from '../../icons/Icon.jsx'

const destinations = [
  { id: 'home', icon: 'railHome', label: 'Home' },
  { id: 'inbox', icon: 'railInbox', label: 'Inbox', unread: true },
  { id: 'reviews', icon: 'railReviews', label: 'Reviews' },
]

export default {
  title: 'Templates/Frame',
  component: Frame,
  parameters: { layout: 'fullscreen', docs: { description: { component: 'Persistent navigation around a page. Pass destinations as navigation, a Sidebar as sidebar and a Panel or Collection as children.' } } },
  args: { showSidebar: true, narrow: false },
  argTypes: {
    showSidebar: { control: 'boolean', description: 'Story option for a page with its own navigation.' },
    narrow: { control: 'boolean', description: 'Constrain the example to a 480px frame to try the navigation drawer.' },
    navigation: { control: false, description: 'Rail props including current and items.' },
    sidebar: { control: false, description: 'Navigation slot. Supply a unique Sidebar id to persist width and visibility.' },
    children: { control: false, description: 'The current page.' },
  },
  render: function Example({ showSidebar, narrow }) {
    const [area, setArea] = useState('home')
    const [section, setSection] = useState('Issues')
    const name = destinations.find(item => item.id === area).label
    const title = area === 'home' && showSidebar ? section : name
    const sidebar = showSidebar && area === 'home' && (
      <Sidebar id="frame-story" label="Home">
        <div className="side-head"><span className="side-title">Home</span></div>
        {['Issues', 'Projects', 'Documents'].map(item => (
          <button key={item} type="button" className="nav-item" aria-current={section === item ? 'page' : undefined}
            onClick={() => setSection(item)}><Icon name={item.toLowerCase()} />{item}</button>
        ))}
      </Sidebar>
    )
    return (
      <Frame style={{ height: 'min(100vh, 640px)', maxWidth: narrow ? 480 : undefined }} navigation={{ current: area, items: destinations, onNavigate: setArea }} sidebar={sidebar}>
        <Panel title={title}><EmptyState icon={area === 'home' ? 'home' : 'checkCircle'} title={'No items in ' + title} /></Panel>
      </Frame>
    )
  },
}

export const Playground = {}
export const RailOnly = { args: { showSidebar: false } }
export const Narrow = {
  args: { narrow: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const trigger = await c.findByRole('button', { name: 'Expand navigation sidebar' })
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
export const ChangeArea = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Inbox' }))
    await expect(c.getByRole('heading', { name: 'No items in Inbox' })).toBeVisible()
    await expect(c.queryByRole('complementary')).toBeNull()
  },
}
