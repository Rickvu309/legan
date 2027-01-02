import { useState, type ReactNode } from 'react'
import { Collapse, Sidebar, SidebarItem, SidebarSection, Text } from '../../design-system/index.ts'
import { productOf } from '../../lib/places/places.ts'
import { useRoute } from '../../lib/router.ts'
import { isSharedComputer } from '../../lib/agent/computer.ts'
import { useStore } from '../../lib/store.ts'
import type { Computer } from '../../../../shared/index.ts'
import { useTimePassed } from '../../lib/timePassed/useTimePassed.ts'
import { AccountBar } from '../../shell/AccountBar.tsx'
import { actions } from '../../shell/actions.ts'
import { SIDEBARS } from '../../shell/home.ts'
import { hubView, usedRows } from './hubFacts.ts'
import { State } from './hubParts.tsx'
import { useIsJoined, useMyComputers, useMyHubUses, useMyHubs, useMySetup } from './mine.ts'
import { HUB_SETUP, MODELS, ROUTER, computerPath, hubPath, usedHubPath } from './moved.ts'
import './sidebar.css'

const NONE: Computer[] = []

const TASK = '/workspace'

function Group({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  return (
    <>
      <SidebarSection open={open} onToggle={() => setOpen(!open)}>{title}</SidebarSection>
      <Collapse open={open}>{children}</Collapse>
    </>
  )
}

export function RouterSidebar() {
  const { path } = useRoute()
  const computers = useMyComputers()
  const all = useStore(s => s.computers ?? NONE)
  const asked = all.filter(computer => computer.may?.answer && computer.shareRequest)
  const shared = all.filter(isSharedComputer)
  const hubs = useMyHubs()
  const joined = useIsJoined()
  const settingUp = path.startsWith(HUB_SETUP) && !hubs.length && !joined
  const uses = useMyHubUses()
  const setup = useMySetup()
  const now = useTimePassed(uses.map(use => use.limited?.until))
  const { ComputerState } = actions
  const link = (to: string, icon: string, name: string, state?: ReactNode, detail?: string, className = '') => (
    <SidebarItem className={className} key={to} to={to} icon={icon} current={path === to} detail={detail} end={state && <>{' '}{state}</>}>{name}</SidebarItem>
  )
  return (
    <Sidebar {...SIDEBARS.router} label="Router" navigation toggle className="router-side">
      <div className="side-head"><Text className="side-title" tone="inherit" truncate>Router</Text></div>
      <SidebarItem className="router-search" icon="railSearch" keys="Mod K" onClick={() => actions.commandMenu?.()}>Search</SidebarItem>
      <nav className="router-rows scroll-fade" aria-label="Router">
        {link(ROUTER, 'railHome', 'Home')}
        {(hubs.length + uses.length > 0 || setup || settingUp) && (
          <Group title="Hub">
            {setup ? link(hubPath(setup), 'connection', 'Continue setup') : settingUp && link(HUB_SETUP, 'connection', 'Set up a hub')}
            {hubs.map(hub => {
              const { id, name, tone, label } = hubView(hub, computers)
              return link(hubPath(id), 'connection', `Hub on ${name}`, <State tone={tone} label={label} />)
            })}
            {usedRows(uses, computers, now).map(({ machine, title, by, tone, label }) => link(usedHubPath(machine), 'connection', title, <State tone={tone} label={label} />, by === null ? undefined : `for ${by}`))}
          </Group>
        )}
        <Group title="My computers">
          {computers.map(computer => link(computerPath(computer.id), 'computer', String(computer.name), ComputerState && <ComputerState computer={computer} />))}
          <SidebarItem icon="computerAdd" onClick={() => actions.addComputer?.()}>Add computer</SidebarItem>
        </Group>
        {asked.length + shared.length > 0 && (
          <Group title="Shared computers">
            {asked.map(computer => link(computerPath(computer.id), 'clock', String(computer.name), <State tone="pending" label="Request" />))}
            {shared.map(computer => link(computerPath(computer.id), 'computer', String(computer.name), ComputerState && <ComputerState computer={computer} />, undefined, 'router-shared'))}
          </Group>
        )}
        <div className="router-models">{link(MODELS, 'gear', 'Models and permissions')}</div>
      </nav>
      <div className="router-below">
        <SidebarItem icon="openOut" to={TASK}>{productOf(TASK)!.name}</SidebarItem>
        <AccountBar />
      </div>
    </Sidebar>
  )
}
