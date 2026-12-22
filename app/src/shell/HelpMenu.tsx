import { useState } from 'react'
import type { ComponentProps } from 'react'
import { FormDialog, Field, Icon, Menu, Textarea, openDialog, toast } from '../design-system/index.ts'
import { openDocs } from '../lib/docs/docs.ts'
import { available } from '../lib/available.ts'
import { actions } from './actions.ts'

function ContactDialog({ close }: { close: () => void }) {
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

type HelpMenuProps = Pick<ComponentProps<typeof Menu>, 'anchor' | 'onClose'>

export function HelpMenu({ anchor, onClose }: HelpMenuProps) {
  return (
    <Menu anchor={anchor} onClose={onClose} side="top" width={225} className="help-menu" label="Help" items={[
      { id: 'docs', label: 'Docs', iconNode: <Icon name="book" />, onSelect: () => openDocs() },
      ...available('supportInbox') ? [{ id: 'contact', label: 'Contact us…', iconNode: <Icon name="chat" />, onSelect: openContact }] : [],
      { id: 'shortcuts', label: 'Keyboard shortcuts', iconNode: <Icon name="keyboard" />, shortcut: '⌘ /', onSelect: () => actions.shortcuts?.() },
    ]} />
  )
}
