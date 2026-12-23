import type { ComponentProps } from 'react'
import type { Feedback, FeedbackStatus, FeedbackType, FeedbackTheme, Label, Person, PriorityId } from '../../../../../shared/index.ts'
import { Avatar, Icon, LABEL_COLORS, PRIORITIES, PriorityIcon, type Menu } from '../../../design-system/index.ts'
import { getState, insert, uid } from '../../../lib/store.ts'
import '../../issue/issue.css'
import { newThemeWith, putInTheme, takeOut } from './actions.ts'
import { PLACE, SOURCES, STATUSES, TYPE, TYPES, matches, typeOf } from './model.ts'
import { oneLine } from './words.ts'

export type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]

export const placeIcon = (status: keyof typeof PLACE) => <span className={`fb-glyph tone-${PLACE[status].tone}`}><Icon name={PLACE[status].icon} /></span>

export const statusItems = (value: FeedbackStatus | null, onPick: (status: FeedbackStatus) => void): MenuItem[] =>
  STATUSES.map((id, i) => ({ id, label: PLACE[id].words, iconNode: placeIcon(id), shortcut: String(i + 1), radio: true, checked: id === value, onSelect: () => onPick(id) }))

export const typeItems = (value: FeedbackType, onPick: (type: FeedbackType) => void): MenuItem[] =>
  TYPES.map((id, i) => ({ id, label: TYPE[id].words, iconNode: <span className={`fb-dot tone-${TYPE[id].tone}`} />, shortcut: String(i + 1), radio: true, checked: id === typeOf(value), onSelect: () => onPick(id) }))

export const priorityItems = (value: PriorityId | null, onPick: (priority: PriorityId) => void): MenuItem[] =>
  PRIORITIES.map((one, i) => ({ id: one.id, label: one.label, iconNode: <PriorityIcon priority={one.id} />, shortcut: String(i), radio: true, checked: one.id === value, onSelect: () => onPick(one.id) }))

export const personItems = (people: readonly Person[], value: string | null | undefined, onPick: (person: string | null) => void): MenuItem[] => [
  { id: 'none', label: 'No assignee', icon: 'person', radio: true, checked: value === null, onSelect: () => onPick(null) },
  ...people.map(person => ({ id: person.id, label: person.name, iconNode: <Avatar person={person} size={16} />, radio: true, checked: person.id === value, onSelect: () => onPick(person.id) })),
]

function newLabel(name: string): string {
  const { labels } = getState()
  const id = uid('lbl')
  insert('labels', { id, name, color: LABEL_COLORS[labels.length % LABEL_COLORS.length]! })
  return id
}

export const labelItems = (labels: readonly Label[], value: readonly string[], onPick: (labels: string[]) => void) => (query: string): MenuItem[] => {
  const name = oneLine(query)
  return [
    ...labels.filter(label => matches(name, [label.name])).map(label => ({
      id: label.id, label: label.name, iconNode: <span className="is-label-dot" style={{ background: label.color }} />, keepOpen: true, checked: value.includes(label.id),
      onSelect: () => onPick(value.includes(label.id) ? value.filter(id => id !== label.id) : [...value, label.id]),
    })),
    ...(name && !labels.some(label => label.name.toLowerCase() === name.toLowerCase()) ? [{ id: 'new', icon: 'plus', label: `New label “${name}”`, onSelect: () => onPick([...value, newLabel(name)]) }] : []),
  ]
}

export const sourceItems = (used: readonly string[], value: string, onPick: (source: string) => void) => (query: string): MenuItem[] => {
  const typed = oneLine(query).slice(0, 120)
  const all = [...new Set([...SOURCES, ...used.filter(Boolean)])]
  return [
    ...all.filter(name => matches(typed, [name])).map(name => ({ id: name, label: name, radio: true, checked: name === value, onSelect: () => onPick(name) })),
    ...(typed && !all.some(name => name.toLowerCase() === typed.toLowerCase()) ? [{ id: 'typed', icon: 'plus', label: `Use “${typed}”`, onSelect: () => onPick(typed) }] : []),
  ]
}

type ThemePick = { project: string; themes: readonly FeedbackTheme[]; items: () => readonly Feedback[]; onDone?: () => void }

const OPEN_FIRST: Record<FeedbackStatus, number> = { new: 0, planned: 1, done: 2, dismissed: 3 }

export const themeItems = ({ project, themes, items, onDone }: ThemePick) => (query: string): MenuItem[] => {
  const chosen = items()
  const name = oneLine(query)
  const [first] = chosen
  const together = first?.theme && chosen.every(item => item.theme === first.theme) ? first.theme : null
  const found = themes.filter(theme => matches(name, [theme.key, theme.title])).toSorted((a, b) => OPEN_FIRST[a.status] - OPEN_FIRST[b.status])
  const make = (title: string) => () => {
    void newThemeWith(project, title, chosen)
    onDone?.()
  }
  return [
    ...found.map(theme => ({
      id: theme.id, label: theme.title, iconNode: placeIcon(theme.status === 'new' ? 'themed' : theme.status), searchText: theme.title, trail: <span className="type-id">{theme.key}</span>, radio: true, checked: theme.id === together,
      onSelect: () => {
        if (theme.id !== together) putInTheme(chosen, theme)
        onDone?.()
      },
    })),
    ...(found.length ? [{ separator: true }] : []),
    { id: 'new', icon: 'plus', label: name ? `New theme “${name}”` : first ? `New theme “${first.title}”` : 'New theme', disabled: !name && !first, onSelect: make(name || first?.title || '') },
    ...(!name && chosen.some(item => item.theme) ? [{ id: 'out', icon: 'close', label: 'Take out of its theme', onSelect: () => { takeOut(chosen.filter(item => item.theme)); onDone?.() } }] : []),
  ]
}
