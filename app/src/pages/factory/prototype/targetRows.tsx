import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import type { WorkOrder, WorkTarget } from '../../../../../shared/index.ts'
import { Button, Icon, Menu, ModelLogo, PropertyRow, PropertySection, copyWithToast, toast, usePopover } from '../../../design-system/index.ts'
import { AGENTS } from '../../../lib/agent/computer.ts'
import { useWorld } from './state.tsx'
import { NOTHING, STAYS, accountName, accountOptions, computerOptions, modelOptions, readTarget, type Blocked, type Choice, type Fix, type FixAction, type TargetState } from './target.ts'
import type { World } from './world.ts'
import './target.css'

export type Opened = 'computer' | 'account' | null

export type MenuEntries = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, readonly unknown[]>

export type Target = {
  world: World
  repository: string | null
  choice: Choice
  state: TargetState
  opened: Opened
  open: (what: Opened) => void
  pick: (next: Partial<Choice>) => void
  act: (does: FixAction, account?: string | undefined) => void
  work: () => WorkTarget | null
}

export function useTarget(order: WorkOrder): Target {
  const { world, change, edit } = useWorld()
  const [choice, setChoice] = useState<Choice>(order.target ?? NOTHING)
  const [opened, open] = useState<Opened>(null)
  const pick = (next: Partial<Choice>) => {
    const agentOf = (id: string | null) => world.accounts.find(a => a.id === id)?.agent
    const now = { ...choice, ...next }
    if (agentOf(now.account) !== agentOf(choice.account)) now.model = null
    setChoice(now)
    if (now.machine && now.account) edit('orders', order.id, { target: { machine: now.machine, account: now.account, model: now.model } })
  }
  const act = (does: FixAction, account = choice.account ?? undefined) => {
    if (does === 'choose_computer') return open('computer')
    if (does === 'choose_account') return open('account')
    if (does !== 'connect') return toast(does === 'add_computer' ? 'Opens Add computer' : does === 'add_repository' ? 'Opens the repository menu' : 'Opens Computers in Settings')
    const found = world.accounts.find(a => a.id === account)!
    change(w => ({ ...w, accounts: w.accounts.map(a => a.id === account ? { ...a, state: 'ready' } : a) }))
    toast(`${AGENTS[found.agent].label} on ${world.computers.find(c => c.id === found.machine)?.name} connected`)
  }
  const state = readTarget(world, order.repository, choice)
  const work = (): WorkTarget | null => {
    const machine = state.computer?.computer
    const account = state.account?.account
    const home = state.account?.computer
    return machine && account && home ? { machine: machine.id, machineName: machine.name, account: account.id, accountLabel: account.label ?? '', accountMachine: home.id, accountMachineName: home.name, agent: account.agent, model: choice.model } : null
  }
  return { world, repository: order.repository, choice, state, opened, open, pick, act, work }
}

export const copyCommand = (command: string) => copyWithToast(command, 'Command copied')

export function FixLine({ blocked, onAct }: { blocked: { fix: Fix }; onAct: (does: FixAction) => void }) {
  const { text, command, action } = blocked.fix
  return (
    <span className="pt-fix">
      {text && <span>{text}</span>}
      {command && (
        <Button size="sm" className="pt-command" aria-label={`Copy ${command}`} onClick={() => copyCommand(command)}><code>{command}</code><Icon name="copy" /></Button>
      )}
      {action && <Button size="sm" onClick={() => onAct(action.does)}>{action.label}</Button>}
    </span>
  )
}

export function Why({ target, listed = false }: { target: Target; listed?: boolean | undefined }) {
  const { state: { blocked, warning, sends }, choice, act } = target
  const [how, setHow] = useState(false)
  const seen = listed && !!blocked?.fix.action?.does.startsWith('choose_')
  const problem = !!blocked && (!!choice.machine || !!choice.account) && !blocked.reason.endsWith('_not_chosen')
  return (
    <span className="pt-why" data-problem={problem || undefined}>
      <span role="status" className="pt-why-says">{problem && <Icon name="alert" />}<span>{blocked?.says ?? sends}</span></span>
      {blocked && !seen && <FixLine blocked={blocked} onAct={does => act(does)} />}
      {warning && <span className="pt-why-says"><Icon name="alert" className="pt-warn" /><span>{warning.says}</span></span>}
      {warning && <Button kind="ghost" size="sm" className="pt-how" aria-expanded={how} onClick={() => setHow(!how)}>How to fix</Button>}
      {warning && how && <FixLine blocked={warning} onAct={does => act(does)} />}
      {problem && choice.machine && choice.account && <span>{STAYS}</span>}
    </span>
  )
}

export const modelEntries = (target: Target): MenuEntries => modelOptions(target.state.account).map(m => ({
  id: m.value ?? 'default', label: m.name, iconNode: <ModelLogo model={m.value ?? undefined} agent={target.state.account!.account.agent} />, radio: true, checked: target.choice.model === m.value, onSelect: () => target.pick({ model: m.value }),
}))

export const modelName = (target: Target) => modelOptions(target.state.account).find(m => m.value === target.choice.model)?.name ?? target.choice.model

export const accountPlace = (target: Target) => {
  const { computer, account } = target.state
  if (!account) return null
  return account.computer && account.computer.id !== computer?.computer.id ? `${accountName(account.account)} on ${account.computer.name}` : accountName(account.account)
}

const Two = ({ name, line, blocked }: { name: string; line: string; blocked?: boolean }) => (
  <span className="pt-two" data-blocked={blocked || undefined}><span>{name}</span><small>{line}</small></span>
)

