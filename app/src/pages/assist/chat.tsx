import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentProps, MouseEvent, ReactNode, Ref } from 'react'
import { Button, Collapse, DURATION, copyText, copyWithToast, Icon, IconButton, reduced, Select, Textarea, toast, Tooltip } from '../../design-system/index.ts'
import { getState, uid, useStore } from '../../lib/store.ts'
import { navigate, hrefTo } from '../../lib/router.ts'
import { answer } from './match.ts'
import { clock } from './runs.ts'
import { canStartWork, startWork } from './sessions.ts'
import { useMentions, type FindMentions } from './Mentions.tsx'
import { useSources } from './Sources.tsx'
import { WorkFiles } from './workFiles.tsx'
import { failedFiles } from './work/sendReason.ts'
import { orderSteps, toolSummary } from './toolSummary.ts'
import { duration, stampOf, useMinute } from './time.ts'
import { Markdown } from './Markdown.tsx'
import { QuotedText } from './QuotedText.tsx'
import { pageLink } from '../../lib/pageLink.ts'
import { available } from '../../lib/available.ts'
import { stateLine } from '../../lib/agent/agentSession.ts'
import { documentMark } from '../../lib/documentMark.ts'
import type { AgentChat, ChatCite, ChatMessage, ChatStep } from '../../../../shared/index.ts'
import type { useUploads } from '../../lib/uploads/uploads.ts'

type CopyRun = Pick<AgentChat, 'id' | 'kind' | 'prompt' | 'messages' | 'sessionOnly'> | (Pick<AgentChat, 'id' | 'prompt' | 'sessionOnly'> & { kind?: undefined; notes: readonly { text: string }[] })

type Answer = ReturnType<typeof answer>

type SendContext = Parameters<typeof answer>[2] & Partial<Pick<ChatMessage, 'files' | 'connection'>>

type Pending = { id: string; reply: Answer; steps: ChatStep[]; started: number }

type Stream = { id: string; label: string }

type LiveItem = { id: string; role: 'agent'; live: true; label: string }

type Item = (ChatMessage & { live?: undefined; label?: undefined }) | (LiveItem & { [K in Exclude<keyof ChatMessage, keyof LiveItem>]?: undefined })

type ToolStep = { id?: string | undefined; tool?: string | null | undefined; title?: string | undefined; detail?: string | undefined; status?: string | undefined; folded?: { tools: Record<string, number>; failed: number } | undefined }

type Action = { copy?: string | undefined; icon?: string; label?: string; onClick?: () => void }

type Scroll = { follow: () => void; show: () => void; fitRoom: () => void; offsetOf: (node: HTMLElement) => number; gap: () => number }

type FollowModel = { stick: boolean; mode: 'end' | 'top'; anchor: HTMLElement | null; room: number; base: number; gliding: boolean; scroll: Scroll | null }

type Uploads = ReturnType<typeof useUploads>

type ModelPick = Pick<ComponentProps<typeof Select>, 'value' | 'options' | 'onChange'> & { placeholder?: string | undefined }

const CITE_ICON: Partial<Record<string, string>> = { issue: 'issues', project: 'project' }

