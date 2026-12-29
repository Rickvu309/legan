import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import type { Doc } from '../../../../../shared/index.ts'
import { ActionMenu, Button, DURATION, EASE, IconButton, Panel, Tabs, Tooltip, WorkSessionMark, WorkSpinner, reduced, useCut } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { getState, useStore } from '../../../lib/store.ts'
import { DocumentSurface, documentMenuItems, documentRun, useSurfaceView } from '../../workspace/documents/index.ts'
import './document-pane.css'
import type { Building } from './buildingDeck.ts'
import { DETAILS } from './paneQuery.ts'
import { useWaiting } from '../../../lib/waiting/waiting.ts'
import { documentMark } from '../../../lib/documentMark.ts'

type Surface = { flush: () => void; flagMissingFields: () => void }

type Reference = { label: string; text: string; documentId: string }

type PaneDocumentProps = {
  doc: Doc
  building: Building | null
  width: number | null
  box: RefObject<HTMLElement | null>
  surface: RefObject<Surface | null>
  history: boolean
  onHistory: (open: boolean) => void
  onAskLegan: () => void
  onAskAbout?: ((reference: Reference) => void) | undefined
}

type Props = {
  docs: Doc[]
  building?: Building | null
  tab: string
  onTab: (id: string) => void
  expanded: boolean
  onExpand: (expanded: boolean) => void
  onClose: () => void
  onGone?: () => void
  narrow?: boolean
  onAskLegan: () => void
  onAskAbout?: (reference: Reference) => void
  details?: ReactNode
}

function useWidth(ref: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState<number | null>(null)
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

const MIN_TAB = 112
const TAB_GAP = 2
const MORE_MIN = 36
const MORE = MORE_MIN + 4

function fitTabs(ids: string[], current: string, room: number) {
  const fit = Math.max(1, Math.floor((room + TAB_GAP) / (MIN_TAB + TAB_GAP)))
  if (ids.length <= fit) return ids
  const first = ids.slice(0, fit)
  return !current || first.includes(current) ? first : [...first.slice(0, fit - 1), current]
}

function TabName({ doc, making }: { doc: Doc; making: boolean }) {
  const run = useStore(s => documentRun(s, doc.id))
  const waiting = useWaiting(run)
  const [name, over] = useCut()
  const title = doc.title || 'Untitled'
  return (
    <>
      <span ref={name} className="dp-tab-name" data-overflow={over || undefined}>{title}</span>
      {waiting ? <span role="img" aria-label={waiting.label} title={waiting.label} className="dp-tab-busy"><WorkSessionMark status="waiting" /></span>
        : (run || making) && <WorkSpinner label="Legan is working on it" className="dp-tab-busy" />}
    </>
  )
}

const FLIP_FADE = { duration: DURATION.base, easing: EASE.out }

function useFlipFade<V>(box: RefObject<HTMLElement | null>, view: V, pick: (next: V) => void) {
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
  return (next: V) => {
    if (next !== view) chosen.current = true
    pick(next)
  }
}

function PaneDocument({ doc, building, width, box, surface, history, onHistory, onAskLegan, onAskAbout }: PaneDocumentProps) {
  const [view, pick] = useSurfaceView(doc, { width })
  const chooseView = useFlipFade(box, view, pick)
  return (
    <DocumentSurface ref={surface} id={doc.id} liveDeck={building} view={view} onViewChange={chooseView} history={history} onHistoryChange={onHistory}
      ask={false} stopInReply onAskLegan={onAskLegan} onAskAbout={onAskAbout} onOpenPage={navigate} onPrint={() => navigate(`/document/${doc.id}?view=layout&print=1`)} />
  )
}

export function DocumentPane({ docs, building = null, tab, onTab, expanded, onExpand, onClose, onGone, narrow, onAskLegan, onAskAbout, details }: Props) {
  const panelId = useId()
  const body = useRef<HTMLDivElement>(null)
  const surface = useRef<Surface>(null)
  const width = useWidth(body)
  const [history, setHistory] = useState<string | null>(null)
  const doc = docs.find(d => d.id === tab)
  const making = building?.doc.id ?? null
  const saved = useStore(s => s.documents.some(d => d.id === tab))
  const selectedDeck = useRef<string | null>(null)
  useLayoutEffect(() => {
    const previous = selectedDeck.current
    selectedDeck.current = saved && doc?.kind === 'deck' ? tab : null
    if (previous && previous !== selectedDeck.current && !getState().documents.some(d => d.id === previous)) onGone?.()
  }, [saved, doc, tab, onGone])
  useLayoutEffect(() => {
    const selected = document.getElementById(`${panelId}-${tab}`)
    const strip = selected?.parentElement
    if (!strip) return
    const start = selected.offsetLeft - strip.offsetLeft
    if (start < strip.scrollLeft) strip.scrollLeft = start
    else if (start + selected.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = start + selected.offsetWidth - strip.clientWidth
  }, [panelId, tab])
  const strip = useRef<HTMLDivElement>(null)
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
    ...docs.filter(d => shown.includes(d.id)).map(d => ({ id: d.id, icon: documentMark(d), label: <TabName doc={d} making={d.id === making && !building?.note} /> })),
    { id: DETAILS, icon: 'details', label: 'Details' },
  ]
  const choose = (id: string) => {
    surface.current?.flush()
    setHistory(null)
    onTab(id)
  }
  const chooseFromMenu = (id: string) => {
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
  const stripStyle: CSSProperties & { '--dp-tab-min': string } = { '--dp-tab-min': MIN_TAB + 'px' }
  const title = (
    <>
      {narrow && <IconButton icon="arrowLeft" label="Back to chat" autoFocus onClick={onClose} />}
      <div ref={strip} className="dp-strip" style={stripStyle}>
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
      {doc && saved && <IconButton icon="openOut" label="Open as page" onClick={() => navigate('/document/' + doc.id)} />}
      {doc && saved && <ActionMenu label="Document options" size="md" align="end" width={232} items={menu} />}
      {!narrow && <IconButton icon={expanded ? 'collapse' : 'expand'} label={expanded ? 'Collapse pane' : 'Expand pane'} keys={expanded ? 'Esc' : undefined} onClick={() => onExpand(!expanded)} />}
      {!narrow && <IconButton icon="close" label="Close pane" keys={expanded ? undefined : 'Esc'} onClick={onClose} />}
    </span>
  )
  return (
    <Panel as="aside" className="as-art dp" aria-label={docs.length ? 'Document pane' : 'Chat details'} title={title} actions={actions} bodyClassName="dp-body">
      <div ref={body} role="tabpanel" id={panelId} aria-labelledby={`${panelId}-${tab}`} className="dp-panel" data-split-hold>
        {doc
          ? <PaneDocument key={doc.id} doc={doc} building={doc.id === making ? building : null} width={width} box={body} surface={surface} history={history === doc.id}
            onHistory={open => setHistory(open ? doc.id : null)} onAskLegan={onAskLegan} onAskAbout={onAskAbout} />
          : details}
      </div>
    </Panel>
  )
}
