import { fn } from 'storybook/test'
import { Panel, Crumbs } from './Panel.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { Tabs } from '../../components/navigation/Tabs/Tabs.jsx'

export default {
  title: 'Layout/Panel',
  component: Panel,
  parameters: { layout: 'fullscreen', docs: { description: { component: 'The main content card: 44px header, 46px toolbar, scrolling body. Title text sits 18px in; tabs, tools and lists share one 8px edge.' } } },
  decorators: [Story => <div className="app" style={{ height: 420 }}><Story /></div>],
}

const tools = <><Tabs tabs={[{ id: 'all', label: 'All issues' }, { id: 'active', label: 'Active' }]} value="all" onChange={fn()} /><span className="spacer" /><IconButton icon="filter" label="Filter" keys="F" kind="secondary" /><IconButton icon="display" label="Display" kind="secondary" /></>

export const Playground = { args: { title: 'Issues', actions: <Button kind="ghost" icon="plus">New issue</Button>, toolbar: tools, children: null } }
export const WithToolbar = { args: { title: 'Issues', actions: <Button kind="ghost" icon="plus">New issue</Button>, toolbar: tools, children: null } }
export const WithBreadcrumbs = { args: { title: <Crumbs items={[{ label: 'Marketing', to: '/team/mkt' }, { label: 'Issues' }]} />, actions: <Button kind="ghost" icon="plus">New issue</Button>, toolbar: tools } }