export function copyChatItem(run: CopyRun | null | undefined) {
  if (!run) return null
  const copyText = () => {
    const lines = run.kind === 'chat'
      ? run.messages.map(m => (m.role === 'user' ? 'You: ' : 'Legan: ') + m.text)
      : [run.prompt, ...run.notes.map(n => n.text)]
    copyWithToast(lines.join('\n\n'), 'Chat copied')
  }
  const text = { id: 'text', label: 'Copy chat', onSelect: copyText }
  if (run.sessionOnly) return { ...text, icon: 'copy' }
  return { id: 'copy', label: 'Copy', icon: 'copy', submenu: [
    { id: 'link', label: 'Copy link', onSelect: () => copyWithToast(pageLink('/workbench/' + run.id), 'Link copied') },
    text,
  ] }
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function linkCites(text: string, cites: readonly ChatCite[] = []) {
  let linked = text
  const chips: ChatCite[] = []
  for (const c of cites) {
    const mention = new RegExp(`(?<![\\w[/\`-])${escaped(c.label)}(?![\\w\`-])`).exec(linked)
    if (!mention || !c.to) { chips.push(c); continue }
    linked = linked.slice(0, mention.index) + `[${c.label}](${c.to})` + linked.slice(mention.index + c.label.length)
  }
  return { text: linked, chips }
}

export function Cite({ c }: { c: ChatCite }) {
  return (
    <a className="as-cite" href={hrefTo(c.to)}>
      <Icon name={c.kind === 'doc' ? documentMark({ kind: c.docKind }) : CITE_ICON[c.kind] || 'docLink'} />{c.label}
    </a>
  )
}


function stepsFor(prompt: string, reply: Answer) {
  const short = prompt.length > 32 ? prompt.slice(0, 32) + '…' : prompt
  const steps: ChatStep[] = [{ title: 'Searched your work', detail: `“${short}”` }]
  const kinds = [...new Set((reply.cites || []).map(c => c.kind))]
  for (const k of kinds) {
    const names = reply.cites.filter(c => c.kind === k).map(c => c.label).join(', ')
    steps.push(k === 'issue' ? { title: 'Looked at issues', detail: names }
      : k === 'project' ? { title: 'Read the project', detail: names }
        : { title: 'Read documents', detail: names })
  }
  return steps
}
export const summaryOf = (steps: readonly Pick<ChatStep, 'title'>[]) => steps.map(s => s.title.charAt(0).toLowerCase() + s.title.slice(1)).join(', ').replace(/^./, c => c.toUpperCase())

const THINKING_MS = 400
let answersHeld = false
export const holdAnswers = (held: boolean) => { answersHeld = held }

export function useConversation(messages: ChatMessage[], commit: (next: ChatMessage[]) => void, onStatus?: (label: string, busy: boolean) => void) {
  const [stream, setStream] = useState<Stream | null>(null)
  const ref = useRef(messages)
  ref.current = messages
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pending = useRef<Pending | null>(null)
  const commitRef = useRef(commit)
  commitRef.current = commit
  const statusRef = useRef(onStatus)
  statusRef.current = onStatus

  const settle = useCallback((stopped = false) => {
    const p = pending.current
    if (!p) return
    pending.current = null
    clearTimeout(timer.current)
    const worked = Math.max(1, Math.round((Date.now() - p.started) / 1000))
    const next: ChatMessage[] = [...ref.current, {
      id: p.id, role: 'agent', text: stopped ? 'Stopped.' : p.reply.text, cites: stopped ? [] : p.reply.cites, task: stopped ? null : p.reply.task,
      steps: stopped ? [] : p.steps, worked, stopped,
    }]
    ref.current = next
    commitRef.current(next)
    statusRef.current?.(stopped ? 'Stopped' : p.reply.cites?.length ? summaryOf(p.steps.slice(0, 2)) : 'Answered your question', false)
    setStream(null)
  }, [])

  const send = useCallback((text: string, context?: SendContext) => {
    const t = text.trim()
    if (!t || pending.current || !available('localRunner')) return
    const attachments = ref.current.length ? {} : { files: context?.files, connection: context?.connection }
    const next: ChatMessage[] = [...ref.current, { id: uid('m'), role: 'user', text: t, time: clock(), at: new Date().toISOString(), ...attachments }]
    ref.current = next
    commitRef.current(next)
    const reply = answer(getState(), t, context)
    const id = uid('m')
    pending.current = { id, reply, steps: stepsFor(t, reply), started: Date.now() }
    setStream({ id, label: stateLine('active') })
    statusRef.current?.(stateLine('active'), true)
    if (!answersHeld) timer.current = setTimeout(() => settle(), THINKING_MS)
  }, [settle])

  const stop = useCallback(() => settle(true), [settle])

  useEffect(() => () => { if (pending.current) settle() }, [settle])

  return { stream, send, stop, busy: !!stream }
}

export const Shimmer = ({ children, detail = null, still = false, className = '' }: { children?: ReactNode; detail?: ReactNode; still?: boolean; className?: string }) => (
  <p className={'as-shimmer' + (still ? ' is-still' : '') + (detail ? ' has-detail' : '') + (className ? ' ' + className : '')} role="status">
    {detail ? <><span className="as-shimmer-label">{children}</span><span className="as-shimmer-detail">{detail}</span></> : children}
  </p>
)

export { duration, stampOf }

function Fold({ head, className = '', headClass = '', defaultOpen = false, closeOnMount = false, children }: { head: ReactNode; className?: string; headClass?: string; defaultOpen?: boolean; closeOnMount?: boolean; children?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen)
  const [shown, setShown] = useState(defaultOpen)
  const box = useRef<HTMLDivElement>(null)
  const opened = useRef(defaultOpen)
  const toggle = () => { opened.current = !open; setShown(true); setOpen(o => !o) }
  useEffect(() => {
    if (!closeOnMount || box.current?.closest('[data-away]')) return
    let later: ReturnType<typeof setTimeout> | undefined
    const frame = requestAnimationFrame(() => {
      opened.current = false
      setOpen(false)
      later = setTimeout(() => { if (!opened.current) setShown(false) }, DURATION.shift)
    })
    return () => { cancelAnimationFrame(frame); clearTimeout(later) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={box} className={'as-fold ' + className}>
      <button type="button" className={'as-fold-head ' + headClass} aria-expanded={open} onClick={toggle}>
        {head}<Icon name="caretRight" className={open ? 'open' : ''} />
      </button>
      <Collapse open={open}>{shown && <div className="as-fold-body">{children}</div>}</Collapse>
    </div>
  )
}

export function WorkedFor({ seconds, stopped, children, className = '', ending = false, arrived = false }: { seconds: number; stopped?: boolean | undefined; children?: ReactNode; className?: string; ending?: boolean; arrived?: boolean }) {
  return (
    <Fold className={'as-worked ' + className + (ending ? ' is-ending' : '')} headClass={ending || arrived ? 'fade-in' : ''} defaultOpen={ending} closeOnMount={ending}
      head={`${stopped ? 'Stopped after' : 'Worked for'} ${duration(seconds)}`}>
      {children}
    </Fold>
  )
}

const TOOLS_SHOWN = 50

export function ToolsFold({ steps: given, flat = false, className = '' }: { steps: readonly ToolStep[]; flat?: boolean; className?: string }) {
  const steps = orderSteps(given)
  const { text, failed } = toolSummary(steps)
  const [all, setAll] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  const showAll = () => {
    setAll(true)
    list.current?.focus({ preventScroll: true })
  }
  const shown = all ? steps : steps.slice(0, TOOLS_SHOWN)
  const rest = steps.length - shown.length
  const listed = (
    <ul ref={list} className={'as-tools scroll-fade ' + (flat ? className : '')} tabIndex={0} aria-label="Tool steps">
      {shown.map((s, i) => (
        <li key={s.id ?? i} className={'as-tool' + (s.status === 'error' ? ' is-failed' : '')} title={[s.title, s.detail].filter(Boolean).join('  ')}>
          <span className="as-tool-name">{s.title}</span>
          {s.detail && <span className="as-tool-detail">{s.detail}</span>}
          {s.status === 'error' && <span className="as-tool-state">Failed</span>}
        </li>
      ))}
      {rest > 0 && <li className="as-tool more"><Button variant="ghost" size="sm" onClick={showAll}>{`Show ${rest} more`}</Button></li>}
    </ul>
  )
  if (flat) return listed
  return (
    <Fold className={'as-tools-fold ' + className} head={<span>{text}{failed && <span className="as-tools-failed">, {failed}</span>}</span>}>
      {listed}
    </Fold>
  )
}

const COPIED_MS = 1600

function CopyMessage({ text }: { text: string }) {
  const [status, setStatus] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    const done = await copyText(text)
    setStatus(done ? 'Copied' : 'Copy failed')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setStatus(null), COPIED_MS)
  }
  return <IconButton icon={status === 'Copied' ? 'check' : 'copy'} label={status ?? 'Copy message'} size="sm" className={status === 'Copied' ? 'done' : ''} onClick={copy} />
}

export function MsgActions({ items, align = 'start', latest = false }: { items: readonly (Action | false | null | undefined)[]; align?: string; latest?: boolean }) {
  return (
    <div className={'as-msg-acts ' + align + (latest ? ' is-latest' : '')}>
      {items.filter((a): a is Action => Boolean(a)).map(a => a.copy != null
        ? <CopyMessage key="copy" text={a.copy} />
        : <IconButton key={a.label} icon={a.icon} label={a.label} size="sm" onClick={a.onClick} />)}
    </div>
  )
}

export function PromptBubble({ text, files = [], connection, mark = null }: { text: string; files?: readonly string[] | undefined; connection?: string | null | undefined; mark?: ReactNode }) {
  const name = useStore(s => s.connections.find(c => c.id === connection)?.name)
  return (
    <div className="as-bubble">
      {mark}
      <QuotedText text={text} />
      {name && <span className="as-attached"><Icon name="connection" />{name}</span>}
      {files.map(file => <span className="as-attached" key={file}><Icon name="attach" />{file}</span>)}
    </div>
  )
}


const AT_END = 4
const ANCHOR_GAP = 12
const UP_KEYS = new Set(['PageUp', 'Home', 'ArrowUp'])
const parentOf = (node: HTMLElement) => node.offsetParent as HTMLElement | null

export function useFollow(arrivals: readonly unknown[] = []) {
  const [el, setEl] = useState<HTMLElement | null>(null)
  const ref = useCallback((node: HTMLElement | null) => setEl(node), [])
  const model = useRef<FollowModel>({ stick: true, mode: 'end', anchor: null, room: 0, base: 0, gliding: false, scroll: null })
  const [pill, setPill] = useState({ away: false, fresh: false })
  const mounted = useRef(false)

  useLayoutEffect(() => {
    if (!el) return
    const m = model.current
    m.base = parseFloat(getComputedStyle(el).paddingBottom) || 0
    const gap = () => el.scrollHeight - el.scrollTop - el.clientHeight
    const chain = (node: HTMLElement | null, stop: HTMLElement | null) => {
      let y = 0
      for (let n = node; n && n !== stop; n = parentOf(n)) y += n.offsetTop
      return y
    }
    const offsetOf = (node: HTMLElement) => {
      let n: HTMLElement | null = node
      let y = 0
      while (n && n !== el && el.contains(n)) { y += n.offsetTop; n = parentOf(n) }
      return n === el ? y : y - chain(el, n) - el.clientTop
    }
    const show = () => {
      const away = gap() > AT_END && (!m.stick || m.mode === 'top')
      if (away) el.dataset['away'] = ''
      else delete el.dataset['away']
      setPill(p => p.away === away && (away || !p.fresh) ? p : { away, fresh: away && p.fresh })
    }
    const fitRoom = () => {
      if (!m.anchor?.isConnected) { m.anchor = null; m.room = 0 }
      else {
        const content = el.scrollHeight - m.room
        m.room = Math.max(0, Math.ceil(offsetOf(m.anchor) - ANCHOR_GAP + el.clientHeight - content))
      }
      el.style.paddingBottom = m.room ? m.base + m.room + 'px' : ''
    }
    const topTarget = () => {
      const anchor = m.anchor!
      const after: HTMLElement[] = []
      for (let n = anchor.nextElementSibling; n; n = n.nextElementSibling) after.push(n as HTMLElement)
      const newest = after.length > 1 ? after.at(-1)! : anchor
      return Math.max(offsetOf(anchor), offsetOf(newest)) - ANCHOR_GAP
    }
    const follow = () => {
      fitRoom()
      if (!m.gliding && !m.stick && gap() <= AT_END) m.stick = true
      if (m.stick && !m.gliding) {
        if (m.mode === 'top' && m.anchor) {
          const target = Math.min(el.scrollHeight - el.clientHeight, topTarget())
          if (target > el.scrollTop) el.scrollTop = target
        } else el.scrollTop = el.scrollHeight
      }
      show()
    }
    const letGo = () => {
      if (el.scrollHeight - el.clientHeight <= AT_END) return
      m.stick = false
      m.gliding = false
      show()
    }
    const onWheel = (e: WheelEvent) => { if (e.deltaY < 0) letGo() }
    const onKey = (e: KeyboardEvent) => { if (UP_KEYS.has(e.key)) letGo() }
    const onPointer = (e: PointerEvent) => { if (e.target === el && e.offsetX >= el.clientWidth) letGo() }
    const onScroll = () => {
      if (!m.gliding && !m.stick && gap() <= AT_END) m.stick = true
      show()
    }
    m.scroll = { follow, show, fitRoom, offsetOf, gap }
    el.scrollTop = el.scrollHeight
    const observer = new ResizeObserver(follow)
    observer.observe(el, { box: 'border-box' })
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('wheel', onWheel, { passive: true })
    el.addEventListener('touchmove', letGo, { passive: true })
    el.addEventListener('keydown', onKey)
    el.addEventListener('pointerdown', onPointer)
    mounted.current = true
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('touchmove', letGo)
      el.removeEventListener('keydown', onKey)
      el.removeEventListener('pointerdown', onPointer)
      el.style.paddingBottom = ''
      m.scroll = null
      mounted.current = false
    }
  }, [el])

  useLayoutEffect(() => {
    const m = model.current
    if (!mounted.current || !m.scroll) return
    if (m.scroll.gap() > AT_END && (!m.stick || m.mode === 'top')) setPill({ away: true, fresh: true })
  }, arrivals) // eslint-disable-line react-hooks/exhaustive-deps

  const toEnd = useCallback(() => {
    const m = model.current
    if (!el || !m.scroll) return
    m.stick = true
    m.mode = 'end'
    m.anchor = null
    m.scroll.fitRoom()
    setPill({ away: false, fresh: false })
    const end = () => el.scrollHeight - el.clientHeight
    if (reduced()) { el.scrollTop = end(); return }
    if (end() - el.scrollTop > 2 * el.clientHeight) el.scrollTop = end() - 2 * el.clientHeight
    m.gliding = true
    const done = () => {
      el.removeEventListener('scrollend', done)
      clearTimeout(late)
      if (!m.gliding) return
      m.gliding = false
      if (m.stick) el.scrollTop = el.scrollHeight
      m.scroll?.show()
    }
    const late = setTimeout(done, 1000)
    el.addEventListener('scrollend', done)
    el.scrollTo({ top: end(), behavior: 'smooth' })
  }, [el])

  const anchor = useCallback((node: HTMLElement | null) => {
    const m = model.current
    if (!el || !node || !m.scroll) return
    m.stick = true
    m.mode = 'top'
    m.gliding = false
    const top = m.scroll.offsetOf(node) - el.scrollTop
    const inView = top >= 0 && top + node.offsetHeight <= el.clientHeight
    m.anchor = node
    if (inView) { m.room = 0; el.style.paddingBottom = ''; m.scroll.show(); return }
    m.scroll.fitRoom()
    el.scrollTop = m.scroll.offsetOf(node) - ANCHOR_GAP
    m.scroll.show()
  }, [el])

  return { ref, away: pill.away, fresh: pill.fresh, toEnd, anchor }
}

