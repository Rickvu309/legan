import { EmptyState, Panel } from '../../design-system/index.ts'
import { available } from '../../lib/available.ts'
import { actions } from '../../shell/actions.ts'
import { Bot } from './Bot.tsx'
import { BotSidebar } from './BotSidebar.tsx'
import { InPanel } from './InPanel.tsx'
import { server } from './source.ts'

const BotPage = ({ query }: { query: Record<string, string> }) => available('conversation') ? <Bot source={server} open={query['open'] === 'settings' ? 'settings' : null} /> : <Panel title="Bot"><EmptyState title="Bot works when you’re signed in" /></Panel>

export const routes = [{ path: '/bot', area: 'home', layout: 'bot', Component: BotPage }]

actions.Conversation = ({ typed, onOff }) => <InPanel source={server} typed={typed} onOff={onOff} />
actions.sidebars['bot'] = BotSidebar
