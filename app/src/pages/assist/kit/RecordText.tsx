import { Fragment, createContext, useContext } from 'react'
import { Icon } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { useStore, type AppState } from '../../../lib/store.ts'
import { useSubagentsHere } from '../../../lib/subagents/subagents.ts'
import { chatNamed, splitChats, withTitles, type NamedChat } from './namedChats.ts'

type Link = { title: string; icon: string; to: string }

export const RecordLinks = createContext<((key: string, state: AppState) => Link | null) | null>(null)

const KEY = /\b((?:REQ|BP|WO|TC|TR|FB|THM)-\d+)\b/

function RecordChip({ id, find }: { id: string; find: (key: string, state: AppState) => Link | null }) {
  const found = useStore(s => JSON.stringify(find(id, s)))
  const link = JSON.parse(found) as Link | null
  if (!link) return id
  return <a className="as-record" href={hrefTo(link.to)} title={`${id} ${link.title}`}><Icon name={link.icon} size={12} /><span>{link.title || id}</span></a>
}

const START = /^\S{0,12}\p{M}*/u

function ChatChip({ name }: { name: string }) {
  const here = useSubagentsHere()
  const found = useStore(s => JSON.stringify(chatNamed(s.agentSessions, name)))
  const chat = JSON.parse(found) as NamedChat | null
  if (!here || !chat) return `@${name}`
  if (chat === 'another') return <span title={`@${name}`}>another chat</span>
  const start = START.exec(chat.title)![0]
  return <a className="as-record is-chat" href={hrefTo(`/work/${chat.id}`)} title={chat.title}><span><span className="as-record-start"><Icon name="asChat" size={12} />{start}</span>{chat.title.slice(start.length)}</span></a>
}

export function useTitledText(): (text: string) => string {
  const here = useSubagentsHere()
  const chats = useStore(s => s.agentSessions)
  return text => (here ? withTitles(text, chats) : text)
}

export function RecordText({ text }: { text: string }) {
  const parts = splitChats(text)
  if (parts.length === 1) return <KeyedText text={text} />
  return parts.map((part, i) => i % 2 ? <ChatChip key={i} name={part} /> : <KeyedText key={i} text={part} />)
}

function KeyedText({ text }: { text: string }) {
  const find = useContext(RecordLinks)
  if (!find || !KEY.test(text)) return text
  return text.split(KEY).map((part, i) => i % 2 ? <RecordChip key={i} id={part} find={find} /> : <Fragment key={i}>{part}</Fragment>)
}

const STEP_ICON: Partial<Record<string, string>> = { mcp__legan__find_records: 'search', mcp__legan__find_chats: 'search', mcp__legan__read_chat: 'asChat', mcp__legan__suggest_text: 'pencil', mcp__legan__suggest_record: 'pencil', mcp__legan__take_back: 'undo' }

export function QuietSteps({ steps, className }: { steps: readonly { id?: string | undefined; tool?: string | null; title: string; status: string; unsaved?: boolean }[]; className: string }) {
  return (
    <ul className={'as-quiet ' + className} aria-label="Steps">
      {steps.map((step, i) => (
        <li key={step.id ?? i} className={step.status === 'error' ? 'is-failed' : undefined}>
          <Icon name={step.status === 'error' ? 'alertCircle' : STEP_ICON[step.tool ?? ''] ?? 'docRow'} size={14} />
          <span className={step.unsaved ? 'as-unsaved' : undefined}><RecordText text={step.title} />{step.status === 'error' && !step.unsaved && ' didn’t work'}{step.status === 'tried' && ', tried'}</span>
        </li>
      ))}
    </ul>
  )
}
