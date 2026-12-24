import { EmptyState, Panel } from '../../design-system/index.ts'
import { available } from '../../lib/available.ts'
import { Bot } from './Bot.tsx'
import { server } from './source.ts'

const BotPage = () => available('conversation') ? <Bot source={server} /> : <Panel title="Bot"><EmptyState title="Bot works when you’re signed in" /></Panel>

export const routes = [{ path: '/bot', area: 'home', layout: 'home', Component: BotPage }]
