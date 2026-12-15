// Lists, team pages and inspectors use the same live issue totals.
// Canceled issues remain in the list but no longer contribute to progress.
export function projectsWithProgress(projects, issues) {
  const byId = new Map(projects.map(project => [project.id, {
    ...project, issues: 0, counts: { done: 0, active: 0, todo: 0 },
  }]))
  for (const issue of issues) {
    const project = byId.get(issue.project)
    if (!project) continue
    project.issues++
    if (issue.status === 'canceled') continue
    if (issue.status === 'done') project.counts.done++
    else if (issue.status === 'in-progress' || issue.status === 'in-review') project.counts.active++
    else project.counts.todo++
  }
  return Array.from(byId.values(), project => ({ ...project, progress: pctOf(project.counts) }))
}

export function pctOf(counts) {
  if (!counts) return 0
  const { done, active, todo } = counts
  const total = done + active + todo
  return total ? Math.round(done / total * 100) : 0
}
