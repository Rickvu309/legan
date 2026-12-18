import { useState } from 'react'
import { FormDialog, Field, Icon, Menu, Textarea, openDialog, toast } from '../design-system'
import { available } from '../lib/available.js'
import { actions } from './actions.js'

function ContactDialog({ close }) {
  const [text, setText] = useState('')
  const send = () => {
    if (!text.trim()) return
    close()
    toast('Message sent. We reply by email within a day.')
  }
  return (
    <FormDialog title="Contact us" onClose={close} width={480} submitLabel="Send message" disabled={!text.trim()} onSubmit={send}>
      <Field label="How can we help?">
        <Textarea id="contact-message" autoFocus rows={5} value={text} onChange={e => setText(e.target.value)}
          placeholder="Ask a question, report a problem or suggest an idea" />
      </Field>
    </FormDialog>
  )
}
export const openContact = () => openDialog(close => <ContactDialog close={close} />)

export function HelpMenu({ anchor, onClose }) {
  return (
    <Menu anchor={anchor} onClose={onClose} side="top" width={225} className="help-menu" label="Help" items={[
      { id: 'docs', label: 'Docs', iconNode: <Icon name="book" />, onSelect: () => window.open('https://legan.app', '_blank', 'noopener') },
      ...available('supportInbox') ? [{ id: 'contact', label: 'Contact us…', iconNode: <Icon name="chat" />, onSelect: openContact }] : [],
      { id: 'shortcuts', label: 'Keyboard shortcuts', iconNode: <Icon name="keyboard" />, shortcut: '⌘ /', onSelect: () => actions.shortcuts?.() },
    ]} />
  )
}
