import { useState } from 'react'
import {
  ActionMenu, ActivityItem, ActivityTimeline, Avatar, Button, Composer, Crumbs, DetailView,
  EmptyState, Panel, PriorityIcon, PropertyList, PropertyRow, PropertySection,
  StatusIcon, Text, Textarea, PRIORITIES, STATUSES, confirmDialog, copyWithToast,
  priorityLabel, statusLabel, toast,
} from '../../design-system'
import { uid, update, useStore } from '../../lib/store.ts'
import { storeKey } from './data.js'
import feature from './feature.json'

export const routes = [
  { path: feature.to, area: 'home', layout: 'home', Component: __FEATURE__Page },
]

function __FEATURE__Page() {
  const record = useStore(state => state[storeKey])
  const meId = useStore(state => state.session.me)
  const [note, setNote] = useState('')

  function patchRecord(changes) {
    update(state => ({ [storeKey]: { ...state[storeKey], ...changes, updated: 'Just now' } }))
  }

  function createStarter() {
    update({
      [storeKey]: {
        id: uid(feature.key),
        title: feature.label + ' brief',
        description: 'Capture key context, review open decisions and share updates with the team.',
        status: 'todo',
        priority: 'medium',
        updated: 'Just now',
        activity: [{ id: uid('act'), who: meId, action: 'created this brief', time: 'Just now' }],
      },
    })
    toast('Created ' + feature.label.toLowerCase() + ' brief')
  }

  function deleteRecord() {
    confirmDialog({
      title: 'Delete “' + record.title + '”?',
      body: 'The brief, its properties and its activity are removed for everyone.',
      confirm: 'Delete brief',
      danger: true,
      onConfirm: () => {
        update({ [storeKey]: null })
        toast('Brief deleted')
      },
    })
  }

  function postComment(body) {
    const text = body.trim()
    if (!text) return
    update(state => ({
      [storeKey]: {
        ...state[storeKey],
        updated: 'Just now',
        activity: [...state[storeKey].activity, { id: uid('act'), who: meId, text, time: 'Just now' }],
      },
    }))
    setNote('')
    toast('Comment posted')
  }

  const headerTitle = (
    <Crumbs items={[{ label: feature.label }, ...(record ? [{ label: record.title }] : [])]} />
  )

  if (!record) {
    return (
      <Panel title={headerTitle}>
        <EmptyState illustration="documents" title={'No ' + feature.label.toLowerCase() + ' yet'}
          text="Create a brief to track properties, notes and activity in one view.">
          <Button kind="primary" onClick={createStarter}>Create brief</Button>
        </EmptyState>
      </Panel>
    )
  }

  return (
    <Panel title={headerTitle} actions={(
      <ActionMenu label="Brief actions" size="md" items={[
        { id: 'copy', label: 'Copy title', icon: 'copy', onSelect: () => copyWithToast(record.title, 'Title copied') },
        { separator: true },
        { id: 'delete', label: 'Delete brief', icon: 'trash', danger: true, onSelect: deleteRecord },
      ]} />
    )}>
      <DetailView
        header={<Text as="h1" variant="title" tone="heading" className="type-title">{record.title}</Text>}
        inspector={(
          <PropertyList>
            <PropertySection title="Properties">
              <ActionMenu label="Change status" align="start" width={240} items={STATUSES.map(status => ({
                id: status.id,
                label: status.label,
                iconNode: <StatusIcon status={status.id} />,
                checked: record.status === status.id,
                radio: true,
                onSelect: () => { patchRecord({ status: status.id }); toast('Status set to ' + status.label) },
              }))}>
                <PropertyRow icon={<StatusIcon status={record.status} />} label="Status">{statusLabel(record.status)}</PropertyRow>
              </ActionMenu>
              <ActionMenu label="Change priority" align="start" width={240} items={PRIORITIES.map(priority => ({
                id: priority.id,
                label: priority.label,
                icon: priority.icon,
                checked: record.priority === priority.id,
                radio: true,
                onSelect: () => { patchRecord({ priority: priority.id }); toast('Priority set to ' + priority.label) },
              }))}>
                <PropertyRow icon={<PriorityIcon priority={record.priority} />} label="Priority">{priorityLabel(record.priority)}</PropertyRow>
              </ActionMenu>
              <PropertyRow icon="calendar" label="Updated">{record.updated}</PropertyRow>
            </PropertySection>
          </PropertyList>
        )}
        footer={(
          <ActivityTimeline title="Activity"
            footer={(
              <Composer variant="comment" value={note} onChange={setNote} onSubmit={postComment}
                placeholder="Leave a comment…" submitLabel="Post" leading={<Avatar id={meId} size={18} />} />
            )}>
            {record.activity.map(entry => (
              <ActivityItem key={entry.id} actor={entry.who} action={entry.action} time={entry.time}>
                {entry.text}
              </ActivityItem>
            ))}
          </ActivityTimeline>
        )}>
        <Textarea bare autoSize className="type-reading" rows={2} aria-label="Description"
          placeholder="Add a description…" value={record.description}
          onChange={event => patchRecord({ description: event.target.value })} />
      </DetailView>
    </Panel>
  )
}
