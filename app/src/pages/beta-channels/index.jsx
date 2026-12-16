import './icons.js'
import './channels.css'
import { Overview } from './Overview.jsx'
import { EmailSetup, TelegramSetup } from './Setup.jsx'
import { Message } from './Message.jsx'

const MessagePage = ({ params, query }) => <Message key={params.id} id={params.id} view={query.view} />

export const routes = [
  { path: '/beta/channels', area: 'home', layout: 'home', Component: Overview },
  { path: '/beta/channels/email', area: 'home', layout: 'home', Component: EmailSetup },
  { path: '/beta/channels/telegram', area: 'home', layout: 'home', Component: TelegramSetup },
  { path: '/beta/channels/message/:id', area: 'home', layout: 'home', Component: MessagePage },
]
