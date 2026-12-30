import { useId, useState, type KeyboardEvent, type RefObject } from 'react'
import { Icon } from '../../design-system/index.ts'
import { MOST } from './otherChats.ts'

export type Mention = { key: string; title: string; icon: string; when?: string }
const isChat = ({ key }: Mention) => key.startsWith('@')
const listName = (found: readonly Mention[]) => found.every(isChat) ? 'Chats' : found.some(isChat) ? 'Records and chats' : 'Records'

export type FindMentions = (words: string) => readonly Mention[]

type Open = { from: number; to: number; words: string }

const ASKED = /(?:^|\s)@([^@\n]{0,60})$/

export function mentionAt(text: string, caret: number): Open | null {
  const found = ASKED.exec(text.slice(0, caret))
  const words = found?.[1]
  return words === undefined || /^\s|\s{2}/.test(words) ? null : { from: caret - words.length - 1, to: caret, words }
}

export function useMentions(field: RefObject<HTMLTextAreaElement | null>, value: string, onChange: (value: string) => void, find: FindMentions | null) {
  const [open, setOpen] = useState<Open | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const id = useId()
  const found = open && find ? find(open.words).slice(0, MOST) : []
  const at = picked === null ? 0 : found.findIndex(one => one.key === picked)
  const chosen = found[at]
  const look = () => {
    const node = field.current
    if (!find || !node) return
    const next = node.selectionStart === node.selectionEnd ? mentionAt(node.value, node.selectionStart) : null
    if (next?.words !== open?.words) setPicked(null)
    if (next?.from !== open?.from || next?.words !== open?.words) setOpen(next)
  }
  const take = (mention: Mention) => {
    if (!open) return
    const start = value.slice(0, open.from) + mention.key + ' '
    onChange(start + value.slice(open.to).replace(/^ /, ''))
    setOpen(null)
    requestAnimationFrame(() => {
      field.current?.focus({ preventScroll: true })
      field.current?.setSelectionRange(start.length, start.length)
    })
  }
  const key = (e: KeyboardEvent): boolean => {
    if (!found.length || e.nativeEvent.isComposing) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') setPicked(found[e.key === 'ArrowDown' ? (at + 1) % found.length : at > 0 ? at - 1 : found.length - 1]!.key)
    else if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { if (chosen) take(chosen) }
    else if (e.key === 'Escape') setOpen(null)
    else return false
    e.preventDefault()
    e.stopPropagation()
    return true
  }
  const option = (mention: Mention) => `${id}-${mention.key}`
  return {
    look,
    key,
    close: () => setOpen(null),
    field: find ? { 'aria-autocomplete': 'list' as const, ...(found.length && { 'aria-controls': id }), ...(chosen && { 'aria-activedescendant': option(chosen) }) } : {},
    list: found.length ? (
      <ul id={id} className="as-mentions" role="listbox" aria-label={listName(found)}>
        {found.map(mention => (
          <li key={mention.key} id={option(mention)} role="option" aria-selected={mention === chosen} onMouseDown={e => e.preventDefault()} onMouseMove={() => setPicked(mention.key)} onClick={() => take(mention)}>
            <Icon name={mention.icon} size={16} /><span className="as-mention-title">{mention.title}</span>{mention.when && <span className="as-mention-key">{mention.when}</span>}<span className="as-mention-key">{mention.key}</span>
          </li>
        ))}
      </ul>
    ) : null,
  }
}
