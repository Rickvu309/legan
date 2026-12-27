import { useMemo } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { SidebarItem, Tooltip } from '../../../design-system/index.ts'
import { ago } from '../../../lib/triage.ts'
import { agentPath } from '../frame/paths.ts'
import { useShortList } from '../kit/ShortList.tsx'
import { Mark } from '../home/Mark.tsx'
import type { HomeRow } from '../home/home.ts'
import { useFacts } from '../home/useFacts.ts'
import { agentLists } from './agents.ts'
import { newChat } from './newChat.ts'
import './agents.css'

const SHOWN = 30

export function AgentsAside({ project, current }: { project: Project; current: string | null }) {
  const facts = useFacts(project.id)
  const { waiting, working, recent } = useMemo(() => agentLists(facts), [facts])
  return (
    <nav aria-label="Agents">
      <SidebarItem icon="plus" to={agentPath(project.id)} current={!current} onClick={() => newChat(project.id)}>New chat</SidebarItem>
      <Group title="Needs your answer" rows={waiting} current={current} />
      <Group title="In progress" rows={working} current={current} />
      <Group title="Recent" rows={recent} first={SHOWN} current={current} timed />
    </nav>
  )
}

type GroupProps = { title: string; rows: readonly HomeRow[]; current: string | null; first?: number; timed?: boolean }

function Group({ title, rows, current, first = Infinity, timed = false }: GroupProps) {
  const { shown, more } = useShortList(rows, { first, keep: row => row.id === current })
  if (!rows.length) return null
  return (
    <section className="fac-chats" aria-label={title}>
      <h3>{title}</h3>
      {shown.map(row => (
        <Tooltip key={row.id} label={[row.title, row.step].filter(Boolean).join('. ')} side="right">
          <SidebarItem icon={<Mark mark={row.mark} />} to={row.to} current={row.id === current}
            end={<>{row.step && <span className="sr-only">, {row.step}</span>}{timed && <span className="fac-chat-at">{ago(row.at)}</span>}</>}>{row.title}</SidebarItem>
        </Tooltip>
      ))}
      {more}
    </section>
  )
}
