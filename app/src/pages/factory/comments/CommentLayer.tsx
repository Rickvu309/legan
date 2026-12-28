import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import type { FactoryLink } from '../../../../../shared/index.ts'
import { Button, useHotkey } from '../../../design-system/index.ts'
import { cutText } from '../../../lib/cutText.ts'
import type { DocContent } from '../kit/spec.ts'
import { startThread } from '../kit/comments.ts'
import { CommentComposer } from '../kit/RecordComments.tsx'
import { place, quoteOf, wholeOf, type Quote } from './anchor.ts'
import { BlockButton } from './BlockButton.tsx'
import { fieldOf, passageOf, rectsOf, scrollerOf } from './passage.ts'
import { PassageBar } from './PassageBar.tsx'
import { ThreadCard } from './ThreadCard.tsx'
import type { DocComments, Placed } from './useDocComments.ts'
import { GUTTER, MARGIN_GAP, useGeometry, type Mark, type Spot } from './useGeometry.ts'
import { giveBack, usePicked } from './usePicked.ts'
import './comments.css'

type CommentLayerProps = {
  on: FactoryLink
  project: string
  content: DocContent
  column: RefObject<HTMLElement | null>
  comments: DocComments
  active: string | null
  onActive: (id: string | null) => void
  paneOpen: boolean
  onPane?: (() => void) | undefined
  onLink?: (() => void) | undefined
  cards?: boolean
  onAsk?: ((picked: { block: string | null; text: string }) => void) | undefined
  readOnly?: boolean
}

type Opener = { range: Range | null; field: HTMLElement | null }

const DRAFT = 'draft'
const SAME_LINE = 14
const SAME_ROW = 26
const CARD = 340
const FULL_BELOW = 420

const short = (text: string) => cutText(text, 61)

const threadOf = (id: string) => `[data-thread="${CSS.escape(id)}"]`

