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
  can: Record<AgentAbility, boolean>
  oldestBuilder: string | null
  models: 'any' | 'reported'
  tokens: 'by_model' | 'in_one_sum'
  addressTells: boolean
  readBeforeStop: boolean
}
