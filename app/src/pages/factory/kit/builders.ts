import { AGENT_IDS, mayPick, nameOf } from '../../../lib/agent/agentList.ts'

const either = new Intl.ListFormat('en-GB', { type: 'disjunction' })

export const builders = (): string => either.format(AGENT_IDS.filter(id => mayPick(id, 'builds')).map(nameOf))
