import { getState, update } from '../../lib/store.js'
import { createRunner } from './runner.js'
import { transport } from './transport.js'

// The app's runner: tasks live in the store, runs go to the engine picked at startup.
export const runner = createRunner({
  transport,
  read: () => getState().tasks,
  write: fn => update(s => ({ tasks: fn(s.tasks) })),
})
