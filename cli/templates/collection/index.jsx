import { useState } from 'react'
import { Button, Collection, EmptyState, Field, FormDialog, Icon, Input, PrefixInput, Row, Text } from '../../design-system'
import { insert, patch, uid, useStore } from '../../lib/store.js'
import { storeKey } from './data.js'
import feature from './feature.json'

export const routes = [
  { path: feature.to, area: 'home', layout: 'home', Component: __FEATURE__Page },
]

function __FEATURE__Page() {
  const items = useStore(state => state[storeKey])
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState(null)
  const matches = items.filter(item => item.name.toLowerCase().includes(query.trim().toLowerCase()))
  const create = { label: 'New ' + feature.item, onClick: () => setDraft({ name: '' }) }
  const close = () => setDraft(null)

  function save() {
    const name = draft.name.trim()
    if (draft.id) patch(storeKey, draft.id, { name })
    else insert(storeKey, { id: uid(feature.key), name }, true)
    setQuery('')
    close()
  }

  const unchanged = draft && items.some(item => item.id === draft.id && item.name === draft.name.trim())
  return (
    <Collection title={<Text tone="heading" weight="medium" truncate>{feature.label}</Text>}
      create={items.length ? create : undefined}
      search={items.length > 0 && <PrefixInput bare icon="search" clearable aria-label="Filter by name"
        placeholder="Filter by name…" value={query} onChange={setQuery} />}>
      {!items.length ? (
        <EmptyState illustration="documents" title={'No ' + feature.label.toLowerCase() + ' yet'}>
          <Button kind="primary" onClick={create.onClick}>{create.label}</Button>
        </EmptyState>
      ) : !matches.length ? (
        <EmptyState variant="compact" title="No matches">
          <Button onClick={() => setQuery('')}>Clear filter</Button>
        </EmptyState>
      ) : matches.map(item => (
        <Row key={item.id} title={item.name} leading={<Icon name={feature.icon} />} onOpen={() => setDraft(item)} />
      ))}
      {draft && (
        <FormDialog title={draft.id ? 'Rename ' + feature.item : create.label} onClose={close}
          submitLabel={draft.id ? 'Save' : 'Create'} disabled={!draft.name.trim() || unchanged} onSubmit={save}>
          <Field label="Name" required>
            <Input autoFocus value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} />
          </Field>
        </FormDialog>
      )}
    </Collection>
  )
}
