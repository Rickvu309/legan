import type { AgentId } from '../../../../shared/index.ts'
import { beforePick } from '../../lib/firstPick/firstPick.ts'
import { pickedHere } from './pick.ts'

export const beforeBuild = (issue: string, agent: AgentId, save: () => void): void => beforePick(null, () => {
  pickedHere(issue, agent)
  save()
}, { agent })
