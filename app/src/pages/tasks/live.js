import { getState, update } from '../../lib/store.js'
import { projectBrief } from './model.js'
import { createRunner } from './runner.js'
import { transport } from './transport.js'

// The app's runner: tasks live in the store, runs go to the engine picked at startup,
// a task in a beta project brings that project's brief, and each agent runs the model chosen in Setup.
export const runner = createRunner({
  transport,
  read: () => getState().tasks,
  write: fn => update(s => ({ tasks: fn(s.tasks) })),
  brief: task => projectBrief(getState().betaProjects.find(p => p.id === task.project)),
  model: agent => getState().betaSetup.computer.models?.[agent],
})
