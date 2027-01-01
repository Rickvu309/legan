import type { SourcePick, WorkKind } from '../../../../shared/index.ts'
import type { Computer } from '../machines/index.ts'
import { namedModel } from './chosenModel.ts'
import { defaultAgent, settingFor } from './setting.ts'
import { isAddress } from './waits.ts'

type Ran = { agent: string } | null | undefined
type About = { kind: WorkKind; settings: unknown; computers: readonly Pick<Computer, 'agents'>[]; latest: Ran }

export function pickFromPage<P extends SourcePick | null | undefined>(pick: P, { kind, settings, computers, latest }: About): P {
  const model = pick && namedModel(pick)
  if (!pick || !model || pick.usualModel !== undefined || pick.source || latest?.agent === pick.agent) return pick
  const setting = settingFor(kind, settings)
  if (setting.agent !== pick.agent || !isAddress(setting.source)) return pick
  const saved = defaultAgent(settings, setting.agent).model
  const isDefault = saved === null ? computers.some(({ agents }) => agents.some(one => one.id === pick.agent && one.model === model)) : saved === model
  return isDefault ? { ...pick, usualModel: true } : pick
}
