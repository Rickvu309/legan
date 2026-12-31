import type { AgentId, AiKind, SourceRoutes, SourceSetting } from '../../../../shared/index.ts'

export const OWN_MODEL = 'default'

const asSaved = (model: string | null | undefined): string | null => (!model || model === OWN_MODEL ? null : model)

export const settingOf = (account: { agent: AgentId; source: string }, model: string | null | undefined, machine?: string): SourceSetting => ({ agent: account.agent, source: account.source, model: asSaved(model), ...(machine && { machine }) })

export function withRoute(routes: SourceRoutes | undefined, kind: AiKind, setting: SourceSetting | null): SourceRoutes {
  const { [kind]: _, ...others } = routes ?? {}
  return setting ? { ...others, [kind]: setting } : others
}
