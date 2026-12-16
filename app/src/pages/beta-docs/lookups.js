// Projects come from the beta Projects area and tasks from the Tasks area.
import { useStore } from '../../lib/store.js'

export const useProjects = () => useStore(s => s.betaProjects)
export const useTasks = () => useStore(s => s.tasks)

export const projectName = (projects, id) => projects.find(p => p.id === id)?.name ?? ''
// The tasks a document in this project can link. A document in no project links tasks in no project.
export const tasksFor = (tasks, projectId) => tasks.filter(t => (t.project || null) === (projectId || null))
export const taskTitle = (tasks, id) => tasks.find(t => t.id === id)?.title ?? ''

export const taskHref = id => '#/beta/task/' + id
export const projectPath = id => '/beta/project/' + id
