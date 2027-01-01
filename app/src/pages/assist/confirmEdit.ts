import type { SourceAnswer } from '../../../../shared/index.ts'
import type { Account } from '../../lib/accounts/accounts.ts'
import { AGENT_NAME } from '../../lib/agent/agentSession.ts'
import { modelShortName } from '../../lib/agent/computer.ts'
import type { Original } from './keptExtras.ts'

type Chosen = NonNullable<SourceAnswer['chosen']>
type Place = { account: Pick<Account, 'called' | 'cost' | 'paid' | 'onPlan'> | undefined; computer: string | undefined }

const UNSEEN = 'Legan can’t see whether it costs money per use'
const named = (model: string | null | undefined): string | null => (model && model !== 'default' ? model : null)

const isSameModel = (asked: string | null, goes: string | null, agent: Original['agent']): boolean =>
  asked === goes || (!!asked && !!goes && modelShortName(asked, agent) !== null && modelShortName(asked, agent) === modelShortName(goes, agent))

function isWhatWasAsked({ pick, agent, model }: Original, chosen: Chosen, goes: string | null): boolean {
  const wantedAgent = pick?.agent ?? agent
  const wantedModel = named(pick?.model ?? model)
  return (!wantedAgent || chosen.agent === wantedAgent) &&
    (!wantedModel || isSameModel(wantedModel, goes, wantedAgent)) &&
    (!pick?.source || (chosen.source === pick.source && (!pick.account || chosen.hubAccount === pick.account))) &&
    (!pick?.machine || chosen.machine === pick.machine)
}

function chargeOf(account: Place['account']): string | null {
  if (!account) return UNSEEN
  if (account.called === 'address') return account.paid ? account.cost : null
  return account.cost ?? (account.called === 'account' && !account.onPlan ? UNSEEN : null)
}

export function asksAgain(asked: Original, sent: Original, chosen: SourceAnswer['chosen'], { account, computer }: Place): string | null {
  if (!chosen) return 'Legan can’t tell yet which account this message goes with. Press Send to send it anyway.'
  const goes = asked.pick?.model && !sent.pick?.model ? null : named(chosen.model)
  const charge = chargeOf(account)
  if (!charge && isWhatWasAsked(asked, chosen, goes)) return null
  const agent = chosen.agent ?? sent.agent
  const ai = [agent && AGENT_NAME[agent], goes && (modelShortName(goes, agent) ?? goes)].filter(Boolean).join(', ')
  const where = `${chosen.label ? ` with ${chosen.label}` : ''}${computer ? ` on ${computer}` : ''}`
  return `This message would now go to ${ai || 'another AI'}${where}.${charge ? ` ${charge}.` : ''} Press Send if that is right.`
}
