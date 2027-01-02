import type { AgentStep } from '../../../../shared/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Actor } from './actor.ts'

export const stepOf = (records: Pick<WorkspaceHandle, 'signatureOf'>, { person, agent }: Actor): AgentStep | undefined =>
  agent && { by: person, agent: records.signatureOf(agent) }
