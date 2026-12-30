import type { AgentId } from '../../../../shared/index.ts'
import { toast } from '../../design-system/index.ts'
import { AGENTS, setComputer } from '../agent/computer.ts'
import { beforePick } from '../firstPick/firstPick.ts'

export const pickDefault = (agent: AgentId): void => beforePick(null, () => {
  setComputer({ agent })
  toast(`Legan uses ${AGENTS[agent].label}`)
}, { agent })
