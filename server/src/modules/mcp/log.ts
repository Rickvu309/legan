import type { Platform } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'
import type { Outcome, WriteCall } from './types.ts'

export type ActionLog = {
  once(asked: { grant: Grant; tool: string; requestId: string; given: object }, write: (done: WriteCall['done']) => Promise<Outcome>): Promise<Outcome>
}

export const createActionLog: (platform: Platform) => ActionLog = () => ({
  once: (_asked, write) => write(async () => {}),
})
