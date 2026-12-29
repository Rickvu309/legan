export type AgentAbility =
  | 'documents'
  | 'chat'
  | 'slideTools'
  | 'outsideText'
  | 'hub'
  | 'lending'
  | 'builds'
  | 'buildCommands'
  | 'buildsWithoutCommands'
  | 'agentTests'
  | 'pictures'
  | 'planShare'
  | 'windows'
  | 'factoryChat'
  | 'botConversation'

export type AgentProtocol = 'anthropic-messages' | 'openai-responses' | 'openai-chat'

export type ListedAgent = {
  name: string
  command: string
  maker: string
  protocol: AgentProtocol
  byChoice: boolean
  can: Record<AgentAbility, boolean>
  oldest: string | null
  oldestOnMac: string | null
  oldestBuilder: string | null
  updateCommand: string | null
  planSignIn: { method: string; label: string }
  models: 'any' | 'reported'
  tokens: 'by_model' | 'in_one_sum' | 'of_one_run'
  toolPrefix: string | null
  picturesAtOnce: number | null
  addressTells: boolean
  needsFingerprint: boolean
  readBeforeStop: boolean
}
