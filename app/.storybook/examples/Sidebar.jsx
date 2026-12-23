import { useState } from 'react'
import { Frame, Panel, Row, Sidebar, SidebarItem, Stack } from '../../src/design-system'

export default function TeamNavigation() {
  const [team, setTeam] = useState('Marketing')
  const issues = { Marketing: 'Approve the brief', Design: 'Check the mobile layout' }
  const nav = (
    <Sidebar id="project-teams" label="Teams">
      <Stack padding={3}>
        {Object.keys(issues).map(name =>
          <SidebarItem key={name} icon="teams" current={name === team} count={1} countLabel="open issue"
            onClick={() => setTeam(name)}>{name}</SidebarItem>
        )}
      </Stack>
    </Sidebar>
  )
  return (
    <Frame sidebar={nav}>
      <Panel title={team}><Row title={issues[team]} /></Panel>
    </Frame>
  )
}