export function CommentLayer({ on, project, content, column, comments, active, onActive, paneOpen, onPane, onLink, cards = true, onAsk, readOnly = false }: CommentLayerProps) {
  const { body, criteria } = content
  const layer = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const columnOf = useCallback(() => column.current ?? layer.current?.parentElement ?? null, [column])
  const [draft, setDraft] = useState<Quote | null>(null)
  const opener = useRef<Opener>({ range: null, field: null })
  const focusNext = useRef<string | null>(null)
  const chosen = draft ? DRAFT : active

  const shown = useMemo(() => comments.threads.filter(one => one.at?.length && (!one.comment.resolvedAt || one.comment.id === active)), [comments, active])
  const open = shown.filter(one => !one.comment.resolvedAt)
  const marks = useMemo<Mark[]>(() => [
    ...shown.map(one => ({ id: one.comment.id, at: one.at! })),
    ...(draft ? [{ id: DRAFT, at: place(draft, { body, criteria }) ?? [] }] : []),
  ], [shown, draft, body, criteria])
  const geometry = useGeometry({ layer, column: columnOf, marks, active: chosen, cards, paneOpen })
  const spots = geometry?.spots ?? {}
  const { picked, clear } = usePicked(columnOf, layer, bar, !readOnly || !!onAsk)

  const lines: { middle: number; group: Placed[] }[] = []
  for (const one of open.filter(({ comment }) => spots[comment.id]).toSorted((a, b) => spots[a.comment.id]!.middle - spots[b.comment.id]!.middle)) {
    const { middle } = spots[one.comment.id]!, last = lines.at(-1)
    if (last && middle - last.middle < SAME_LINE) last.group.push(one)
    else lines.push({ middle, group: [one] })
  }

  const begin = (quote: Quote | null, from: Opener) => {
    if (!quote || readOnly) return
    opener.current = from
    clear()
    onActive(null)
    setDraft(quote)
  }
  const beginWhole = (id: string) => {
    const el = columnOf(), whole = wholeOf(id, content)
    const field = el && fieldOf(el, id)
    if (!whole || !field) return
    begin(quoteOf([whole], content, field.textContent), { range: null, field: field.dataset['criterion'] ? field.querySelector('textarea') : field })
  }
  const beginPicked = () => { if (picked) begin(quoteOf(picked.spans, content, picked.shown), { range: picked.range, field: null }) }
  const ask = () => {
    if (!picked) return
    clear()
    onAsk?.({ block: picked.spans[0]?.block ?? null, text: picked.shown })
  }
  const close = () => {
    const held = !!layer.current?.contains(document.activeElement)
    setDraft(null)
    onActive(null)
    if (held) giveBack(opener.current.range, opener.current.field)
  }
  const inPane = !paneOpen && geometry?.place === 'under' ? onPane : undefined
  const send = (text: string) => {
    if (!draft) return
    const id = startThread({ on, project, quote: draft, text })
    setDraft(null)
    onActive(id)
    inPane?.()
    if (paneOpen || inPane) giveBack(opener.current.range, opener.current.field)
    else focusNext.current = id
  }
  const openTile = (group: Placed[], tile: HTMLElement) => {
    const id = group[0]!.comment.id
    if (!paneOpen && group.some(one => one.comment.id === active)) return close()
    opener.current = { range: null, field: tile }
    setDraft(null)
    onActive(id)
    if (inPane) inPane()
    else if (!paneOpen) focusNext.current = id
  }

  useHotkey('mod+alt+m', () => {
    if (picked) return beginPicked()
    const at = document.activeElement?.closest<HTMLElement>('[data-criterion], [data-block]')
    const id = at?.dataset['criterion'] ?? at?.dataset['block']
    if (id && columnOf()?.contains(at!)) beginWhole(id)
  }, { allowInInput: true, enabled: !readOnly })
  useHotkey('mod+j', ask, { allowInInput: true, enabled: !!onAsk && !!picked })
  useHotkey('escape', close, { allowInInput: true, enabled: !!chosen })

  const act = useRef({ shown, close, onActive, covers: false })
  act.current = { shown, close, onActive, covers: geometry?.place === 'under' && !paneOpen }
  useEffect(() => {
    const el = columnOf()
    if (!el) return
    const scroller = scrollerOf(el)
    const click = ({ target, clientX: x, clientY: y }: MouseEvent) => {
      if (!(target instanceof Element) || !target.isConnected || layer.current?.contains(target)) return
      const { shown: threads, close: leave, onActive: choose, covers } = act.current
      const hit = !covers && el.contains(target) && getSelection()?.isCollapsed !== false && threads.find(({ at }) =>
        rectsOf(passageOf(el, at!)).some(rect => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom))
      if (!hit) return leave()
      opener.current = { range: null, field: null }
      setDraft(null)
      choose(hit.comment.id)
    }
    scroller.addEventListener('click', click)
    return () => scroller.removeEventListener('click', click)
  }, [columnOf])

  const margin = geometry?.place === 'margin'
  const kept = useRef<Spot | undefined>(undefined)
  kept.current = draft ? spots[DRAFT] ?? kept.current : undefined
  const spotOf = (id: string) => id === DRAFT ? kept.current : spots[id]
  const ready = !!chosen && (margin ? geometry.tops[chosen] !== undefined : !!spotOf(chosen))

  useLayoutEffect(() => {
    const id = focusNext.current
    const card = id && layer.current?.querySelector<HTMLElement>(`article${threadOf(id)}`)
    if (!card) return
    focusNext.current = null
    card.focus({ preventScroll: true })
  })
  useEffect(() => {
    if (!ready || (paneOpen && chosen !== DRAFT)) return
    const frame = requestAnimationFrame(() => layer.current?.querySelector(chosen === DRAFT ? '.cmt-draft' : `article${threadOf(chosen)}`)?.scrollIntoView({ block: 'nearest' }))
    return () => cancelAnimationFrame(frame)
  }, [chosen, ready, margin, paneOpen])

  const before = useRef<string[]>([])
  const ids = open.map(one => one.comment.id)
  useLayoutEffect(() => {
    const last = before.current
    before.current = ids
    if (paneOpen) return
    const lost = !document.activeElement || document.activeElement === document.body
    const gone = last.filter(id => !ids.includes(id))
    if (!gone.length) return
    const at = last.indexOf(gone[0]!)
    if (active && gone.includes(active)) onActive(null)
    if (!lost) return
    const next = [...last.slice(at + 1), ...last.slice(0, at).toReversed()].find(id => ids.includes(id))
    const to = next && (layer.current?.querySelector<HTMLElement>(`article${threadOf(next)}`) ?? layer.current?.querySelector<HTMLElement>(`[data-tile~="${CSS.escape(next)}"]`))
    if (to) {
      to.focus({ preventScroll: true })
      if (to.closest('.is-drop')) to.scrollIntoView({ block: 'nearest' })
    } else giveBack(null, columnOf()?.querySelector<HTMLElement>('[data-block][contenteditable=true]') ?? null)
  })

  const styleOf = (id: string): CSSProperties | undefined => {
    const spot = spotOf(id)
    if (!geometry || !spot) return undefined
    const { start, edge, card, tops } = geometry
    if (margin) return { top: tops[id] ?? spot.top - 8, left: edge + MARGIN_GAP, width: card }
    if (geometry.place === 'beside') return { top: spot.top - 8, left: edge + GUTTER, width: card }
    const full = edge - start <= FULL_BELOW
    return { top: spot.bottom + 8, left: full ? start : Math.max(start, Math.min(spot.left, edge - CARD)), width: full ? edge - start : CARD }
  }
  const drop = !paneOpen && !margin && !draft ? lines.find(({ group }) => group.some(one => one.comment.id === active)) : undefined
  const taken = (middle: number) => !margin && lines.some(line => Math.abs(line.middle - middle) < SAME_ROW)

  return (
    <div ref={layer} className="cmt-layer">
      {marks.flatMap(({ id }) => spots[id]?.boxes.map(({ whole, ...box }, i) => <div key={id + i} aria-hidden="true" className="cmt-box" data-whole={whole || undefined} data-active={id === chosen || undefined} style={box} />) ?? [])}
      {geometry && !margin && lines.map(({ middle, group }) => {
        const count = group.reduce((sum, one) => sum + one.comment.messages.length, 0)
        const on = group.some(one => one.comment.id === active)
        return (
          <Button key={group[0]!.comment.id} size="sm" kind="ghost" className="cmt-tile" data-tight={!geometry.roomy || undefined} data-tile={group.map(one => one.comment.id).join(' ')} data-active={on || undefined}
            style={{ top: middle - 12, left: geometry.edge + (geometry.roomy ? 8 : 2) }} aria-expanded={paneOpen ? undefined : on}
            aria-label={`${count} ${count === 1 ? 'comment' : 'comments'} on “${short(group[0]!.comment.quote!.text)}”`} onClick={event => openTile(group, event.currentTarget)}>{count > 99 ? '99+' : count}</Button>
        )
      })}
      {geometry && !readOnly && !draft && !picked && <BlockButton column={columnOf} layer={layer} left={geometry.edge} roomy={geometry.roomy} taken={taken} geometry={geometry} onStart={beginWhole} />}
      {geometry && picked && !draft && <PassageBar bar={bar} picked={picked} start={geometry.start} edge={geometry.edge} onAsk={onAsk && ask} onComment={readOnly ? undefined : beginPicked} onLink={onLink && (() => { clear(); onLink() })} />}
      {margin && open.map(placed => {
        const { id } = placed.comment
        return spots[id] && <Stand key={id} id={id} style={styleOf(id)} strong={id === chosen}><ThreadCard placed={placed} active={id === chosen} onActive={next => { setDraft(null); onActive(next) }} /></Stand>
      })}
      {drop && (
        <div className="cmt-stand is-drop" style={active ? styleOf(active) : undefined}>
          {drop.group.map(placed => <ThreadCard key={placed.comment.id} placed={placed} active={placed.comment.id === active} onActive={onActive} />)}
        </div>
      )}
      {draft && kept.current && (
        <Stand id={DRAFT} style={styleOf(DRAFT)} strong>
          <div className="cmt-card cmt-draft" data-active role="group" aria-label={`Comment on “${short(draft.text)}”`}>
            <CommentComposer key={draft.block} autoFocus draftKey={`factory:comment:${on.kind}:${on.id}:${draft.block}`} placeholder="Add a comment…" onSend={send} onCancel={close} />
          </div>
        </Stand>
      )}
    </div>
  )
}

function Stand({ id, style, strong, children }: { id: string; style: CSSProperties | undefined; strong: boolean; children: ReactNode }) {
  return <div className="cmt-stand" data-stand={id} data-active={strong || undefined} style={style}>{children}</div>
}