const fixEntries = (target: Target, blocked: Blocked, account?: string): MenuEntries => {
  const { text, command, action } = blocked.fix
  return [
    { header: text },
    ...(command ? [{ id: 'copy', label: <code>{command}</code>, ariaLabel: `Copy ${command}`, icon: 'copy', onSelect: () => copyCommand(command) }] : []),
    ...(action ? [{ id: 'act', label: action.label, icon: 'arrowRight', onSelect: () => target.act(action.does, account) }] : []),
  ]
}

const grouped = (open: MenuEntries, blocked: MenuEntries): MenuEntries => [...open, ...(blocked.length ? [{ header: 'Can’t be used' }, ...blocked] : [])]

const computerEntries = (target: Target): MenuEntries => {
  const entry = ({ computer: c, blocked, warning }: ReturnType<typeof computerOptions>[number]) => ({
    id: c.id, searchText: c.name, label: <Two name={c.name} line={blocked?.short ?? warning?.short ?? c.os} blocked={!!blocked} />, icon: 'computer', radio: true, checked: target.choice.machine === c.id, trail: !blocked && warning && <Icon name="alert" className="pt-warn" />,
    ...(blocked ? { submenu: fixEntries(target, blocked), submenuWidth: 280 } : { onSelect: () => target.pick({ machine: c.id }) }),
  })
  const all = computerOptions(target.world, target.repository)
  return [...grouped(all.filter(c => !c.blocked).map(entry), all.filter(c => c.blocked).map(entry)), { separator: true }, { id: 'add', label: 'Add computer…', icon: 'computerAdd', onSelect: () => target.act('add_computer') }]
}

const accountEntries = (target: Target): MenuEntries => {
  const builder = target.state.computer?.computer
  const entry = ({ account: a, computer: home, blocked, warning }: ReturnType<typeof accountOptions>[number]) => ({
    id: a.id, searchText: `${accountName(a)} ${home?.name}`, iconNode: <ModelLogo agent={a.agent} />, radio: true, checked: target.choice.account === a.id, trail: !blocked && warning && <Icon name="alert" className="pt-warn" />,
    label: <Two name={accountName(a)} blocked={!!blocked} line={blocked?.short ?? warning?.short ?? (builder && home && home.id !== builder.id ? `On ${home.name}. The files go there over Tailscale.` : `On ${home?.name}`)} />,
    ...(blocked ? { submenu: fixEntries(target, blocked, a.id), submenuWidth: 280 } : { onSelect: () => target.pick({ account: a.id }) }),
  })
  const all = accountOptions(target.world, target.repository, target.choice.machine)
  if (!all.length) return [{ header: 'No Claude Code or Codex account is connected yet.' }]
  return grouped(all.filter(a => !a.blocked).map(entry), all.filter(a => a.blocked).map(entry))
}

function MenuRow({ label, icon, value, placeholder, alert, items, search, open, onOpen }: {
  label: string; icon: ReactNode; value: string | null; placeholder: string; alert?: boolean; items: () => MenuEntries; search?: boolean; open: boolean; onOpen: (on: boolean) => void
}) {
  const row = useRef<HTMLElement>(null)
  const [placed, place] = useState(false)
  useEffect(() => place(true), [])
  return (
    <>
      <PropertyRow ref={el => { row.current = el }} icon={icon as never} label={label} placeholder={placeholder} chevron aria-haspopup="menu" aria-expanded={open} className="pt-row" onClick={() => onOpen(!open)}
        trailing={alert && <Icon name="alert" className="pt-alert" />}>{value}</PropertyRow>
      {open && placed && <Menu anchor={row.current} onClose={() => onOpen(false)} width={340} className="pt-menu" label={label} search={!!search} placeholder={`Find ${label.toLowerCase()}…`} items={items()} />}
    </>
  )
}

export function BuildWith({ target, locked }: { target: Target; locked: boolean }) {
  const model = usePopover<HTMLElement>()
  const { computer, account } = target.state
  const toggle = (what: 'computer' | 'account') => (on: boolean) => target.open(on ? what : null)
  if (locked) return (
    <PropertySection title="Build with">
      <PropertyRow icon="computer" label="Computer" placeholder="No computer">{computer?.computer.name}</PropertyRow>
      <PropertyRow icon={account ? <ModelLogo agent={account.account.agent} /> : 'user'} label="Account" placeholder="No account">{accountPlace(target)}</PropertyRow>
      {account && <PropertyRow icon="asModel" label="Model">{modelName(target)}</PropertyRow>}
    </PropertySection>
  )
  return (
      <PropertySection title="Build with">
        <MenuRow label="Computer" icon="computer" value={computer?.computer.name ?? null} placeholder="Choose computer" alert={!!computer?.blocked} search={target.world.computers.length > 8}
          items={() => computerEntries(target)} open={target.opened === 'computer'} onOpen={toggle('computer')} />
        <MenuRow label="Account" icon={account ? <ModelLogo agent={account.account.agent} /> : 'user'} value={accountPlace(target)} placeholder="Choose account" alert={!!account?.blocked} search={target.world.accounts.length > 8}
          items={() => accountEntries(target)} open={target.opened === 'account'} onOpen={toggle('account')} />
        {account && <PropertyRow ref={model.ref} icon="asModel" label="Model" className="pt-row" chevron aria-haspopup="menu" aria-expanded={model.open} onClick={model.toggle}>{modelName(target)}</PropertyRow>}
        {model.open && <Menu anchor={model.anchor} onClose={model.close} width={229} label="Model" items={modelEntries(target)} />}
      </PropertySection>
  )
}
