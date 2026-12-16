import { useState } from 'react'
import { FormDialog, Field, Icon, LeganLogo, Menu, Textarea, openDialog, toast } from '../design-system'
import { navigate } from '../lib/router.js'
import { actions } from './actions.js'

// What's new, newest first. Labels are short feature names that fit the 225px menu, as Linear's changelog entries are.
// Each entry opens the place where the change lives.
export const WHATS_NEW = [
  { id: 'computer', label: 'Run on this computer', to: '/settings/agents/computer' },
  { id: 'deleted', label: 'Recently deleted', to: '/documents/recently-deleted' },
  { id: 'telegram', label: 'Telegram requests', to: '/settings/connections/telegram' },
]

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

// Linear's changelog rows hang on a dashed line, a dot per entry.
function Dot({ at }) {
  const y1 = at === 'first' ? 16 : 0, y2 = at === 'last' ? 16 : 32
  return (
    <svg className="help-dot" viewBox="0 0 16 32" width="16" height="32" aria-hidden="true">
      {at !== 'only' && <line x1="8" x2="8" y1={y1} y2={y2} strokeWidth="2" strokeDasharray="4 4" strokeDashoffset="2" />}
      <circle cx="8" cy="16" r="3" />
    </svg>
  )
}

// Linear's "Help and changelog" menu: help first, then what's new. It opens above the button that owns it.
export function HelpMenu({ anchor, onClose }) {
  const last = WHATS_NEW.length - 1
  return (
    <Menu anchor={anchor} onClose={onClose} side="top" width={225} className="help-menu" label="Help and changelog" items={[
      { id: 'docs', label: 'Docs', iconNode: <Icon name="book" />, onSelect: () => window.open('https://legan.app', '_blank', 'noopener') },
      { id: 'contact', label: 'Contact us…', iconNode: <Icon name="chat" />, onSelect: openContact },
      { id: 'shortcuts', label: 'Keyboard shortcuts', iconNode: <Icon name="keyboard" />, shortcut: '⌘ /', onSelect: () => actions.shortcuts?.() },
      { id: 'ask', label: 'Ask Legan…', iconNode: <LeganLogo size={16} />, onSelect: () => actions.askLegan?.() },
      { separator: true },
      ...WHATS_NEW.map((entry, i) => ({
        id: entry.id, label: entry.label, iconNode: <Dot at={last === 0 ? 'only' : i === 0 ? 'first' : i === last ? 'last' : 'middle'} />,
        onSelect: () => navigate(entry.to),
      })),
    ]} />
  )
}
