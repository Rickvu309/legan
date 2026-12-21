import type { Block, Doc, DocumentTemplate, ParagraphBlock } from '../../../../../shared/index.ts'
import { navigate } from '../../../lib/router.ts'
import { getState, insert, uid, update } from '../../../lib/store.ts'
import type { AppState } from '../../../lib/store.ts'
import { availableTeam } from '../../../lib/teamState.ts'
import { firstRevision, timeNow, todayShort } from './documentDates.ts'
import { createDeck } from './deckModel.ts'
import { documentScope } from './documentState.ts'

type Where = { project?: string | null | undefined; team?: string | null | undefined; workspace?: boolean | undefined }

type Unsaved = Block | Omit<ParagraphBlock, 'id'>

const touch = (): Pick<Doc, 'updated' | 'group' | 'touched' | 'saved'> => ({ updated: todayShort(), group: 'week', touched: Date.now(), saved: timeNow() })
const fresh = (blocks: readonly Unsaved[]): Block[] => blocks.map((b): Block => ({ ...b, id: uid('b'), ...('rows' in b && b.rows ? { rows: b.rows.map(r => [...r]) } : {}) }))

export const templateOf = (doc: Pick<Doc, 'template' | 'kind'> | null | undefined, state: Pick<AppState, 'documentTemplates'> = getState()) => doc?.template && !doc.kind ? state.documentTemplates.find(t => t.id === doc.template) : null
export const templateBlocks = (tpl: Pick<DocumentTemplate, 'blocks'>): Block[] => fresh(tpl.blocks || [{ type: 'p', text: '' }])

export function placement({ project, team, workspace }: Where = {}) {
  const s = getState()
  if (project) {
    const p = s.projects.find(x => x.id === project)
    return { project, team: p?.team, visibility: s.teams.find(t => t.id === p?.team)?.name || 'Restricted', draft: false }
  }
  return documentScope(team ? { team } : workspace ? { scope: 'workspace' } : {}, s.teams.filter(availableTeam), s.settings.features?.documents?.access)
}

const today = (): string => {
  const d = new Date()
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
}

function linkToProject(id: string, project: string | null | undefined): void {
  if (!project) return
  update(s => ({ projects: s.projects.map(p => p.id === project ? { ...p, resources: [...new Set([...(p.resources || []), id])] } : p) }))
}

export function createTemplatedDocument({ template, ...where }: Where & { template: string }): string | null {
  const s = getState()
  const tpl = s.documentTemplates.find(t => t.id === template)
  if (!tpl) return null
  const me = s.session.me
  const id = uid('doc')
  const body = templateBlocks(tpl)
  const fields = Object.fromEntries((tpl.fields || []).map(f => [f.id, f.id === 'date' ? today() : '']))
  insert('documents', {
    id, title: tpl.name, owner: me, pinned: false, template: tpl.id, fields, guidelines: [...(tpl.guidelines || [])],
    ...placement(where), body, ...firstRevision(me, fresh(body)), ...touch(),
  }, true)
  linkToProject(id, where.project)
  return id
}

export function createBlankDocument(where: Where): string {
  const me = getState().session.me
  const id = uid('doc')
  const body: Block[] = [{ id: uid('b'), type: 'p', text: '' }]
  insert('documents', { id, title: 'Untitled', owner: me, pinned: false, ...placement(where), body, ...firstRevision(me, fresh(body)), ...touch() }, true)
  linkToProject(id, where.project)
  return id
}

export function createDeckDocument({ template, ...where }: Where & { template?: string }): string {
  const id = createDeck({ template, place: { ...placement(where), ...touch() } })
  linkToProject(id, where.project)
  return id
}

export const openNew = (id: string | null | undefined) => id && navigate('/document/' + id)
