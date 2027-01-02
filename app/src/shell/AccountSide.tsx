import type { ReactNode } from 'react'
import { LeganLogo, Sidebar, SidebarItem, Text } from '../design-system/index.ts'
import { useStore } from '../lib/store.ts'
import { AccountBar } from './AccountBar.tsx'
import { actions } from './actions.ts'
import { SIDEBARS } from './home.ts'

function WorkspaceName() {
  const name = useStore(s => s.workspace.name)
  const several = useStore(s => s.workspaces.length > 1)
  if (several) return (
    <SidebarItem className="fac-switch" icon={<LeganLogo size={16} />} aria-haspopup="dialog" aria-label={`Workspace: ${name}. Switch workspace`}
      onClick={() => actions.switchWorkspace?.()}>{name}</SidebarItem>
  )
  return <div className="nav-item fac-switch fac-name"><LeganLogo size={16} /><Text tone="inherit" truncate title={name}>{name}</Text></div>
}

export function AccountSide({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <Sidebar {...SIDEBARS.factory} label={label} navigation toggle>
      <div className="side-head"><WorkspaceName /></div>
      {children}
      <div className="fac-below fac-alone"><AccountBar /></div>
    </Sidebar>
  )
}
