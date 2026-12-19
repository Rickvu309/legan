import { getState } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { toast } from '../../design-system'
import { agentDocument, agentIssue } from './access.js'
import { followUp, startWork } from './sessions.js'
import { deckTarget } from './deckTarget.js'

export const canMakeDeckFrom = (doc, s = getState()) => !!doc && agentDocument(s, doc)

const titleOf = doc => doc.title?.trim() || 'Untitled'

export function makeDeckFrom(doc, { items = [], threads = [] } = {}) {
  const s = getState()
  if (!canMakeDeckFrom(doc, s)) return null
  const prompt = 'Make a deck from ' + titleOf(doc)
  const sources = [doc.id]
  const { issue, session } = deckTarget(doc.id, { items: items.filter(i => agentIssue(s, i)), threads }, s.agentSessions)
  if (session) {
    if (!followUp(session, prompt, { documentId: null, sources })) {
      toast('Legan is still working in this chat. Try again when it stops.', { replaceKey: 'deck-from-report' })
      return null
    }
    navigate('/workbench/' + session)
    return session
  }
  const id = startWork({ issue, prompt, project: issue ? null : doc.project ?? null, sources })
  if (id) navigate('/workbench/' + id)
  return id
}
