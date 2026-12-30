import type { Doc } from '../../../../../shared/index.ts'
import { Button } from '../../../design-system/index.ts'
import { api, flushDocument } from '../../../lib/remote/index.ts'
import { useStore } from '../../../lib/store.ts'
import { WebAccess, WebRow } from '../../web-access/WebAccess.tsx'
import { answerAfterSave } from './webAnswer.ts'
import './documentWeb.css'

export function DocumentWeb({ doc, flush, onOpen }: { doc: Doc; flush: () => void; onOpen: (to: string) => void }) {
  const { id, issue } = doc
  const seen = useStore(s => Math.max(0, ...(s.documentVersions ?? []).flatMap(version => (version.document === id ? [version.n] : []))))
  const around = useStore(s => s.projects.find(item => item.id === doc.project))
  const isThere = useStore(s => s.issues.some(item => item.id === issue))
  if (doc.outside !== true && (issue || around?.outside !== true)) return null
  const answer = (allowed: boolean) => answerAfterSave({ flush, save: async () => flushDocument(id), send: () => api().documents.allowWeb(id, allowed, seen) })
  return (
    <div className="ws-web">
      {issue ? (
        <WebRow>
          <span>{isThere ? `Web access for this document is decided on ${issue}` : 'This document’s issue isn’t available, so Legan works without the web'}</span>
          {isThere && <Button kind="ghost" size="sm" onClick={() => onOpen('/issue/' + issue)}>Open {issue}</Button>}
        </WebRow>
      ) : (
        <WebAccess web={doc.web} carried={[doc, around]} says="Legan treats text here as from someone else, so it works without the web" title="Allow the web for this document?"
          until="From the next run on this document, Legan can search the web and open pages. This counts in chats that are only about this document. This ends when Legan or an agent changes the text, or when you restore a version with text from someone else."
          reads={['the text of this document and what you attach to a request', ...(around ? [`if the chat is in ${around.name}: its text and every file and note there that Legan may use, also those from someone else`] : [])]} onAnswer={answer} />
      )}
    </div>
  )
}
