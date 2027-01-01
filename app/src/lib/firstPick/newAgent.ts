import type { AgentId } from '../../../../shared/index.ts'
import { isAddress } from '../accounts/accounts.ts'
import { AGENTS, anyAgent } from '../agent/computer.ts'
import { isHubSource } from '../hubs/hubs.ts'
import type { AppState } from '../store.ts'

export type Facts = Pick<AppState, 'agentAccounts' | 'agentRuns' | 'computer' | 'computers' | 'workView'>
export type Entry = Pick<(typeof AGENTS)[AgentId], 'label' | 'maker' | 'byChoice'>
export type Choice = { agent: AgentId; source?: string | null | undefined }

function chosenBefore({ computer, computers, agentRuns, workView }: Facts, agent: string): boolean {
  return computer?.agent === agent
    || computer?.subagents?.agent === agent
    || workView?.runWith?.agent === agent
    || Object.values(computer?.routes ?? {}).some(route => route.agent === agent)
    || !!agentRuns?.some(run => run.agent === agent && computers?.some(({ id }) => id === run.machine))
}

const answersElsewhere = ({ agentAccounts }: Facts, source: Choice['source']): boolean =>
  isHubSource(source) || isAddress(source) || !!agentAccounts?.some(one => one.source === source && one.address?.custom)

export function newAgent(state: Facts, { agent, source }: Choice, entry: Entry = AGENTS[agent]) {
  if (!entry.byChoice || answersElsewhere(state, source) || chosenBefore(state, agent)) return null
  const { label, maker } = entry
  const intro = agent === 'grok' ? `${label} writes documents and works in chats. Work with an attached file or text from someone else needs ${anyAgent('outsideText')}. ` : ''
  return { title: `Use ${label}?`, body: `${intro}Under your own account, ${label} sends ${maker} what you write, the conversation so far, the text that Legan adds, such as documents, issues and project notes, and the files it reads, with their names and pictures. It also sends details about the computer and the conversation, such as the operating system and the path of the work’s folder.`, confirm: `Use ${label}` }
}
