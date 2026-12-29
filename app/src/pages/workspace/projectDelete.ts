import { may } from '../../lib/rights/rights.ts'

type Slice<P, I, U, X, D, R> = { projects: P[]; initiatives: I[]; updates: U[]; issues: X[]; documents: D[]; drafts: Record<string, R>; workspace?: NonNullable<Parameters<typeof may>[2]>['workspace'] }

export function detachProject<
  P extends { id: string },
  I extends { id: string; projects?: string[] | undefined },
  U extends { kind: string; target: string },
  X extends { id: string; project?: string | null | undefined },
  D extends { id: string; project?: string | null | undefined },
  R,
>(state: Slice<P, I, U, X, D, R>, id: string, edits: (document: D) => boolean = () => true) {
  const index = state.projects.findIndex(x => x.id === id)
  const project = state.projects[index]
  if (!project) return null
  const inInitiatives = state.initiatives.filter(i => (i.projects || []).includes(id)).map(i => i.id)
  const updates = state.updates.filter(u => u.kind === 'project' && u.target === id)
  const issues = state.issues.filter(i => i.project === id).map(i => i.id)
  const documents = state.documents.filter(d => d.project === id && edits(d)).map(d => d.id)
  const draft = state.drafts[id]
  const alone = !state.workspace?.isShared
  const both = !state.workspace || may('initiatives', 'change', { workspace: state.workspace })
  const changes = {
    projects: state.projects.filter(x => x.id !== id),
    ...(both && { initiatives: state.initiatives.map(i => inInitiatives.includes(i.id) ? { ...i, projects: (i.projects || []).filter(x => x !== id) } : i) }),
    ...(alone && { updates: state.updates.filter(u => !updates.includes(u)) }),
    issues: state.issues.map(i => i.project === id ? { ...i, project: null } : i),
    documents: state.documents.map(d => documents.includes(d.id) ? { ...d, project: undefined } : d),
    drafts: Object.fromEntries(Object.entries(state.drafts).filter(([key]) => key !== id)),
  }
  const restore = (s: Slice<P, I, U, X, D, R>) => {
    if (s.projects.some(x => x.id === id)) return null
    const projects = [...s.projects]
    projects.splice(Math.min(index, projects.length), 0, project)
    return {
      projects,
      ...(both && { initiatives: s.initiatives.map(i => inInitiatives.includes(i.id) && !(i.projects || []).includes(id) ? { ...i, projects: [...(i.projects || []), id] } : i) }),
      ...(alone && { updates: [...updates, ...s.updates] }),
      issues: s.issues.map(i => issues.includes(i.id) && !i.project ? { ...i, project: id } : i),
      documents: s.documents.map(d => documents.includes(d.id) && !d.project ? { ...d, project: id } : d),
      drafts: draft === undefined ? s.drafts : { ...s.drafts, [id]: draft },
    }
  }
  return { changes, restore }
}
