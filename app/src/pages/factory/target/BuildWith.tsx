import { useRef, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import type { AgentId, WorkTarget } from '../../../../../shared/index.ts'
import { Button, Icon, Menu, ModelLogo, PropertySection, usePopover } from '../../../design-system/index.ts'
import { isAddress } from '../../../lib/accounts/accounts.ts'
import { beforePick } from '../../../lib/firstPick/firstPick.ts'
import { AGENTS } from '../../../lib/agent/computer.ts'
import { CommandText, CopyCommand, copyCommand } from '../kit/CopyCommand.tsx'
import { capital, isHubSource } from '../../../lib/hubs/hubs.ts'
import { useFleet } from '../kit/fleet.ts'
import { OrderProp as PropertyRow } from '../work-orders/OrderProp.tsx'
import { STAYS, accountName, accountOptions, addressOptions, computerOptions, explain, modelOptions, type AccountOption, type Blocked, type ComputerOption, type FixAction } from './target.ts'
import type { Target } from './useTarget.ts'
import './target.css'

type Entries = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, readonly unknown[]>

const SEARCH_FROM = 9
const HOW_TO_FIX = { submenuWidth: 280, submenuProps: { className: 'ft-menu' } }
const CANT_CHECK = 'Can’t run your checks there. It can still edit files.'

const Two = ({ name, line, blocked }: { name: string; line: string; blocked: boolean }) => (
  <span className="ft-two" data-blocked={blocked || undefined}><span>{name}</span><small>{line}</small></span>
)

const fixEntries = (target: Target, { fix: { text, command, action } }: Blocked, machine: string | null): Entries => [
  ...(text ? [{ header: text }] : []),
  ...(command ? [{ id: 'copy', label: <CommandText command={command} />, ariaLabel: `Copy ${command}`, icon: 'copy', onSelect: () => copyCommand(command) }] : []),
  ...(action ? [{ id: 'act', label: action.label, icon: 'arrowRight', onSelect: () => target.act(action.does, machine, action.at) }] : []),
]

const grouped = <T extends { blocked: Blocked | null }>(all: T[], entry: (option: T) => Entries[number]): Entries => {
  const blocked = all.filter(o => o.blocked)
  return [...all.filter(o => !o.blocked).map(entry), ...(blocked.length ? [{ header: 'Can’t be used' }, ...blocked.map(entry)] : [])]
}

function computerEntries(target: Target): Entries {
  const entry = ({ computer: c, blocked, warning, shared }: ComputerOption) => ({
    id: c.id, searchText: c.name, icon: 'computer', radio: true, checked: target.choice.machine === c.id,
    label: <Two name={c.name} line={blocked ? [shared && 'Shared.', blocked.short].filter(Boolean).join(' ') : shared ?? (c.commands === false ? CANT_CHECK : warning) ?? c.os} blocked={!!blocked} />,
    ...(blocked ? { submenu: fixEntries(target, blocked, c.id), ...HOW_TO_FIX } : { onSelect: () => target.pick({ machine: c.id }) }),
  })
  return [...grouped(computerOptions(target.facts, target.repository), entry), { separator: true }, { id: 'add', label: 'Add computer…', icon: 'computerAdd', onSelect: () => target.act('add_computer') }]
}

function accountEntries(target: Target): Entries {
  const builder = target.state.computer?.computer
  const entry = ({ account: a, computer: home, blocked, address, through }: AccountOption) => ({
    id: a.id, searchText: `${accountName(a)} ${a.label} ${home?.name ?? ''}`, iconNode: <ModelLogo agent={a.agent} />, radio: true, checked: target.choice.account === a.id,
    label: <Two name={address?.name ?? accountName(a)} blocked={!!blocked} line={blocked?.short ?? (address ? address.pays ?? '' : builder && home && home.id !== builder.id ? `On ${home.name}. The files go there over Tailscale.` : `On ${home?.name ?? 'a computer'}${through?.cost ? `. ${through.cost}` : ''}`)} />,
    ...(blocked ? { submenu: fixEntries(target, blocked, a.machine), ...HOW_TO_FIX } : { onSelect: () => beforePick(through, () => target.pick({ account: a.id })) }),
  })
  const all = [...accountOptions(target.facts, target.choice.machine, target.choice.account), ...addressOptions(target.facts, target.choice.machine)]
  if (!all.length) return [{ header: explain('no_accounts').says }, { id: 'open', label: 'Open Computers', icon: 'arrowRight', onSelect: () => target.act('open_computers', null) }]
  return grouped(all, entry)
}

type MenuRowProps = {
  label: string
  icon: string | ReactElement
  value: string | null
  spoken?: ReactNode
  placeholder: string
  blocked: boolean
  fixed: boolean
  many: boolean
  items: () => Entries
  open: boolean
  onOpen: (on: boolean) => void
}

function MenuRow({ label, icon, value, spoken = value, placeholder, blocked, fixed, many, items, open, onOpen }: MenuRowProps) {
  const row = useRef<HTMLElement>(null)
  if (fixed) return <PropertyRow icon={icon} label={label} placeholder="Not chosen" tip={value ?? undefined}>{spoken}</PropertyRow>
  return (
    <>
      <PropertyRow ref={row} icon={icon} label={label} placeholder={placeholder} tip={value ?? undefined} chevron aria-haspopup="menu" aria-expanded={open} onClick={() => onOpen(!open)}
        trailing={blocked && <><Icon name="alert" className="ft-alert" /><span className="sr-only">Can’t be used</span></>}>{spoken}</PropertyRow>
      {open && <Menu anchor={row.current} onClose={() => onOpen(false)} width={340} className="ft-menu" label={label} search={many} placeholder={`Find ${label.toLowerCase()}…`} items={items()} />}
    </>
  )
}

const hubRow = (label: string): string => capital(label.replace(/^the /, ''))
const hubSays = (agent: AgentId, name: string) => <><span className="sr-only">{AGENTS[agent].label}, </span>{name}</>

function accountPlace({ state: { computer, account } }: Target): string | null {
  if (!account) return null
  if (account.address) return account.address.name
  if (isHubSource(account.account.source)) return hubRow(account.account.label)
  const name = accountName(account.account)
  return account.computer && account.computer.id !== computer?.computer.id ? `${name} on ${account.computer.name}` : name
}

function ModelRow({ target, fixed }: { target: Target; fixed: boolean }) {
  const menu = usePopover<HTMLElement>()
  const { account } = target.state
  if (!account) return null
  const options = modelOptions(account)
  const value = options.find(m => m.value === target.choice.model)?.name ?? target.choice.model
  if (fixed) return <PropertyRow className="ft-model" icon="asModel" label="Model">{value}</PropertyRow>
  return (
    <>
      <PropertyRow ref={menu.ref} className="ft-model" icon="asModel" label="Model" chevron aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>{value}</PropertyRow>
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} width={229} className="ft-menu" label="Model" items={options.map(m => ({
        id: m.value ?? 'default', label: m.name, iconNode: <ModelLogo {...(m.value && { model: m.value })} agent={account.account.agent} />, radio: true, checked: target.choice.model === m.value, onSelect: () => target.pick({ model: m.value }),
      }))} />}
    </>
  )
}

