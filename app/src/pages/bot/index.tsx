import { EmptyState, Panel } from '../../design-system/index.ts'
import { available } from '../../lib/available.ts'
import { useStore } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { Bot } from './Bot.tsx'
import { BotSidebar } from './BotSidebar.tsx'
import { InPanel } from './InPanel.tsx'
import { server } from './source.ts'

function BotPage() {
  const allowed = useStore(s => available('conversation', s))
  if (allowed) return <Bot source={server} />
  const title = available('conversation') ? 'Bot is available in your own workspace' : 'Bot works when you’re signed in'
  return <Panel title="Bot"><EmptyState title={title} /></Panel>
}

export const routes = [{ path: '/bot', area: 'home', layout: 'bot', Component: BotPage }]

actions.Conversation = ({ typed, onOff }) => <InPanel source={server} typed={typed} onOff={onOff} />
actions.sidebars['bot'] = BotSidebar
