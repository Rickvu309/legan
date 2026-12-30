import type { AgentStep } from '../../../../../shared/index.ts'

export type StepEvent = { id: string; text: string; at: string; step?: AgentStep | undefined }

export const stepOf = ({ by, agent }: Pick<AgentStep, 'by'> & Partial<AgentStep>): AgentStep | undefined => agent && { by, agent }