export function BuildWith({ target, fixed = false }: { target: Target; fixed?: boolean }) {
  const { computer, account } = target.state
  const place = accountPlace(target)
  const toggle = (what: 'computer' | 'account') => (on: boolean) => target.open(on ? what : null)
  return (
    <PropertySection title="Build with">
      <MenuRow label="Computer" icon="computer" value={computer?.computer.name ?? (target.choice.machine ? 'Removed computer' : null)} placeholder="Choose computer" fixed={fixed}
        blocked={!!computer?.blocked || (!!target.choice.machine && !computer)} many={target.facts.computers.length >= SEARCH_FROM} items={() => computerEntries(target)} open={target.opened === 'computer'} onOpen={toggle('computer')} />
      <MenuRow label="Account" icon={account ? <ModelLogo agent={account.account.agent} /> : 'user'} value={place ?? (!target.choice.account ? null : isAddress(target.choice.account) ? 'Removed address' : 'Removed account')} spoken={place && isHubSource(account?.account.source) ? hubSays(account!.account.agent, place) : undefined} placeholder="Choose account" fixed={fixed}
        blocked={!!account?.blocked || (!!target.choice.account && !account)} many={target.facts.accounts.length + (target.facts.addresses?.length ?? 0) >= SEARCH_FROM} items={() => accountEntries(target)} open={target.opened === 'account'} onOpen={toggle('account')} />
      <ModelRow target={target} fixed={fixed} />
    </PropertySection>
  )
}

export function BuiltWith({ target: { machineName, account, accountLabel, accountMachine, accountMachineName, machine, agent, model } }: { target: WorkTarget }) {
  const known = useFleet().accounts.find(one => one.id === account)
  const name = isHubSource(account) ? hubRow(accountLabel) : known ? accountName(known) : isAddress(account) ? `${AGENTS[agent].label}, ${accountLabel}` : AGENTS[agent].label
  const place = accountMachine === machine ? name : `${name} on ${accountMachineName}`
  return (
    <PropertySection title="Built with">
      <PropertyRow icon="computer" label="Computer">{machineName}</PropertyRow>
      <PropertyRow icon={<ModelLogo agent={agent} />} label="Account" tip={place}>{isHubSource(account) ? hubSays(agent, place) : place}</PropertyRow>
      {model && <PropertyRow className="ft-model" icon="asModel" label="Model">{model}</PropertyRow>}
    </PropertySection>
  )
}

function FixLine({ blocked: { fix: { text, command, action, also } }, onAct }: { blocked: Blocked; onAct: (does: FixAction, at?: string) => void }): ReactNode {
  if (!text && !command && !action) return null
  return (
    <span className="ft-fix">
      {text && <span>{text}</span>}
      {command && <CopyCommand command={command} />}
      {action && <span className="ft-acts">{[action, also].map(one => one && <Button key={one.does} size="sm" onClick={() => onAct(one.does, 'at' in one ? one.at : undefined)}>{one.label}</Button>)}</span>}
    </span>
  )
}

export function TargetNote({ target }: { target: Target }) {
  const { choice, act, about, state: { blocked, price, sends, online, warning, computer } } = target
  const chosen = !!choice.machine && !!choice.account
  const problem = !!blocked && (!!choice.machine || !!choice.account) && !blocked.reason.endsWith('_not_chosen')
  const says = blocked?.says ?? ([price, sends, online, warning].filter(Boolean).join(' ') || null)
  return (
    <span className="ft-why" data-problem={problem || undefined}>
      <span role="status" className="ft-why-says">{problem && <Icon name="alert" />}{says && <span>{says}</span>}</span>
      {blocked && <FixLine blocked={blocked} onAct={(does, at) => act(does, about, at)} />}
      {!blocked && computer?.computer.commands === false && <Button size="sm" onClick={() => act('open_computers', choice.machine, 'commands')}>How to fix</Button>}
      {problem && chosen && <span>{STAYS}</span>}
    </span>
  )
}
