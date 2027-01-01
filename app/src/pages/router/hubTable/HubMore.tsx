import type { ReactNode } from 'react'
import { Button, Checkbox, Dialog, SettingsCard, SettingsRow } from '../../../design-system/index.ts'
import { Dot } from './HubThings.tsx'
import { useKeepsFocus } from './keepsFocus.ts'
import type { Joiner } from './planFacts.ts'
import type { Choice, HubTable } from './tableFacts.ts'
import type { TableDoes } from './HubTable.tsx'

export function ChoicesDialog({ choices, chosen, onChoose, onClose }: { choices: readonly Choice[]; chosen: string | null; onChoose: (id: string) => void; onClose: () => void }) {
  return (
    <Dialog title="Choose a computer" onClose={onClose}>
      <div className="hubt-all">
        <SettingsCard flush>
          {choices.map(({ id, name, able, says, tells }) => (
            <SettingsRow key={id} className="pc-row" label={name} description={says}>
              {id === chosen ? <Dot tone="review">Chosen</Dot> : <Button size="sm" disabledReason={able ? undefined : tells} aria-label={`Choose ${name}`} onClick={() => onChoose(id)}>Choose</Button>}
            </SettingsRow>
          ))}
        </SettingsCard>
      </div>
    </Dialog>
  )
}

export function JoinersDialog({ hub, joiners, onToggle, onClose }: { hub: string; joiners: readonly Joiner[]; onToggle: (id: string) => void; onClose: () => void }) {
  return (
    <Dialog title={`Computers that use the hub on ${hub}`} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <div className="hubt-all">
        <SettingsCard flush>
          {joiners.map(({ id, name, may, joins, says }) => (
            <SettingsRow key={id} className="pc-row" label={name} description={says}>
              {may ? <Checkbox checked={joins} label={`${name} uses the hub`} onChange={() => onToggle(id)} /> : <Dot tone={joins ? 'review' : 'neutral'}>{joins ? 'Uses the hub' : 'Left out'}</Dot>}
            </SettingsRow>
          ))}
        </SettingsCard>
      </div>
    </Dialog>
  )
}

const RowActs = ({ children }: { children: ReactNode }) => <span className="hubt-row-acts" {...useKeepsFocus<HTMLSpanElement>()}>{children}</span>

export function ComputersDialog({ table, does, onOpen, onClose }: { table: HubTable; does: TableDoes; onOpen: (id: string) => void; onClose: () => void }) {
  return (
    <Dialog title="Your other computers" onClose={onClose}>
      <div className="hubt-all">
        <SettingsCard flush>
          {table.computers.map(computer => {
            const { id, name, says, why, act } = computer
            return (
              <SettingsRow key={id} className="pc-row" label={name} description={why}>
                <RowActs>
                  {says?.tone && <span role="status"><Dot tone={says.tone}>{says.text}</Dot></span>}
                  {act && <Button size="sm" disabledReason={does.blocked} aria-label={`${act}: ${name}`} onClick={() => does.act(computer)}>{act}</Button>}
                  <Button size="sm" aria-label={`Open ${name}`} onClick={() => onOpen(id)}>Open</Button>
                </RowActs>
              </SettingsRow>
            )
          })}
        </SettingsCard>
      </div>
    </Dialog>
  )
}

export function AccountsDialog({ table, onOpen, onAdd, onClose }: { table: HubTable; onOpen: (id: string) => void; onAdd: () => void; onClose: () => void }) {
  return (
    <Dialog title={`AI accounts on ${table.name}`} onClose={onClose} footer={<Button onClick={onAdd}>Add AI account</Button>}>
      <div className="hubt-all">
        <SettingsCard flush>
          {table.accounts.map(({ id, name, kind, says }) => (
            <SettingsRow key={id} className="pc-row" label={name} description={kind}>
              {says.tone ? <Dot tone={says.tone}>{says.text}</Dot> : <span className="hubt-says">{says.text}</span>}
              <Button size="sm" aria-label={`Open ${name}`} onClick={() => onOpen(id)}>Open</Button>
            </SettingsRow>
          ))}
        </SettingsCard>
      </div>
    </Dialog>
  )
}
