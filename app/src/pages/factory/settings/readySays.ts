import type { AgentId } from '../../../../../shared/index.ts'

export const readySays = (agent: AgentId, builds: boolean): string => agent === 'claude' ? builds ? 'Ready for chats and work orders.' : 'Ready for chats.' : builds ? 'Ready for work orders.' : ''
