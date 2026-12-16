import { useRef, useState } from 'react'
import { Button, Field, FormDialog, Icon, IconButton, Input, Menu, openDialog, toast, usePopover } from '../../../design-system'
import { patch, uid, update } from '../../../lib/store.js'
import { HomeSection } from './Section.jsx'
import { addResource, defaultSection, moveSection, visibleResources, webLink } from './resourceState.js'

function LinkDialog({ close, onSave, link, location }) {
  const url = useRef(null)
  const [error, setError] = useState('')
  const save = event => {
    const fields = new FormData(event.currentTarget)
    const parsed = webLink(fields.get('url'))
    if (!parsed) {
      setError('Enter a full web address starting with https:// or http://.')
      url.current.focus()
      return
    }
    onSave({ id: link?.id || uid('link'), title: fields.get('title').trim() || parsed.host, url: parsed.href })
    close()
  }
  return (
    <FormDialog title={link ? 'Edit link' : 'Add link to ' + location} submitLabel={link ? 'Save' : 'Add link'} width={540}
      onClose={close} onSubmit={save}>
      <Field label="URL" error={error}>
        <Input ref={url} type="url" name="url" autoFocus placeholder="https://…" defaultValue={link?.url}
          onChange={() => setError('')} />
      </Field>
      <Field label="Title (optional)"><Input name="title" defaultValue={link?.title} /></Field>
    </FormDialog>
  )
}

function SectionDialog({ close, section, sections, change }) {
  const input = useRef(null)
  const [error, setError] = useState('')
  const save = () => {
    const name = input.current.value.trim()
    if (!name || sections.some(s => s.id !== section?.id && s.name.toLowerCase() === name.toLowerCase())) {
      setError(!name ? 'Enter a section name.' : 'Use a different name for this section.')
      input.current.focus()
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
      <Field label="Section name" error={error}>
        <Input ref={input} autoFocus maxLength={80} defaultValue={section?.name} onChange={() => setError('')} />
      </Field>
    </FormDialog>
  )
}

function Resource({ item, section, change }) {
  const menu = usePopover()
  const host = item.url && new URL(item.url).host
  const editItems = fn => change(list => list.map(s => s.id === section.id ? { ...s, items: fn(s.items) } : s))
  const edit = next => editItems(items => items.map(i => i.id === next.id ? next : i))
  const remove = () => {
    const index = section.items.findIndex(i => i.id === item.id)
    editItems(items => items.filter(i => i.id !== item.id))
    toast('Removed from ' + section.name, { action: 'Undo', onAction: () =>
      editItems(items => [...items.slice(0, index), section.items[index], ...items.slice(index)]) })
  }
  return (
    <li className="home-resource">
      <a href={item.url || '#/document/' + item.doc} target={item.url ? '_blank' : undefined} rel={item.url ? 'noreferrer' : undefined}>
        <Icon name={item.url ? 'link' : 'docRow'} /><span className="home-resource-name" title={item.title}>{item.title}</span>
        {host && item.title !== host && <small>{host}</small>}
      </a>
      <IconButton label={'Options for ' + item.title} icon="more" ref={menu.ref} size="sm"
        aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} />
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" width={184} items={[
        ...(item.url ? [{ id: 'edit', label: 'Edit link…', icon: 'edit',
          onSelect: () => openDialog(close => <LinkDialog link={item} onSave={edit} close={close} />) }] : []),
        { id: 'remove', label: 'Remove from section', onSelect: remove },
      ]} />}
    </li>
  )
}

function ResourceGroup({ section, sections, change, documents }) {
  const menu = usePopover()
  const index = sections.indexOf(section)
  const items = visibleResources(section, documents)
  const remove = () => {
    change(list => list.filter(s => s.id !== section.id))
    toast('Section removed', { action: 'Undo', onAction: () =>
      change(list => [...list.slice(0, index), section, ...list.slice(index)]) })
  }
  const collapse = open => change(list => list.map(s => s.id === section.id ? { ...s, collapsed: !open } : s))
  const move = step => change(list => moveSection(list, section.id, step))
  return (
    <HomeSection title={section.name} open={!section.collapsed} onChange={collapse} actions={<>
      <HomeAdd section={section} sections={sections} change={change} documents={documents} />
      <IconButton ref={menu.ref} icon="more" size="sm" label={section.name + ' section options'}
        aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} />
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" width={196} items={[
        { id: 'rename', label: 'Rename section…', onSelect: () => openDialog(close =>
          <SectionDialog section={section} sections={sections} change={change} close={close} />) },
        ...(index > 0 ? [{ id: 'up', label: 'Move up', onSelect: () => move(-1) }] : []),
        ...(index < sections.length - 1 ? [{ id: 'down', label: 'Move down', onSelect: () => move(1) }] : []),
        { id: 'remove', label: 'Remove section', danger: true, onSelect: remove },
      ]} />}
    </>}>
      {items.length ? <ul className="home-resource-list">{items.map(item =>
        <Resource key={item.id} item={item} section={section} change={change} />)}</ul>
        : <p className="home-hint">Use + to add a document or link.</p>}
    </HomeSection>
  )
}

function HomeAdd({ section, sections, change, documents, create, location, restore = [] }) {
  const menu = usePopover()
  const destination = section ?? defaultSection(sections)
  const add = item => change(list => addResource(list, destination?.id, item))
  const available = documents.filter(doc => !destination?.items.some(i => i.doc === doc.id))
  const items = [
    ...(!section ? [{ id: 'new', icon: 'docRow', label: 'New document', shortcut: 'N then D', onSelect: create }] : []),
    ...(available.length ? [{
      id: 'existing', icon: 'documents', label: 'Existing documents', submenuSearch: true, submenuWidth: 236,
      submenu: available.map(doc => ({ id: doc.id, icon: 'docRow', label: doc.title,
        onSelect: () => add({ id: uid('resource'), doc: doc.id }) })),
    }] : []),
    { id: 'link', icon: 'link', label: 'New link…', onSelect: () => openDialog(close =>
      <LinkDialog location={destination?.name || location} close={close} onSave={add} />) },
    ...(!section ? [{ id: 'section', icon: 'plus', label: 'New section', onSelect: () =>
      openDialog(close => <SectionDialog sections={sections} change={change} close={close} />) }] : []),
    ...(!section && restore.length ? [{ separator: true }, ...restore] : []),
  ]
  const props = { ref: menu.ref, 'aria-haspopup': 'menu', 'aria-expanded': menu.open, onClick: menu.toggle }
  return <>
    {section
      ? <IconButton {...props} size="sm" icon="plus" label={'Add to ' + section.name} />
      : <Button {...props} className="home-add" icon="plus" aria-label={'Add to ' + location + ' home'}><span>Add</span></Button>}
    {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} width={216} align="end" items={items} />}
  </>
}

// restore lists the parts of the page this person has hidden, so Add can bring them back.
export function homeResources({ workspace, team, documents, create, restore }) {
  const sections = (team || workspace).homeSections || []
  const change = fn => {
    const transform = owner => ({ homeSections: fn(owner.homeSections || []) })
    if (team) patch('teams', team.id, transform)
    else update(s => ({ workspace: { ...s.workspace, ...transform(s.workspace) } }))
  }
  const props = { documents, sections, change }
  return {
    add: <HomeAdd {...props} create={create} restore={restore} location={team?.name || 'workspace'} />,
    groups: sections.map(section => <ResourceGroup {...props} key={section.id} section={section} />),
  }
}
