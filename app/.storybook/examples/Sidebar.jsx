import { useState } from 'react'
import { Button, Frame, Panel, Row, Sidebar, Stack } from '../../src/design-system'

export default function TeamNavigation() {
  const [team, setTeam] = useState('Marketing')
  const issues = { Marketing: 'Approve the brief', Design: 'Check the mobile layout' }
  const nav = (
    <Sidebar id="project-teams" label="Teams">
      <Stack padding={3}>
        {Object.keys(issues).map(name =>
          <Button key={name} kind="ghost" aria-pressed={name === team}
            onClick={() => setTeam(name)}>{name}</Button>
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
