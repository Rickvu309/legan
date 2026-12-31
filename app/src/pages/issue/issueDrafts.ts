import type { IssueFile, IssueTemplate, NewActivityItem, NewIssueInput, Project } from '../../../../shared/index.ts'
import { dueFields } from '../../lib/issueFields.ts'
import { followed } from '../../lib/rights/rights.ts'
import { update, type AppState } from '../../lib/store.ts'
import { hasInputs, isWords, pastedInto, readTool, stopped, toolOf, valueOf, type ToolDraft } from './office.ts'

type Drafts = AppState['issueDrafts']
export type Draft = Omit<Drafts[string], 'tool'> & { tool?: ToolDraft | null }
type Opened = Partial<Omit<Draft, 'tool' | 'outside' | 'importedPrivate'>> & { team: string; outside?: boolean | undefined; importedPrivate?: boolean | undefined }

const holdsTool = (saved: Drafts[string] | undefined) => !!saved?.tool
const freeSlot = (drafts: Drafts, team: string, taken = holdsTool): string => {
  for (let n = 1; ; n++) {
    const slot = n === 1 ? team : `${team}:${n}`
    if (!taken(drafts[slot])) return slot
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
  const kept = freeSlot(others, form.team, saved => !!saved)
  return { drafts: { ...others, [kept]: form }, slot: kept }
}

export function fromTemplate(form: Draft, { team, subject, body }: IssueTemplate): Draft {
  const title = subject.replace(/\{\{[^}]*\}\}/g, '').replace(/:\s*$/, '').trim()
  return { ...form, ...(team && team !== form.team && { team, project: null }), title, description: body || '', tool: null, filled: true }
}

export type Replaced = { before: Draft; applied: Draft }

export function undone(now: Draft, { before, applied }: Replaced): Draft {
  const typed = (field: 'title' | 'description') => (now[field] === applied[field] || (field === 'title' && now.title === toolOf(now.tool)?.name) ? '' : now[field])
  const own = before.title.trim(), tool = hasInputs(before.tool) ? before.tool : null
  const known = [applied.description, now.description, ...Object.values(tool?.values ?? {})]
  const inputs = Object.entries(now.tool?.values ?? {}).filter(([, value]) => value.trim() && !known.includes(value))
  const files = (now.tool?.files ?? []).filter(file => !tool?.files.some(({ key }) => key === file.key))
  const { filled: _filled, ...remaining } = now
  return {
    ...remaining, ...(before.filled && { filled: true }), ...(now.team === applied.team && now.project === applied.project && { team: before.team, project: before.project }),
    title: own ? before.title : typed('title'),
    description: [before.description, own && typed('title'), typed('description'), ...(tool ? inputs.filter(([id]) => isWords(id)).map(([, value]) => value) : [])].filter(text => text.trim()).join('\n\n'),
    tool: tool ? { ...tool, files: [...tool.files, ...files] } : now.tool && (inputs.length || files.length) ? now.tool : before.tool ?? null,
  }
}

export function asked({ tool, description, outside }: Draft): string {
  const input = pastedInto(tool)
  const text = description.trim()
  return !outside && tool && input && valueOf(tool, input).includes(text) ? '' : text
}

export const inTeam = (form: Draft, team: string, projects: readonly Pick<Project, 'id' | 'team'>[]): Draft =>
  ({ ...form, team, project: projects.find(p => p.id === form.project)?.team === team ? form.project : null })

export const issueOf = (form: Draft, { id, creator, files }: { id: string; creator: string; files: IssueFile[] }): NewIssueInput => ({
  id, team: form.team, title: form.title.trim(), description: asked(form), status: form.status, priority: form.priority,
  assignee: form.assignee, creator, labels: form.labels, project: form.project, ...dueFields(form.due), parent: form.parent, ...followed(), links: form.links,
  ...(form.outside && { outside: true }), ...(form.importedPrivate && { importedPrivate: true }), ...(files.length > 0 && { files }),
})

export const createdLine = (issue: string, who: string): Pick<NewActivityItem, 'issue' | 'kind' | 'who' | 'text'> => ({ issue, kind: 'event', who, text: 'created the issue' })

export function finishForm(slot: string, uploads: { clear: (sent: readonly IssueFile[]) => void }, ready: readonly IssueFile[]): void {
  update(s => ({ issueDrafts: keptForm(s.issueDrafts, slot, null).drafts }))
  uploads.clear(ready)
}
