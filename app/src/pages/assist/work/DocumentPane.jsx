import { useId, useLayoutEffect, useRef, useState } from 'react'
import { ActionMenu, Button, DURATION, EASE, IconButton, Panel, Tabs, Tooltip, WorkSpinner, reduced } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { getState, useStore } from '../../../lib/store.js'
import { DocumentSurface, documentMenuItems, documentRun, useSurfaceView } from '../../workspace/documents/index.js'
import './document-pane.css'
import { DETAILS } from './paneQuery.js'
import { documentMark } from '../../../lib/documentMark.js'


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

const MIN_TAB = 112
const TAB_GAP = 2
const MORE_MIN = 36
const MORE = MORE_MIN + 4

function fitTabs(ids, current, room) {
  const fit = Math.max(1, Math.floor((room + TAB_GAP) / (MIN_TAB + TAB_GAP)))
  if (ids.length <= fit) return ids
  const first = ids.slice(0, fit)
  return !current || first.includes(current) ? first : [...first.slice(0, fit - 1), current]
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

const FLIP_FADE = { duration: DURATION.base, easing: EASE.out }

function useFlipFade(box, view, pick) {
  const last = useRef(view)
  const chosen = useRef(false)
  useLayoutEffect(() => {
    if (view === last.current) return
    last.current = view
    if (chosen.current) {
      chosen.current = false
      return
    }
    if (!reduced()) box.current?.querySelector('.ds-body')?.animate({ opacity: [0, 1] }, FLIP_FADE)
  }, [box, view])
  return next => {
    if (next !== view) chosen.current = true
    pick(next)
  }
}

function PaneDocument({ doc, width, box, surface, history, onHistory, onAskLegan, onAskAbout }) {
  const [view, pick] = useSurfaceView(doc, { width })
  const chooseView = useFlipFade(box, view, pick)
  return (
    <DocumentSurface ref={surface} id={doc.id} view={view} onViewChange={chooseView} history={history} onHistoryChange={onHistory}
      ask={false} stopInReply onAskLegan={onAskLegan} onAskAbout={onAskAbout} onOpenPage={navigate} onPrint={() => navigate(`/document/${doc.id}?view=layout&print=1`)} />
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
  const strip = useRef(null)
  const stripWidth = useWidth(strip)
  const [detailsWidth, setDetailsWidth] = useState(0)
  useLayoutEffect(() => {
    const details = document.getElementById(`${panelId}-${DETAILS}`)
    if (details) setDetailsWidth(details.offsetWidth)
  }, [panelId, stripWidth])
  const ids = docs.map(d => d.id)
  const all = stripWidth == null || ids.length * (MIN_TAB + TAB_GAP) + detailsWidth + 4 <= stripWidth
  const shown = all ? ids : fitTabs(ids, tab, stripWidth - detailsWidth - MORE - 4 - 2 * TAB_GAP)
  const tabs = [
    ...docs.filter(d => shown.includes(d.id)).map(d => ({ id: d.id, icon: documentMark(d), label: <TabName doc={d} /> })),
    { id: DETAILS, icon: 'details', label: 'Details' },
  ]
  const choose = id => {
    surface.current?.flush()
    setHistory(null)
    onTab(id)
  }
  const chooseFromMenu = id => {
    choose(id)
    requestAnimationFrame(() => document.getElementById(`${panelId}-${id}`)?.focus())
  }
  const everyTab = () => [
    ...docs.map(d => ({ id: d.id, label: d.title || 'Untitled', icon: documentMark(d), radio: true, checked: d.id === tab, onSelect: () => chooseFromMenu(d.id) })),
    { id: DETAILS, label: 'Details', icon: 'details', radio: true, checked: tab === DETAILS, onSelect: () => chooseFromMenu(DETAILS) },
  ]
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
      <div ref={strip} className="dp-strip" style={{ '--dp-tab-min': MIN_TAB + 'px' }}>
        <Tabs className="dp-tabs" variant="compact" label="Documents and details" panelId={panelId} tabs={tabs} value={tab} onChange={choose} />
        {!all && (
          <ActionMenu label="More tabs" align="start" width={264} items={everyTab}>
            {props => (
              <Tooltip label="More tabs">
                <Button {...props} kind="ghost" size="sm" className="dp-more" aria-label={`${ids.length - shown.length} more tabs`}>+{ids.length - shown.length}</Button>
              </Tooltip>
            )}
          </ActionMenu>
        )}
      </div>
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
          ? <PaneDocument key={doc.id} doc={doc} width={width} box={body} surface={surface} history={history === doc.id}
            onHistory={open => setHistory(open ? doc.id : null)} onAskLegan={onAskLegan} onAskAbout={onAskAbout} />
          : details}
      </div>
    </Panel>
  )
}
