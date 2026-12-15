import { useState } from 'react'
import { Icon } from '../../icons/Icon.jsx'
import { Collapse } from '../../components/disclosure/Collapse/Collapse.jsx'
import { Frame } from '../../templates/Frame/Frame.jsx'
import { Panel } from '../Panel/Panel.jsx'
import { Sidebar } from './Sidebar.jsx'

export default {
  title: 'Organisms/Layout/Sidebar',
  id: 'layout-sidebar',
  component: Sidebar,
  parameters: { layout: 'fullscreen', docs: { description: { component: 'Resizable, hideable sidebar: drag the right edge (180 to 360px); drag past the minimum and let go to hide it, or press [. While hidden, the Panel header shows a toggle: hover to peek, click to dock. Arrow keys on the focused edge, double-click to reset. Width and hidden state are remembered per id. Items are 28px, 1px apart; section heads hover full width and their caret only darkens.' } } },
}

const NAV = [['home', 'Home'], ['initiatives', 'Initiatives'], ['projects', 'Projects'], ['views', 'Views'], ['automations', 'Automations']]

function SidebarDemo() {
  const [current, setCurrent] = useState('projects')
  const [open, setOpen] = useState(true)
  return (
    <Frame style={{ height: 420 }}>
      <Sidebar id="story" label="Home">
        <div className="side-head"><span className="side-title">Home</span></div>
        <button className="nav-item" aria-current={current === 'issues' ? 'page' : undefined} onClick={() => setCurrent('issues')}><Icon name="issues" />Issues</button>
        <button className="side-section" aria-expanded={open} onClick={() => setOpen(o => !o)}>Workspace <Icon name="caretDown" className={'chev' + (open ? '' : ' shut')} /></button>
        <Collapse open={open}>{NAV.map(([id, label]) => <button key={id} className="nav-item" aria-current={current === id ? 'page' : undefined} onClick={() => setCurrent(id)}><Icon name={id} />{label}</button>)}</Collapse>
      </Sidebar>
      <Panel title={current === 'issues' ? 'Issues' : NAV.find(item => item[0] === current)?.[1]} />
    </Frame>
  )
}

export const Playground = { render: SidebarDemo }
export const Navigation = { render: SidebarDemo }
