import { useRef, useState, type ComponentProps, type SubmitEvent } from 'react'
import type { Doc, HomeLinkResource, HomeResource, HomeSection as Section, Team, Workspace } from '../../../../../shared/index.ts'
import { ActionMenu, Button, Field, FormDialog, Icon, IconButton, Input, Menu, openDialog, toast, usePopover } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { patch, uid, update } from '../../../lib/store.ts'
import { HomeSection } from './Section.tsx'
import { addResource, defaultSection, moveSection, visibleResources, webLink } from './resourceState.ts'

type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>[number]
type ShownResource = ReturnType<typeof visibleResources>[number]
type Change = (fn: (list: Section[]) => Section[]) => void

type LinkDialogProps = {
  close: () => void
  onSave: (item: HomeLinkResource) => void
  link?: ShownResource | undefined
  location?: string | undefined
}

function LinkDialog({ close, onSave, link, location }: LinkDialogProps) {
  const url = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const save = (event: SubmitEvent<HTMLElement>) => {
    const fields = new FormData(event.currentTarget as HTMLFormElement)
    const parsed = webLink(fields.get('url'))
    if (!parsed) {
      setError('Enter a full web address starting with https:// or http://.')
      url.current!.focus()
      return
    }
    onSave({ id: link?.id || uid('link'), title: (fields.get('title') as string).trim() || parsed.host, url: parsed.href })
    close()
  }
  return (
    <FormDialog title={link ? 'Edit link' : 'Add link to ' + location} submitLabel={link ? 'Save' : 'Add link'} width={540}
      onClose={close} onSubmit={save}>
      <Field label="URL" error={error} required>
        <Input ref={url} type="url" name="url" autoFocus placeholder="https://…" defaultValue={link?.url}
          onChange={() => setError('')} />
      </Field>
      <Field label="Title (optional)"><Input name="title" defaultValue={link?.title} /></Field>
    </FormDialog>
  )
}

type SectionDialogProps = {
  close: () => void
  section?: Section | undefined
  sections: Section[]
  change: Change
}

function SectionDialog({ close, section, sections, change }: SectionDialogProps) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const save = () => {
    const name = input.current!.value.trim()
    if (!name || sections.some(s => s.id !== section?.id && s.name.toLowerCase() === name.toLowerCase())) {
      setError(!name ? 'Enter a section name.' : 'Use a different name for this section.')
      input.current!.focus()
      return
    }
    change(list => section
      ? list.map(s => s.id === section.id ? { ...s, name } : s)
      : [...list, { id: uid('section'), name, items: [] }])
    close()
  }
  return (
    <FormDialog title={section ? 'Rename section' : 'New section'} submitLabel={section ? 'Save' : 'Add section'}
      width={420} onClose={close} onSubmit={save}>
      <Field label="Section name" error={error} required>
        <Input ref={input} autoFocus maxLength={80} defaultValue={section?.name} onChange={() => setError('')} />
      </Field>
    </FormDialog>
  )
}

function Resource({ item, section, change }: { item: ShownResource; section: Section; change: Change }) {
  const host = item.url && new URL(item.url).host
  const editItems = (fn: (items: HomeResource[]) => HomeResource[]) => change(list => list.map(s => s.id === section.id ? { ...s, items: fn(s.items) } : s))
  const edit = (next: HomeLinkResource) => editItems(items => items.map(i => i.id === next.id ? next : i))
  const remove = () => {
    const index = section.items.findIndex(i => i.id === item.id)
    editItems(items => items.filter(i => i.id !== item.id))
    toast('Removed from ' + section.name, { action: 'Undo', onAction: () =>
      editItems(items => [...items.slice(0, index), section.items[index]!, ...items.slice(index)]) })
  }
  return (
    <li className="home-resource">
      <a href={item.url || hrefTo('/document/' + item.doc)} target={item.url ? '_blank' : undefined} rel={item.url ? 'noreferrer' : undefined}>
        <Icon name={item.url ? 'link' : 'docRow'} /><span className="home-resource-name" title={item.title}>{item.title}</span>
        {host && item.title !== host && <small>{host}</small>}
      </a>
      <ActionMenu label={'Options for ' + item.title} align="end" width={184} items={() => [
        ...(item.url ? [{ id: 'edit', label: 'Edit link…', icon: 'edit',
          onSelect: () => openDialog(close => <LinkDialog link={item} onSave={edit} close={close} />) }] : []),
        { id: 'remove', label: 'Remove from section', onSelect: remove },
      ]} />
    </li>
  )
}

type GroupProps = { section: Section; sections: Section[]; change: Change; documents: Doc[] }

