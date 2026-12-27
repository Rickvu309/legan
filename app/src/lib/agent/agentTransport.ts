import type { Engine } from './agentPreview.ts'
import { preview } from './agentPreview.ts'
import { remoteMode } from '../mode.ts'

const notConnected: Engine = {
  start: () => Promise.reject(new Error('Legan can’t run work from the web app yet.')),
  subscribe: () => () => {},
  stop: async () => {},
  files: async () => [],
  readFile: async () => '',
}

export const transport: Engine = { ...(remoteMode() ? notConnected : preview) }
