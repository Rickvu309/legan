import { useEffect } from 'react'
import type { Computer, SourceSetting, ThisComputer } from '../../../../shared/index.ts'
import { namesApart, useAccounts, type Account } from '../../lib/accounts/accounts.ts'
import { beforePick } from '../../lib/firstPick/firstPick.ts'
import { defaultOf } from '../../lib/subagents/subagents.ts'
import { available } from '../../lib/available.ts'
import { getState, useStore } from '../../lib/store.ts'
import { useTime } from '../../lib/presentation.ts'
import { actions } from '../../shell/actions.ts'
import { setComputer } from '../../lib/agent/computer.ts'
import { Select, SettingsCard, SettingsRow, SettingsSection, toast } from '../../design-system/index.ts'
import { fieldPick } from './computers.tsx'
import { ModelChoice } from './modelChoice.tsx'
import { settingOf, withRoute } from './savedRoutes.ts'
import { SubagentsRow } from './subagentsRow.tsx'
import { DEFAULT, WORK_ROWS, accountOf, computerFor, defaultChoices, inUse, lineOf, optionsFor, routeOf, setToLine, valueOf, type WorkRow } from './workRoutes.ts'

const NO_COMPUTERS: Computer[] = []

function KindRow({ row, computer, accounts }: { row: WorkRow; computer: ThisComputer; accounts: readonly Account[] }) {
  const time = useTime()
  const route = inUse(routeOf(row, computer.routes), accounts)
  const account = accountOf(route, accounts)
  const known = useStore(s => s.computers) ?? NO_COMPUTERS
  const signIns = useStore(s => s.agentAccounts)
  const addresses = useStore(s => s.aiSources)
  const on = (next: Account | null) => route && next && computerFor(route, next, { computers: known, agentAccounts: signIns, aiSources: addresses })
  const at = on(account)
  const line = [lineOf(row, route, accounts), at && setToLine(at, namesApart(known).get(at.id) ?? at.name)].filter(Boolean).join(' ')
  const save = (setting: SourceSetting | null) => {
    setComputer({ routes: withRoute(computer.routes, row.kind, setting) })
    toast('Saved for new work')
  }
  const choose = (value: string) => {
    const next = accounts.find(one => one.source === value)
    beforePick(next?.hub, () => save(next ? settingOf(next, next.ownModel ? null : computer.models?.[next.agent], on(next)?.id) : null), next)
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
  const several = !!arrived && (accounts.filter(one => one.offered).length > 1 || accounts.some(one => one.called === 'address' || (one.hub?.guest && one.offered)) || kinds.some(row => routeOf(row, computer.routes)) || !!defaultOf(computer))
  const { OrderRows } = actions
  const defaults = defaultChoices(computer, list)
  if (!several && !defaults) return null
  return (
    <SettingsSection className="s-section" title="What goes where" description={several ? 'Choose the AI account for each kind of new work. Waiting jobs and open conversations keep theirs.' : undefined}>
      <SettingsCard flush>
        {several && kinds.map(row => <KindRow key={row.kind} row={row} computer={computer} accounts={accounts} />)}
        {several && <SubagentsRow accounts={accounts} />}
        {OrderRows && <OrderRows />}
        {defaults && <DefaultComputerRow {...defaults} />}
      </SettingsCard>
    </SettingsSection>
  )
}
