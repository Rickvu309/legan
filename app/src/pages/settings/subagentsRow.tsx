import type { SourceSetting } from '../../../../shared/index.ts'
import type { Account } from '../../lib/accounts/accounts.ts'
import { choicesFor, isAddress } from '../../lib/accounts/accounts.ts'
import { AGENTS } from '../../lib/agent/computer.ts'
import { beforePick } from '../../lib/firstPick/firstPick.ts'
import { useTime } from '../../lib/presentation.ts'
import { useStore } from '../../lib/store.ts'
import { defaultOf, setSubagents, useSubagentsHere, withDefault } from '../../lib/subagents/subagents.ts'
import { Select, SettingsRow, toast } from '../../design-system/index.ts'
import { fieldPick } from './computers.tsx'
import { ModelChoice } from './modelChoice.tsx'
import { settingOf } from './savedRoutes.ts'
import { DEFAULT } from './workRoutes.ts'

const LABEL = 'Sub-agents'
const UNTIL = 'Until you choose another, the agent chooses.'

function lineOf(source: string | undefined, account: Account | undefined, isOff: boolean): string | null {
  if (!source) return null
  if (!account) return `This ${isAddress(source) ? 'address' : 'account'} is no longer on your computers. ${UNTIL}`
  if (isOff) return `Turned off for sub-agents in Settings, AI & agents. ${UNTIL}`
  if (account.stops) return `${account.stops}. The agent chooses another AI until this ${account.called} is ready.`
  return account.price
}

export function SubagentsRow({ accounts }: { accounts: readonly Account[] }) {
  const time = useTime()
  const here = useSubagentsHere()
  const computer = useStore(s => s.computer)
  const settings = computer.subagents
  if (!here || !settings?.on) return null
  const chosen = defaultOf(computer)
  const account = accounts.find(one => one.source === chosen?.source)
  const line = lineOf(chosen?.source, account, !!chosen?.source && !!settings.not?.includes(chosen.source))
  const save = (setting: SourceSetting | null) => {
    setSubagents(now => withDefault(now, setting && { agent: setting.agent, ...(setting.source && { source: setting.source }), ...(setting.model && { model: setting.model }) }))
    toast('Saved for new sub-agents')
  }
  const value = chosen?.source ?? chosen?.agent ?? DEFAULT
  const options = [
    { value: DEFAULT, label: 'Let the agent choose' },
    ...choicesFor('chat', accounts, chosen?.source),
    ...(chosen && !account ? [{ value, label: chosen.source || !chosen.agent ? 'Account not found' : AGENTS[chosen.agent].label, disabled: true }] : []),
  ]
  const choose = (picked: string) => {
    const next = accounts.find(one => one.source === picked)
    if (!next) return picked === DEFAULT ? save(null) : undefined
    beforePick(next.hub, () => save(settingOf(next, next.ownModel ? null : computer.models?.[next.agent])), next)
  }
  return (
    <SettingsRow className="pc-goes" data-part="work:subagents" label={LABEL} description={line && time(line)}>
      <Select {...fieldPick} value={value} ariaLabel={LABEL} width={320} options={options} onChange={choose} />
      {account && !account.ownModel && <ModelChoice row={{ label: LABEL }} route={{ agent: account.agent, source: account.source, model: chosen?.model ?? null }} account={account} save={save} />}
    </SettingsRow>
  )
}
