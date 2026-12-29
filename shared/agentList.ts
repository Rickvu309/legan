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
  oldest: string
  oldestOnMac: string
  oldestBuilder: string | null
  updateCommand: string
  planSignIn: { method: string; label: string }
  models: 'any' | 'reported'
  tokens: 'by_model' | 'in_one_sum'
  toolPrefix: string | null
  picturesAtOnce: number | null
  addressTells: boolean
  readBeforeStop: boolean
}
