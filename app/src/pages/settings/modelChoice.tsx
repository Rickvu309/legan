import type { SourceSetting } from '../../../../shared/index.ts'
import type { Account } from '../../lib/accounts/accounts.ts'
import { AGENTS, modelName, modelsOf, recordAgents, said } from '../../lib/agent/computer.ts'
import { Select } from '../../design-system/index.ts'
import { fieldPick } from './computers.tsx'
import { OWN_MODEL, settingOf } from './savedRoutes.ts'

export function ModelChoice({ row, route, account, save }: { row: { label: string }; route: SourceSetting; account: Account; save: (setting: SourceSetting) => void }) {
  const offered = modelsOf({ agents: recordAgents(account.computer) }, account.agent)
  const own = { value: OWN_MODEL, label: said(`${AGENTS[account.agent].label} default`) }
  const value = route.model ?? OWN_MODEL
  const known = offered.some(model => model.value === OWN_MODEL) ? offered : [own, ...offered]
  const options = known.some(model => model.value === value) ? known : [{ value, label: modelName(value) ?? value }, ...known]
  return (
    <Select {...fieldPick} value={value} ariaLabel={`Model for ${row.label}`} width={260} options={options.map(({ value, label }) => ({ value, label }))}
      onChange={model => save(settingOf(account, model, route.machine))} />
  )
}
