// Projects and tasks come from the projects area when it is present, otherwise from docProjects.
import { useStore } from '../../lib/store.js'

const EMPTY = []
export const useProjects = () => useStore(s => s.betaProjects || s.docProjects || EMPTY)
export const useTasks = () => useStore(s => s.betaTasks || EMPTY)

export const projectName = (projects, id) => {
  const p = projects.find(x => x.id === id)
  return p ? p.name || p.title || id : id || ''
}

export function tasksFor(projects, tasks, projectId) {
  const own = tasks.filter(t => (t.project ?? t.projectId) === projectId)
  if (own.length || tasks.length) return own
  return projects.find(p => p.id === projectId)?.tasks || EMPTY
}

export function taskTitle(projects, tasks, id) {
  return tasks.find(t => t.id === id)?.title || projects.flatMap(p => p.tasks || []).find(t => t.id === id)?.title || ''
}

export const taskHref = id => '#/beta/task/' + id
export const projectPath = id => '/beta/project/' + id