function ResourceGroup({ section, sections, change, documents }: GroupProps) {
  const index = sections.indexOf(section)
  const items = visibleResources(section, documents)
  const remove = () => {
    change(list => list.filter(s => s.id !== section.id))
    toast('Section removed', { action: 'Undo', onAction: () =>
      change(list => [...list.slice(0, index), section, ...list.slice(index)]) })
  }
  const collapse = (open: boolean) => change(list => list.map(s => s.id === section.id ? { ...s, collapsed: !open } : s))
  const move = (step: number) => change(list => moveSection(list, section.id, step))
  return (
    <HomeSection title={section.name} open={!section.collapsed} onChange={collapse} actions={<>
      <HomeAdd section={section} sections={sections} change={change} documents={documents} />
      <ActionMenu label={section.name + ' section options'} align="end" width={196} items={() => [
        { id: 'rename', label: 'Rename section…', onSelect: () => openDialog(close =>
          <SectionDialog section={section} sections={sections} change={change} close={close} />) },
        ...(index > 0 ? [{ id: 'up', label: 'Move up', onSelect: () => move(-1) }] : []),
        ...(index < sections.length - 1 ? [{ id: 'down', label: 'Move down', onSelect: () => move(1) }] : []),
        { id: 'remove', label: 'Remove section', danger: true, onSelect: remove },
      ]} />
    </>}>
      {items.length ? <ul className="home-resource-list">{items.map(item =>
        <Resource key={item.id} item={item} section={section} change={change} />)}</ul>
        : <p className="home-hint">Use + to add a document or link.</p>}
    </HomeSection>
  )
}

type HomeAddProps = {
  section?: Section | undefined
  sections: Section[]
  change: Change
  documents: Doc[]
  create?: (() => void) | undefined
  location?: string | undefined
  restore?: MenuItem[] | undefined
  arranged?: boolean
}

function HomeAdd({ section, sections, change, documents, create, location, restore = [], arranged = true }: HomeAddProps) {
  const menu = usePopover<HTMLButtonElement>()
  const destination = section ?? defaultSection(sections)
  const add = (item: HomeResource) => change(list => addResource(list, destination?.id, item))
  const available = documents.filter(doc => !destination?.items.some(i => 'doc' in i && i.doc === doc.id))
  const items: MenuItem[] = [
    ...(!section ? [{ id: 'new', icon: 'docRow', label: 'New document', shortcut: 'N then D', onSelect: create }] : []),
    ...(arranged && available.length ? [{
      id: 'existing', icon: 'documents', label: 'Existing documents', submenuSearch: true, submenuWidth: 236,
      submenu: available.map(doc => ({ id: doc.id, icon: 'docRow', label: doc.title,
        onSelect: () => add({ id: uid('resource'), doc: doc.id }) })),
    }] : []),
    ...(arranged ? [{ id: 'link', icon: 'link', label: 'New link…', onSelect: () => openDialog(close =>
      <LinkDialog location={destination?.name || location} close={close} onSave={add} />) }] : []),
    ...(arranged && !section ? [{ id: 'section', icon: 'plus', label: 'New section', onSelect: () =>
      openDialog(close => <SectionDialog sections={sections} change={change} close={close} />) }] : []),
    ...(!section && restore.length ? [{ separator: true }, ...restore] : []),
  ]
  const props = { ref: menu.ref, 'aria-haspopup': 'menu' as const, 'aria-expanded': menu.open, onClick: menu.toggle }
  return <>
    {section
      ? <IconButton {...props} size="sm" icon="plus" label={'Add to ' + section.name} />
      : <Button {...props} className="home-add" icon="plus" aria-label={'Add to ' + location + ' home'}><span>Add</span></Button>}
    {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} width={216} align="end" items={items} />}
  </>
}

type HomeResourcesOptions = {
  workspace: Workspace
  team?: Team | undefined
  documents: Doc[]
  create: () => void
  restore: MenuItem[]
  arranged: boolean
}

export function homeResources({ workspace, team, documents, create, restore, arranged }: HomeResourcesOptions) {
  const sections = arranged ? (team || workspace).homeSections || [] : []
  const change: Change = fn => {
    const transform = (owner: Team | Workspace) => ({ homeSections: fn(owner.homeSections || []) })
    if (team) patch('teams', team.id, transform)
    else update(s => ({ workspace: { ...s.workspace, ...transform(s.workspace) } }))
  }
  const props = { documents, sections, change }
  return {
    add: <HomeAdd {...props} create={create} restore={restore} arranged={arranged} location={team?.name || 'workspace'} />,
    groups: sections.map(section => <ResourceGroup {...props} key={section.id} section={section} />),
  }
}
