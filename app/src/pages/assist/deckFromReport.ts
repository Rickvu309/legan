import type { Doc } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { getState } from '../../lib/store.ts'
import { navigate } from '../../lib/router.ts'
import { toast } from '../../design-system/index.ts'
import { agentDocument, agentIssue } from './access.ts'
import { followUp, sessionById, startWork } from './sessions.ts'
import { latestRun } from '../../lib/agent/agentSession.ts'
import { deckTarget } from './deckTarget.ts'

type DeckItem = Parameters<typeof agentIssue>[1] & { id: string }

type DeckWork = { items?: DeckItem[]; chat?: { id: string } | null }

export const canMakeDeckFrom = (doc: Doc | null | undefined, s: AppState = getState()): boolean => !!doc && agentDocument(s, doc)

const titleOf = (doc: Doc): string => doc.title?.trim() || 'Untitled'

export function makeDeckFrom(doc: Doc, { items = [], chat = null }: DeckWork = {}): string | null {
  const s = getState()
  if (!canMakeDeckFrom(doc, s)) return null
  const prompt = 'Make a deck from ' + titleOf(doc)
  const sources = [doc.id]
  const { issue, session } = deckTarget({ items: items.filter(i => agentIssue(s, i)), chat }, s.agentSessions)
  if (session) {
    const asked = sessionById(s, session)
    if (!followUp(session, prompt, { documentId: null, sources, past: asked && latestRun(asked)?.id })) {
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
