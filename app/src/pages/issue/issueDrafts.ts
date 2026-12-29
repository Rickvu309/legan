import type { IssueFile } from '../../../../shared/index.ts'
import { update, type AppState } from '../../lib/store.ts'
import { pastedInto, readTool, stopped, valueOf, type ToolDraft } from './office.ts'

type Drafts = AppState['issueDrafts']
export type Draft = Omit<Drafts[string], 'tool'> & { tool?: ToolDraft | null }
type Opened = Partial<Omit<Draft, 'tool' | 'outside' | 'importedPrivate'>> & { team: string; outside?: boolean | undefined; importedPrivate?: boolean | undefined }

const freeSlot = (drafts: Drafts, team: string): string => {
  for (let n = 1; ; n++) {
    const slot = n === 1 ? team : `${team}:${n}`
    if (!drafts[slot]?.tool) return slot
  }
}
const savedSlot = (drafts: Drafts, team: string): string => (drafts[team] ? team : Object.keys(drafts).find(slot => slot.startsWith(team + ':')) ?? team)

export function startForm(drafts: Drafts | undefined, opts: Opened, chosen: object): { form: Draft; slot: string } {
  const blank: Draft = {
    team: opts.team, status: opts.status || 'backlog', priority: opts.priority || 'none', assignee: opts.assignee ?? null, labels: opts.labels || [],
    project: opts.project ?? null, due: opts.due ?? null, parent: opts.parent ?? null, title: opts.title || '', description: opts.description || '',
    delegate: false, links: [], subs: [], ...(opts.outside && { outside: true }), ...(opts.importedPrivate && { importedPrivate: true }), ...((opts.title || opts.description) && { filled: true }),
  }
  const slot = (blank.title || blank.description ? freeSlot : savedSlot)(drafts ?? {}, opts.team)
  const saved = drafts?.[slot]
  if (!saved) return { form: blank, slot }
  const tool = readTool(saved.tool)
  const given = Object.fromEntries(Object.keys(chosen).filter((k): k is keyof Draft => k in blank).map(k => [k, blank[k]]))
  return { form: { ...blank, ...saved, tool: tool && { ...tool, files: stopped(tool.files, () => undefined) }, ...given }, slot }
}

const hasContent = (f: Draft) => !!(f.tool || f.title.trim() || f.description.trim() || f.links.length || f.subs.some(s => s.trim()))

export const worthKeeping = (form: Draft, files: number): Draft | null => (hasContent(form) || files > 0 ? form : null)

export function keptForm(drafts: Drafts | undefined, slot: string, form: Draft | null): { drafts: Drafts; slot: string } {
  const { [slot]: _mine, ...others } = drafts ?? {}
  if (!form) return { drafts: others, slot }
  const kept = freeSlot(others, form.team)
  return { drafts: { ...others, [kept]: form }, slot: kept }
}

export function asked({ tool, description, outside }: Draft): string {
  const input = pastedInto(tool)
  const text = description.trim()
  return !outside && tool && input && valueOf(tool, input).includes(text) ? '' : text
}

export function finishForm(slot: string, uploads: { clear: (sent: readonly IssueFile[]) => void }, ready: readonly IssueFile[]): void {
  update(s => ({ issueDrafts: keptForm(s.issueDrafts, slot, null).drafts }))
  uploads.clear(ready)
}