export function LatestPill({ follow, label = 'Latest' }: { follow: Pick<ReturnType<typeof useFollow>, 'away' | 'fresh' | 'toEnd'>; label?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const go = () => {
    const focused = box.current?.contains(document.activeElement)
    follow.toEnd()
    if (focused) box.current?.parentElement?.querySelector('textarea')?.focus({ preventScroll: true })
  }
  return (
    <div ref={box} className="as-latest" data-show={follow.away || undefined} inert={!follow.away || undefined}>
      <Button icon="asDown" onClick={go}>{follow.fresh ? 'New reply' : label}</Button>
    </div>
  )
}

export function Thread({ messages, stream, onTask, onEdit, onReply, onBranch, stamp, follow = true }: {
  messages: ChatMessage[]
  stream: Stream | null
  onTask?: ((task: string, issue: string | undefined) => void) | undefined
  onEdit?: ((message: ChatMessage) => void) | undefined
  onReply?: ((message: Item) => void) | undefined
  onBranch?: ((index: number) => void) | undefined
  stamp?: string | null | undefined
  follow?: boolean
}) {
  const own = useFollow([messages.length])
  const { ref: attach } = own
  const root = useCallback((node: HTMLDivElement | null) => attach(follow && node ? node.parentElement : null), [attach, follow])
  const now = useMinute()
  const head = stamp || stampOf(messages.find(m => m.at)?.at, now) || messages.find(m => m.time)?.time
  const items: Item[] = stream && !messages.some(m => m.id === stream.id) ? [...messages, { id: stream.id, role: 'agent', live: true, label: stream.label }] : messages
  const latest = items.findLastIndex(m => m.role !== 'user' && !m.live)
  const said = items.map(m => linkCites(m.text ?? '', m.cites))
  return (
    <div ref={root} className="as-thread">
      {head && <div className="as-stamp">{head}</div>}
      {items.map((m, i) => m.role === 'user'
        ? (
          <div key={m.id} className="as-msg user">
            <PromptBubble text={m.text} files={m.files} connection={m.connection} />
            <MsgActions align="end" items={[
              { copy: m.text },
              onEdit && !(stream && i === messages.length - 1) && { icon: 'edit', label: 'Edit message', onClick: () => onEdit(m) },
            ]} />
          </div>
        ) : (
          <div key={m.id} className={'as-msg agent' + (m.live ? ' live' : '')}>
            {m.live && <Shimmer>{m.label}</Shimmer>}
            {(m.worked || m.elapsed) && (m.steps?.length ?? 0) > 0 && (
              <WorkedFor seconds={(m.worked || m.elapsed)!} stopped={m.stopped}><ToolsFold steps={m.steps!} flat /></WorkedFor>
            )}
            {!m.live && <div className="as-prose"><Markdown text={said[i]!.text} breaks /></div>}
            {said[i]!.chips.length > 0 && <div className="as-cites">{said[i]!.chips.map(c => <Cite key={c.kind + c.id} c={c} />)}</div>}
            {m.task && <button type="button" className="as-suggest" onClick={() => onTask?.(m.task!, m.cites?.find(c => c.kind === 'issue')?.id)}>Start this task</button>}
            {!m.live && <MsgActions latest={i === latest} items={[
              { copy: m.text },
              onBranch && { icon: 'asBranch', label: 'Branch chat from here', onClick: () => onBranch(i) },
              onReply && { icon: 'reply', label: 'Reply', onClick: () => onReply(m) },
            ]} />}
          </div>
        ))}
    </div>
  )
}

export function ReplyPill({ value, onChange, onSend, onStop, busy: working, sending = false, stopping = false, placeholder = 'Reply…', label = placeholder.replace('…', ''), inputRef, sources = [], onSourcesChange, uploads, model, mentions }: {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  onStop?: (() => unknown) | undefined
  busy: boolean
  sending?: boolean
  stopping?: boolean
  placeholder?: string
  label?: string
  inputRef?: Ref<HTMLTextAreaElement> | undefined
  sources?: string[]
  onSourcesChange?: ((sources: string[]) => void) | undefined
  uploads?: Uploads | undefined
  model?: ModelPick | null | undefined
  mentions?: FindMentions | null | undefined
}) {
  const picker = useSources(sources, onSourcesChange ?? (() => {}), { onFiles: uploads?.add })
  const { tools, selected, chips }: Partial<typeof picker> = onSourcesChange ? picker : {}
  const busy = working || sending
  const stuck = failedFiles(uploads?.files ?? [])
  const typed = value.trim().length > 0
  const ready = typed && !uploads?.uploading && !stuck
  const field = useRef<HTMLTextAreaElement | null>(null)
  const setField = useCallback((node: HTMLTextAreaElement | null) => {
    field.current = node
    if (typeof inputRef === 'function') inputRef(node)
    else if (inputRef) inputRef.current = node
  }, [inputRef])
  const mention = useMentions(field, value, onChange, mentions ?? null)
  const focus = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains('as-reply-foot')) return
    e.preventDefault()
    field.current?.focus()
  }
  const [held, setHeld] = useState(false)
  const heldId = useId()
  if (held && (busy ? !ready : !stuck || !typed)) setHeld(false)
  const [shownBusy, setShownBusy] = useState(busy)
  const [swapped, setSwapped] = useState(false)
  const [pressedStop, setPressedStop] = useState(false)
  if (shownBusy !== busy) {
    setShownBusy(busy)
    setSwapped(true)
    setPressedStop(false)
  }
  const halting = busy && (stopping || pressedStop)
  const stopLabel = halting ? stateLine('stopping') : 'Stop responding'
  const stop = () => {
    if (halting) return
    setPressedStop(true)
    Promise.resolve(onStop?.()).catch(() => setPressedStop(false))
  }
  const circle = 'as-circle send pressable' + (swapped ? ' pop' : '')
  const keepFocus = (e: MouseEvent) => e.preventDefault()
  const thenType = (action: (() => void) | null | undefined) => () => { field.current?.focus({ preventScroll: true }); action?.() }
  return (
    <>
      {uploads?.files.length ? <WorkFiles files={uploads.files} onRemove={uploads.remove}>{chips}</WorkFiles> : selected}
      <div className={'as-reply' + (busy ? ' busy' : '')} onMouseDown={focus}>
        {mention.list}
        <Textarea bare autoSize rows={1} ref={setField} value={value} placeholder={placeholder} aria-label={label} aria-describedby={heldId}
          {...mention.field}
          onChange={e => { onChange(e.target.value); mention.look() }}
          onSelect={mention.look} onBlur={mention.close}
          onKeyDown={e => {
            if (mention.key(e)) return
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
            e.preventDefault()
            if (busy ? ready : stuck && typed) setHeld(true)
            else if (!busy && !stuck && !uploads?.uploading) onSend()
          }} />
        <div className="as-reply-foot">
          <div className="as-reply-held" id={heldId} role="status">
            {held && !busy && <span className="fade-in">{stuck}</span>}
            {held && busy && <>
              <span className="fade-in">{working ? 'Legan is still working.' : 'Your last message is still sending.'}</span>
              <Button size="sm" variant="ghost" className="fade-in" aria-label="Stop Legan" onMouseDown={keepFocus} onClick={thenType(stop)}>Stop</Button>
            </>}
          </div>
          {model && (
            <Select variant="ghost" ariaLabel="Model" placeholder={model.placeholder ?? 'Model'} className="as-reply-model" value={model.value} options={model.options}
              onChange={model.onChange} align="end" width={220} />
          )}
          {tools}
          {busy
            ? <Tooltip label={stopLabel}><button key="stop" type="button" className={circle} aria-label={stopLabel} aria-disabled={halting || undefined} onMouseDown={keepFocus} onClick={thenType(stop)}><Icon name="asStop" /></button></Tooltip>
            : <Tooltip label={stuck ?? 'Send'} {...(!stuck && { keys: '↵' })}><button key="send" type="button" className={circle + (ready ? ' ready' : '')} aria-label="Send" disabled={!ready && !(stuck && typed)} aria-disabled={stuck ? true : undefined} onMouseDown={keepFocus} onClick={thenType(stuck ? () => setHeld(true) : onSend)}><Icon name="asUp" /></button></Tooltip>}
        </div>
      </div>
    </>
  )
}

export function startTask(prompt: string, issue: string | null | undefined, context?: { id?: string | null | undefined; project?: string | null | undefined } | null) {
  if (!canStartWork()) return false
  const id = startWork({ issue, prompt, project: issue ? null : context?.project, parent: context?.id ?? null })
  if (!id) {
    toast('Legan doesn’t have access here')
    return false
  }
  navigate('/workbench/' + id)
  return true
}
