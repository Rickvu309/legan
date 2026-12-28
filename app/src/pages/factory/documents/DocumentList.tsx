import { useEffect, useMemo, useRef, useState } from 'react'
import type { Project, ProjectFile } from '../../../../../shared/index.ts'
import { Avatar, Button, Crumbs, EmptyState, GroupHead, Icon, Menu, Panel, Row, SegmentedControl, VirtualList, useHotkey, usePopover } from '../../../design-system/index.ts'
import { FileRow, openFilePreview } from '../../../lib/files/FileView.tsx'
import { kindOf } from '../../../lib/files/files.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { AgentButton } from '../../../shell/AgentButton.tsx'
import { personOf } from '../../workspace/documents/index.ts'
import { useNewDocumentItems } from '../../workspace/documents/pages.ts'
import { dayText } from '../kit/kinds.ts'
import { useShortList } from '../kit/ShortList.tsx'
import { documentRows, documentsPath, editorOf, type DocumentOrder, type DocumentRow } from './model.ts'
import { editedText, storeOrder, storedOrder, useDocumentTree } from './useDocuments.ts'
import { DropPlace, UploadLine, useUploads } from './Uploads.tsx'
import './documents.css'

const VIRTUAL_OVER = 60
const DEEPEST = 5
const FEW = 6
const FIRST_FILES = 20
const ORDERS = [{ id: 'newest', label: 'Newest' }, { id: 'name', label: 'A to Z' }]

export function DocumentList({ project }: { project: Project }) {
  const [order, setOrder] = useState(storedOrder)
  const tree = useDocumentTree(project, order)
  const rows = useMemo(() => documentRows(tree), [tree])
  const files = project.files ?? []
  const { uploads, over, choose: upload, picker, zone } = useUploads(project.id)
  const [focused, setFocused] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (focused) list.current?.querySelector<HTMLElement>(`[data-document="${CSS.escape(focused)}"] a.title`)?.focus({ preventScroll: true })
  }, [focused])
  const at = rows.findIndex(one => one.id === focused)
  const go = (to: number) => setFocused(rows[Math.max(0, Math.min(rows.length - 1, to))]?.id ?? null)
  useHotkey('j|arrowdown', () => go(at + 1))
  useHotkey('k|arrowup', () => go(at - 1))
  useHotkey('enter|o', () => navigate(rows[at]!.to), { enabled: at >= 0 })
  const choose = (next: string) => {
    const picked: DocumentOrder = next === 'name' ? 'name' : 'newest'
    storeOrder(picked)
    setOrder(picked)
  }
  return (
    <Panel title={<Crumbs items={[{ label: 'Documents' }]} />} actions={<><NewDocument project={project.id} onUpload={upload} /><AgentButton context={{ type: 'project', id: project.id }} /></>}
      toolbar={rows.length > 1 && <SegmentedControl label="Order" variant="pills" value={order} onChange={choose} options={ORDERS} />}>
      {!rows.length && (
        <EmptyState variant="compact" illustration="documents" title="No documents yet" text="Keep the research, notes and briefs behind this project here.">
          <Button kind="primary" onClick={() => navigate(documentsPath(project.id, 'new'))}>New document</Button>
        </EmptyState>
      )}
      <div className="fac-doc-list" data-over={over || undefined} {...zone}>
        {picker}
        {!!rows.length && (
          <div ref={list} role="group" aria-label="Documents">
            <VirtualList items={rows} itemKey={one => one.id} threshold={VIRTUAL_OVER} activeKey={focused}
              renderItem={one => <DocumentLine key={one.id} row={one} focused={one.id === focused} />} />
          </div>
        )}
        {(!!files.length || !!uploads.length) && <Files files={files} uploads={uploads} />}
        {files.length + rows.length <= FEW && <DropPlace onChoose={upload}>Drop files here, such as a brief or a price list. Legan reads them in every chat about this project. It reads a document when you add it to the chat.</DropPlace>}
      </div>
    </Panel>
  )
}

function NewDocument({ project, onUpload }: { project: string; onUpload: () => void }) {
  const menu = usePopover<HTMLButtonElement>()
  const items = useNewDocumentItems({ project }, () => navigate(documentsPath(project, 'new')), id => id && navigate(documentsPath(project, id)))
  return (
    <>
      <Button ref={menu.ref} kind="primary" icon="plus" aria-label="New document" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}><span className="fac-doc-new">New document</span></Button>
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" width={264} label="New document" items={[{ id: 'upload', label: 'Upload files…', icon: 'attach', onSelect: onUpload }, { separator: true }, ...items]} />}
    </>
  )
}

function DocumentLine({ row, focused }: { row: DocumentRow; focused: boolean }) {
  const people = useStore(s => s.people)
  const workspace = useStore(s => s.workspace)
  const me = useStore(s => s.session.me)
  const { person, name } = personOf(editorOf(row.doc), people, me, workspace)
  return (
    <Row className="fac-doc-row" data-document={row.id} title={row.label} to={row.to} focused={focused} depth={Math.min(row.depth, DEEPEST)} last={row.last} leading={<Icon name={row.icon} />}
      trailing={(
        <span className="fac-doc-end">
          {row.doc.draft && <span className="fac-doc-private"><Icon name="shield" /><span>Private draft</span></span>}
          {person && <span className="fac-doc-who"><Avatar person={person} size={16} /><span>{name}</span></span>}
          <span className="fac-doc-when">{editedText(row.doc)}</span>
        </span>
      )} />
  )
}

function Files({ files, uploads }: { files: readonly ProjectFile[]; uploads: ReturnType<typeof useUploads>['uploads'] }) {
  const [open, setOpen] = useState(true)
  const { shown, more } = useShortList(files, { first: FIRST_FILES })
  return (
    <div role="group" aria-label="Files" className="fac-doc-files">
      <GroupHead label="Files" count={files.length} open={open} onToggle={() => setOpen(on => !on)} />
      {uploads.map(one => <UploadLine key={one.id} upload={one} />)}
      {open && <>{shown.map(file => <FileLine key={file.id} file={file} />)}{more}</>}
    </div>
  )
}

function FileLine({ file }: { file: ProjectFile }) {
  const people = useStore(s => s.people)
  const workspace = useStore(s => s.workspace)
  const me = useStore(s => s.session.me)
  const { person, name } = personOf(file.addedBy === 'me' ? me : file.addedBy, people, me, workspace)
  const added = dayText(file.addedAt)
  const open = () => openFilePreview({ fileId: file.fileId, name: file.name, size: file.size, kind: kindOf(file.name), text: file.text, lines: file.excerpt, meta: person ? `Added ${added} by ${name}` : `Added ${added}` })
  return (
    <div className="fac-doc-file">
      <FileRow variant="plain" file={file} used={file.usedByLegan} onOpen={open} />
      <span className="fac-doc-end">
        {person && <span className="fac-doc-who"><Avatar person={person} size={16} /><span>{name}</span></span>}
        <span className="fac-doc-when">{added}</span>
      </span>
    </div>
  )
}
