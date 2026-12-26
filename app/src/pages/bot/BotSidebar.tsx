import { Sidebar, SidebarItem, Text } from '../../design-system/index.ts'
import { productOf } from '../../lib/places/places.ts'
import { useRoute } from '../../lib/router.ts'
import { AccountBar } from '../../shell/AccountBar.tsx'
import { SIDEBARS } from '../../shell/home.ts'
import { addressOf, paneAt } from './pane.ts'
import './bot.css'

const TASK = '/workspace'

export function BotSidebar() {
  const { path, query } = useRoute()
  const pane = path === '/bot' ? paneAt(query) : 'settings'
  return (
    <Sidebar {...SIDEBARS.bot} label="Bot" navigation toggle>
      <div className="side-head"><Text className="side-title" tone="inherit" truncate>Bot</Text></div>
      <nav className="bot-side" aria-label="Bot pages">
        <SidebarItem icon="agent" to={addressOf(null)} current={!pane || pane === 'search'}>Conversation</SidebarItem>
        <SidebarItem icon="railWorkbench" to={addressOf('work')} current={pane === 'work'}>All work</SidebarItem>
        <SidebarItem icon="gear" to={addressOf('settings')} current={pane === 'settings'}>Settings</SidebarItem>
      </nav>
      <SidebarItem icon="openOut" to={TASK}>{productOf(TASK)!.name}</SidebarItem>
      <AccountBar />
    </Sidebar>
  )
}
