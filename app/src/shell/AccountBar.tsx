import { Avatar, Button, Icon, IconButton, Text, usePerson, usePopover } from '../design-system/index.ts'
import { useStore } from '../lib/store.ts'
import { actions } from './actions.ts'
import { HelpMenu } from './HelpMenu.tsx'
import './home.css'
import './side.css'

export function AccountBar() {
  const me = useStore(s => s.session.me)
  const name = usePerson(me)?.name ?? 'You'
  const account = usePopover<HTMLButtonElement>()
  const help = usePopover<HTMLButtonElement>()
  return (
    <div className="account-bar">
      <Button ref={account.ref} kind="ghost" className="account-me" aria-haspopup="menu" aria-expanded={account.open}
        onClick={event => {
          event.stopPropagation()
          account.toggle()
        }}><span className="sr-only">Account: </span><span className="account-mark" aria-hidden="true"><Avatar id={me} size={23} /></span><Text tone="inherit" truncate title={name}>{name}</Text><Icon name="chevronDown" size={12} /></Button>
      <IconButton ref={help.ref} icon="help" label="Help" aria-haspopup="menu" aria-expanded={help.open} onClick={help.toggle} />
      {account.open && actions.workspaceMenu?.(account)}
      {help.open && <HelpMenu anchor={help.anchor} onClose={help.close} />}
    </div>
  )
}
