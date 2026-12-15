import { useState } from 'react'
import { Frame, Panel, Row } from '../../src/design-system'

export default function Workspace() {
  const [current, setCurrent] = useState('projects')
  const items = [
    { id: 'projects', label: 'Projects', icon: 'railHome' },
    { id: 'inbox', label: 'Inbox', icon: 'railInbox' },
  ]
  const projects = current === 'projects'
  return (
    <Frame navigation={{ items, current, onNavigate: setCurrent }}>
      <Panel title={projects ? 'Projects' : 'Inbox'}>
        <Row title={projects ? 'Q1 launch' : 'Lan shared a project update'} />
      </Panel>
    </Frame>
  )
}
