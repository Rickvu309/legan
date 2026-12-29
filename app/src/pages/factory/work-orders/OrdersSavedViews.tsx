import { useState } from 'react'
import { Button, Field, FormDialog, IconButton, Input, Menu, openDialog, toast, Tooltip, useCut, usePopover } from '../../../design-system/index.ts'
import type { MenuItem } from './menus.tsx'
import type { OrdersView } from './view.ts'
import './orders-icons.ts'

const LONGEST = 60

type NameProps = { title: string; submit: string; name: string; onSave: (name: string) => void; onClose: () => void }

function NameDialog({ title, submit, name, onSave, onClose }: NameProps) {
  const [text, setText] = useState(name)
  return (
    <FormDialog title={title} submitLabel={submit} width={420} disabled={!text.trim()} onClose={onClose} onSubmit={() => { onSave(text.trim()); onClose() }}>
      <Field label="Name"><Input autoFocus value={text} maxLength={LONGEST} placeholder="Ready for this phase" onChange={event => setText(event.target.value)} /></Field>
    </FormDialog>
  )
}

const askName = (props: Omit<NameProps, 'onClose'>) => { openDialog(close => <NameDialog {...props} onClose={close} />) }

export function OrdersSavedViews({ views, narrow }: { views: OrdersView; narrow: boolean }) {
  const { open, ref, anchor, toggle, close } = usePopover<HTMLButtonElement>()
  const { saved, using, changed } = views
  const [nameRef, cut] = useCut<HTMLSpanElement>()
  const save = () => askName({ title: 'Save view', submit: 'Save view', name: '', onSave: name => { views.save(name); toast('View saved') } })
  const items: MenuItem[] = [
    ...saved.map(one => ({ id: one.id, label: one.name, searchText: one.name, icon: 'woBookmark', radio: true, checked: one.id === using?.id, onSelect: () => views.open(one.id) })),
    ...(saved.length ? [{ separator: true }] : []),
    ...(using && changed ? [{ id: 'keep', label: 'Save changes', icon: 'check', onSelect: () => { views.saveChanges(); toast('Changes saved') } }] : []),
    ...(changed ? [{ id: 'reset', label: using ? 'Reset to the saved view' : 'Reset view', icon: 'back', onSelect: views.reset }] : []),
    { id: 'new', label: using ? 'Save as new view…' : 'Save view…', icon: 'plus', onSelect: save },
    ...(using ? [
      { separator: true },
      { id: 'rename', label: 'Rename…', icon: 'pencil', onSelect: () => askName({ title: 'Rename view', submit: 'Rename', name: using.name, onSave: name => views.rename(using.id, name) }) },
      { id: 'stop', label: 'Stop using this view', icon: 'close', onSelect: () => views.open(null) },
      { id: 'delete', label: 'Delete view', icon: 'trash', danger: true, onSelect: () => { toast('View deleted', { action: 'Undo', onAction: views.remove(using.id) }) } },
    ] : []),
  ]
  const name = using ? `Saved view: ${using.name}${changed ? ', changed' : ''}` : 'Saved views'
  const shared = { ref, onClick: toggle, 'aria-haspopup': 'menu', 'aria-expanded': open } as const
  return (
    <>
      {using && !narrow ? (
        <span className="ob-view">
          <Tooltip label={cut && !open ? using.name : ''}>
            <Button {...shared} icon="woBookmark" aria-label={name}><span ref={nameRef} className="ob-view-name">{using.name}</span>{changed && <span className="ob-changed" />}</Button>
          </Tooltip>
          <IconButton size="sm" icon="close" label="Stop using this view" onClick={() => views.open(null)} />
        </span>
      ) : (
        <span className="ob-bookmark"><IconButton {...shared} kind="secondary" icon="woBookmark" label={name} />{using && <span className="ob-changed" data-on={changed || undefined} />}</span>
      )}
      {open && <Menu anchor={anchor} onClose={close} items={items} label="Saved views" search={saved.length > 8} />}
    </>
  )
}
