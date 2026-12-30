import { useEffect } from 'react'
import type { Computer, SourceSetting, ThisComputer } from '../../../../shared/index.ts'
import { namesApart, useAccounts, type Account } from '../../lib/accounts/accounts.ts'
import { beforePick } from '../../lib/firstPick/firstPick.ts'
import { available } from '../../lib/available.ts'
import { getState, useStore } from '../../lib/store.ts'
import { useTime } from '../../lib/presentation.ts'
import { actions } from '../../shell/actions.ts'
import { AGENTS, modelName, modelsOf, recordAgents, said, setComputer } from '../../lib/agent/computer.ts'
import { Select, SettingsCard, SettingsRow, SettingsSection, toast } from '../../design-system/index.ts'
import { fieldPick } from './computers.tsx'
import { OWN_MODEL, settingOf, withRoute } from './savedRoutes.ts'
import { DEFAULT, WORK_ROWS, accountOf, defaultChoices, inUse, lineOf, optionsFor, routeOf, valueOf, type WorkRow } from './workRoutes.ts'

const NO_COMPUTERS: Computer[] = []

function ModelChoice({ row, route, account, save }: { row: WorkRow; route: SourceSetting; account: Account; save: (setting: SourceSetting) => void }) {
  const offered = modelsOf({ agents: recordAgents(account.computer) }, account.agent)
  const own = { value: OWN_MODEL, label: said(`${AGENTS[account.agent].label} default`) }
  const value = route.model ?? OWN_MODEL
  const known = offered.some(model => model.value === OWN_MODEL) ? offered : [own, ...offered]
  const options = known.some(model => model.value === value) ? known : [{ value, label: modelName(value) ?? value }, ...known]
  return (
    <Select {...fieldPick} value={value} ariaLabel={`Model for ${row.label}`} width={260} options={options.map(({ value, label }) => ({ value, label }))}
      onChange={model => save(settingOf(account, model))} />
  )
}

function KindRow({ row, computer, accounts }: { row: WorkRow; computer: ThisComputer; accounts: readonly Account[] }) {
  const time = useTime()
  const route = inUse(routeOf(row, computer.routes), accounts)
  const account = accountOf(route, accounts)
  const line = lineOf(row, route, accounts)
  const save = (setting: SourceSetting | null) => {
    setComputer({ routes: withRoute(computer.routes, row.kind, setting) })
    toast('Saved for new work')
  }
  const choose = (value: string) => {
    const next = accounts.find(one => one.source === value)
    beforePick(next?.hub, () => save(next ? settingOf(next, next.ownModel ? null : computer.models?.[next.agent]) : null), next)
  }
  return (
    <SettingsRow className="pc-goes" data-part={`work:${row.kind}`} label={row.label} description={line && time(line)}>
      <Select {...fieldPick} value={valueOf(route)} ariaLabel={row.label} width={320} options={optionsFor(row, route, accounts, computer.agent)}
        onChange={value => { if (value === DEFAULT || accounts.some(one => one.source === value)) choose(value) }} />
      {route && account && !account.ownModel && <ModelChoice row={row} route={route} account={account} save={save} />}
    </SettingsRow>
  )
}

function DefaultComputerRow({ chosen, computers }: NonNullable<ReturnType<typeof defaultChoices>>) {
  const names = namesApart(useStore(s => s.computers) ?? computers)
  return (
    <SettingsRow className="pc-goes" data-part="default-computer" label="Default computer" description="New work runs here when the account is on this computer. A build runs where its repository is.">
      <Select {...fieldPick} {...(chosen && { value: chosen })} placeholder="Choose a computer" ariaLabel="Default computer" width={260} options={computers.map(({ id, name }) => ({ value: id, label: names.get(id) ?? name }))}
        onChange={machine => { setComputer({ machine }); toast('Default computer changed') }} />
    </SettingsRow>
  )
}

export function WhatGoesWhere() {
  useEffect(() => { if (available('conversation', getState()) && getState().conversation === undefined) void actions.readConversation?.() }, [])
  const arrived = useStore(s => s.computers)
  const list = arrived ?? NO_COMPUTERS
  const computer = useStore(s => s.computer)
  const rows = useStore(s => WORK_ROWS.filter(row => row.shown?.(s) ?? true).map(row => row.kind).join())
  const accounts = useAccounts()
  const kinds = WORK_ROWS.filter(row => rows.split(',').includes(row.kind))
  const several = !!arrived && (accounts.filter(one => one.offered).length > 1 || accounts.some(one => one.called === 'address' || (one.hub?.guest && one.offered)) || kinds.some(row => routeOf(row, computer.routes)))
  const defaults = defaultChoices(computer, list)
  if (!several && !defaults) return null
  return (
    <SettingsSection className="s-section" title="What goes where" description={several ? 'Choose the AI account for each kind of new work. Work in line and open conversations keep theirs.' : undefined}>
      <SettingsCard flush>
        {several && kinds.map(row => <KindRow key={row.kind} row={row} computer={computer} accounts={accounts} />)}
        {defaults && <DefaultComputerRow {...defaults} />}
      </SettingsCard>
    </SettingsSection>
  )
}
