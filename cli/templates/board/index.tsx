import { useState } from 'react'
import {
  Board, BoardCard, BoardColumn, Button, Chip, Collection, ContextMenu,
  EmptyChord, EmptyState, Field, FormDialog, Input, PrefixInput, Select,
  StatusIcon, PRIORITIES, STATUSES, priorityLabel, statusLabel, toast, useHotkey,
} from '../../design-system/index.ts'
import { uid, useStore } from '../../lib/store.ts'
import { cardsOf, setCards } from './data.ts'
import type { Card } from './data.ts'
import feature from './feature.json' with { type: 'json' }

type Draft = { id?: string; title: string; status: string; priority: string }

const BOARD_STAGES = STATUSES.filter(s => ['todo', 'in-progress', 'in-review', 'done'].includes(s.id))
const STAGE_OPTIONS = BOARD_STAGES.map(s => ({ value: s.id, label: s.label }))
const PRIORITY_OPTIONS = PRIORITIES.map(p => ({ value: p.id, label: p.label, icon: p.icon }))

export const routes = [
  { path: feature.to, area: 'home', layout: 'home', Component: __FEATURE__Page },
]

function __FEATURE__Page() {
  const cards = useStore(cardsOf)
  const meId = useStore(state => state.session.me)
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)

  const openCreate = (status = 'todo') => setDraft({ title: '', status, priority: 'medium' })
  const close = () => setDraft(null)
  useHotkey('c', () => openCreate('todo'))

  const term = query.trim().toLowerCase()
  const matches = term ? cards.filter(card => (card.title + ' ' + card.code).toLowerCase().includes(term)) : cards

  function save() {
    if (!draft) return
    const title = draft.title.trim()
    if (draft.id) {
      const { id, status, priority } = draft
      setCards(cards => cards.map(card => card.id === id ? { ...card, title, status, priority } : card))
      toast('Saved ' + title)
    } else {
      const code = feature.key.slice(0, 3).toUpperCase() + '-' + (cards.length + 1)
      const card = {
        id: uid(feature.key),
        code,
        title,
        status: draft.status,
        priority: draft.priority,
        assignee: meId,
      }
      setCards(cards => [...cards, card])
      toast('Created ' + title)
    }
    setQuery('')
    close()
  }

  function moveCard(card: Card, status: string) {
    setCards(cards => cards.map(entry => entry.id === card.id ? { ...entry, status } : entry))
    toast('Moved ' + card.title + ' to ' + statusLabel(status))
  }

  function deleteCard(card: Card) {
    setCards(cards => cards.filter(entry => entry.id !== card.id))
    toast('Deleted ' + card.title)
  }

  const cardMenu = (card: Card) => [
    { id: 'edit', label: 'Edit…', icon: 'pencil', onSelect: () => setDraft({ ...card }) },
    { separator: true },
    ...BOARD_STAGES.filter(stage => stage.id !== card.status).map(stage => ({
      id: 'move-' + stage.id,
      label: 'Move to ' + stage.label,
      iconNode: <StatusIcon status={stage.id} />,
      onSelect: () => moveCard(card, stage.id),
    })),
    { separator: true },
    { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onSelect: () => deleteCard(card) },
  ]

  const unchanged = draft !== null && cards.some(card =>
    card.id === draft.id && card.title === draft.title.trim() && card.status === draft.status && card.priority === draft.priority,
  )

  return (
    <Collection contained title={feature.label}
      create={cards.length ? { label: 'New card', onClick: () => openCreate('todo') } : undefined}
      search={cards.length > 0 && (
        <PrefixInput bare icon="search" clearable aria-label="Filter cards"
          placeholder="Filter cards…" value={query} onChange={setQuery} />
      )}>
      {!cards.length ? (
        <EmptyState illustration="projects" title={'No ' + feature.label.toLowerCase() + ' cards yet'}
          text="Organize work across stages and move cards as progress happens.">
          <Button kind="primary" onClick={() => openCreate('todo')}>New card<EmptyChord keys={['C']} /></Button>
        </EmptyState>
      ) : !matches.length ? (
        <EmptyState variant="compact" illustration="filter" title="No matching cards"
          text="Try a different search term or clear the filter.">
          <Button onClick={() => setQuery('')}>Clear filter</Button>
        </EmptyState>
      ) : (
        <Board>
          {BOARD_STAGES.map(stage => {
            const stageCards = matches.filter(card => card.status === stage.id)
            return (
              <BoardColumn key={stage.id} title={stage.label} count={stageCards.length}
                glyph={<StatusIcon status={stage.id} />}
                onAdd={() => openCreate(stage.id)} addLabel="Add card" empty="No cards">
                {stageCards.map(card => (
                  <ContextMenu key={card.id} items={() => cardMenu(card)}>
                    <BoardCard id={card.code} title={card.title} status={card.status}
                      assignee={card.assignee ?? undefined}
                      chips={<Chip>{priorityLabel(card.priority)}</Chip>}
                      onClick={() => setDraft({ ...card })} />
                  </ContextMenu>
                ))}
              </BoardColumn>
            )
          })}
        </Board>
      )}
      {draft && (
        <FormDialog title={draft.id ? 'Edit card' : 'New card'} onClose={close}
          submitLabel={draft.id ? 'Save' : 'Create'} disabled={!draft.title.trim() || unchanged} onSubmit={save}>
          <Field label="Title" required>
            <Input autoFocus value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} />
          </Field>
          <Field label="Stage">
            <Select variant="field" ariaLabel="Stage" options={STAGE_OPTIONS}
              value={draft.status} onChange={status => setDraft({ ...draft, status })} />
          </Field>
          <Field label="Priority">
            <Select variant="field" ariaLabel="Priority" options={PRIORITY_OPTIONS}
              value={draft.priority} onChange={priority => setDraft({ ...draft, priority })} />
          </Field>
        </FormDialog>
      )}
    </Collection>
  )
}
