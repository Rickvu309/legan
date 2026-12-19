import { useId, useLayoutEffect, useRef, useState } from 'react'
import { ActionMenu, IconButton, Panel, Tabs, WorkSpinner } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { getState, useStore } from '../../../lib/store.js'
import { DocumentSurface, documentMenuItems, documentRun, useSurfaceView } from '../../workspace/documents/index.js'
import './document-pane.css'
import { DETAILS } from './paneQuery.js'


function useWidth(ref) {
  const [width, setWidth] = useState(null)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return undefined
    const measure = () => setWidth(node.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [ref])
  return width
}

function useOverflow(ref, text) {
  const [over, setOver] = useState(false)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return undefined
    const measure = () => setOver(node.scrollWidth - node.clientWidth > 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    if (node.parentElement) observer.observe(node.parentElement)
    let live = true
    document.fonts?.ready.then(() => { if (live) measure() })
    return () => {
      live = false
      observer.disconnect()
    }
  }, [ref, text])
  return over
}

function TabName({ doc }) {
  const working = useStore(s => !!documentRun(s, doc.id))
  const name = useRef(null)
  const title = doc.title || 'Untitled'
  const over = useOverflow(name, title)
  return (
    <>
      <span ref={name} className="dp-tab-name" data-overflow={over || undefined}>{title}</span>
      {working && <WorkSpinner label="Legan is working on it" className="dp-tab-busy" />}
    </>
  )
}

function PaneDocument({ doc, width, surface, history, onHistory, onAskLegan, onAskAbout }) {
  const [view, chooseView] = useSurfaceView(doc, { width })
  return (
    <DocumentSurface ref={surface} id={doc.id} view={view} onViewChange={chooseView} history={history} onHistoryChange={onHistory}
      ask={false} stopInReply onAskLegan={onAskLegan} onAskAbout={onAskAbout} onOpenPage={navigate} />
  )
}

export function DocumentPane({ docs, tab, onTab, expanded, onExpand, onClose, narrow, onAskLegan, onAskAbout, details }) {
  const panelId = useId()
  const body = useRef(null)
  const surface = useRef(null)
  const width = useWidth(body)
  const [history, setHistory] = useState(null)
  const doc = docs.find(d => d.id === tab)
  useLayoutEffect(() => {
    const selected = document.getElementById(`${panelId}-${tab}`)
    const strip = selected?.parentElement
    if (!strip) return
    const start = selected.offsetLeft - strip.offsetLeft
    if (start < strip.scrollLeft) strip.scrollLeft = start
    else if (start + selected.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = start + selected.offsetWidth - strip.clientWidth
  }, [panelId, tab])
  const tabs = [
    ...docs.map(d => ({ id: d.id, icon: d.kind === 'deck' ? 'deck' : 'docRow', label: <TabName doc={d} /> })),
    { id: DETAILS, icon: 'details', label: 'Details' },
  ]
  const choose = id => {
    surface.current?.flush()
    setHistory(null)
    onTab(id)
  }
  const menu = () => {
    const current = getState().documents.find(d => d.id === tab)
    if (!current) return []
    return documentMenuItems(current, {
      flush: () => surface.current?.flush(),
      onFill: () => surface.current?.flagMissingFields(),
      onPrint: () => navigate(`/document/${current.id}?view=layout&print=1`),
      onHistory: () => setHistory(current.id),
    })
  }
  const title = (
    <>
      {narrow && <IconButton icon="arrowLeft" label="Back to chat" autoFocus onClick={onClose} />}
      <Tabs className="dp-tabs" variant="compact" label="Documents and details" panelId={panelId} tabs={tabs} value={tab} onChange={choose} />
    </>
  )
  const actions = (
    <span className="dp-acts">
      {doc && <IconButton icon="asOpenOut" label="Open as page" onClick={() => navigate('/document/' + doc.id)} />}
      {doc && <ActionMenu label="Document options" size="md" align="end" width={232} items={menu} />}
      {!narrow && <IconButton icon={expanded ? 'collapse' : 'expand'} label={expanded ? 'Collapse pane' : 'Expand pane'} keys={expanded ? 'Esc' : undefined} onClick={() => onExpand(!expanded)} />}
      {!narrow && <IconButton icon="close" label="Close pane" keys={expanded ? undefined : 'Esc'} onClick={onClose} />}
    </span>
  )
  return (
    <Panel as="aside" className="as-art dp" aria-label={docs.length ? 'Document pane' : 'Session details'} title={title} actions={actions} bodyClassName="dp-body">
      <div ref={body} role="tabpanel" id={panelId} aria-labelledby={`${panelId}-${tab}`} className="dp-panel" data-split-hold>
        {doc
          ? <PaneDocument key={doc.id} doc={doc} width={width} surface={surface} history={history === doc.id}
            onHistory={open => setHistory(open ? doc.id : null)} onAskLegan={onAskLegan} onAskAbout={onAskAbout} />
          : details}
      </div>
    </Panel>
  )
}
