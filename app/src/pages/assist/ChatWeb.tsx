import type { AgentSession } from '../../../../shared/index.ts'
import { api } from '../../lib/remote/index.ts'
import { useStore } from '../../lib/store.ts'
import { WebAccess } from '../web-access/WebAccess.tsx'

type Chat = Pick<AgentSession, 'id' | 'issue'> & Partial<Pick<AgentSession, 'document' | 'documents' | 'project' | 'sources' | 'creator' | 'outside' | 'brought' | 'web'>>

export function ChatWeb({ chat }: { chat: Chat }) {
  const me = useStore(s => s.session.me)
  const records = useStore(s => s.agentRuns)
  const issues = useStore(s => s.issues)
  const documents = useStore(s => s.documents)
  const projects = useStore(s => s.projects)
  const runs = (records ?? []).filter(run => run.session === chat.id)
  if (chat.issue || (chat.creator && chat.creator !== me) || runs.some(run => run.work || run.choice?.kind === 'factory_chat')) return null
  const about = documents.find(doc => doc.id === chat.document)
  const around = projects.find(project => project.id === chat.project)
  const ids = new Set([chat.document, ...chat.documents ?? [], ...chat.sources ?? []])
  const carried = [around, ...documents.filter(doc => ids.has(doc.id)), ...issues.filter(issue => ids.has(issue.id)).map(issue => ({ ...issue, outside: issue.outside ?? !!issue.source }))]
  if (!chat.outside && !carried.some(one => one?.outside)) return null
  const place = projects.find(project => project.id === about?.project)
  const isOnlyAbout = !chat.brought && about && !about.issue && (!chat.project || chat.project === about.project) && (about.outside || place?.outside) && runs.every(run => run.document === about.id)
  return (
    <WebAccess web={chat.web} carried={carried} orElse={isOnlyAbout ? { web: about.web, carried: [about, place] } : null}
      says="Legan treats text or files here as from someone else, so it works without the web" title="Allow the web in this chat?"
      until="From your next message here, Legan can search the web and open pages, until something new from someone else arrives in this chat."
      reads={['what is already in this chat, with its files and documents', ...(around ? [`the text of ${around.name} and every file and note of ${around.name} that Legan may use, also those from someone else`] : [])]}
      onAnswer={allowed => api().runs.allowWeb(chat.id, allowed)} />
  )
}
