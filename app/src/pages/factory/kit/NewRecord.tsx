import { useEffect, useId, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react'
import type { Block } from '../../../../../shared/index.ts'
import { Button, Dialog, Icon, IconButton, Input, Menu, Textarea, Tooltip, openDialog, toast, useCut, usePopover } from '../../../design-system/index.ts'
import { saveDraft } from '../../../lib/drafts.ts'
import { ApiError, newRequestId, same } from '../../../lib/remote/index.ts'
import { navigate } from '../../../lib/router.ts'
import { getState, useStore } from '../../../lib/store.ts'
import '../../issue/issue.css'
import { arrived } from '../api.ts'
import type { DraftKey, Fields } from './edits.ts'
import { KINDS, recordPath, type RecordKind } from './kinds.ts'
import { tooLong } from './limits.ts'
import { editRecord } from './useEdits.ts'
import './kit.css'

type Draft<E> = { title: string; text: string; project: string | null; requestId: string; extra: E }

type Input = { requestId: string; project: string; title: string; body: Block[] }

type Made = { id: string; key: string }

const UNREACHED = 'Legan can’t be reached. Your text is kept here.'

const blocksOf = (text: string): Block[] => text.split('\n').filter(line => line.trim())
  .map((line, i) => /^\s*[-*] /.test(line) ? { id: `b${i + 1}`, type: 'li', text: line.replace(/^\s*[-*] /, '') } : { id: `b${i + 1}`, type: 'p', text: line.trim() })

const draftKey = (kind: RecordKind, project: string | null): DraftKey => `factory:new:${kind}:${project ?? 'any'}`

function draftAt<E>(key: string): Draft<E> | null {
  try {
    const draft = JSON.parse(getState().composerDrafts[key] ?? 'null') as Draft<E> | null
    return draft && typeof draft.title === 'string' && typeof draft.text === 'string' && typeof draft.requestId === 'string' ? draft : null
  } catch {
    return null
  }
}

const isBlank = (extra: Fields, given: Fields): boolean =>
  Object.entries(extra).every(([field, value]) => value == null || value === '' || (Array.isArray(value) && !value.length) || same(value, given[field]))

export type NewRecordOptions<E extends Fields> = {
  kind: RecordKind
  project: string | null
  extra: E
  chosen?: Partial<E>
  carried?: string
  carriedText?: string
  keptAt?: DraftKey
  send: (input: Input, extra: E) => Promise<Made>
  close: () => void
}

export function useNewRecord<E extends Fields>({ kind, project, extra, chosen, carried = '', carriedText = '', keptAt, send, close }: NewRecordOptions<E>) {
  const [key] = useState(() => keptAt ?? draftKey(kind, project))
  const [draft, setDraft] = useState<Draft<E>>(() => {
    const kept = draftAt<E>(key)
    return kept ? { ...kept, title: kept.title || carried, extra: { ...extra, ...kept.extra, ...chosen } } : { title: carried, text: carriedText, project, requestId: newRequestId(kind.toLowerCase()), extra: { ...extra, ...chosen } }
  })
  const [given, setGiven] = useState<Fields>(() => ({ ...extra, ...chosen }))
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle')
  const [problem, setProblem] = useState<string | null>(null)
  const [untitled, setUntitled] = useState(false)
  const title = useRef<HTMLInputElement>(null)
  const here = useRef(true)
  const sending = useRef(false)
  useEffect(() => {
    here.current = true
    return () => { here.current = false }
  }, [])
  useEffect(() => {
    if (carried && title.current?.value === carried) title.current.select()
  }, [carried])
  const made = useRef(false)
  useEffect(() => {
    if (made.current) return
    const empty = (!draft.title.trim() || draft.title === carried) && (!draft.text.trim() || draft.text === carriedText) && isBlank(draft.extra, given)
    saveDraft(key, empty ? '' : JSON.stringify(draft))
  }, [key, draft, given, carried, carriedText])

  const set = (fields: Partial<Omit<Draft<E>, 'requestId' | 'extra'>>) => {
    setDraft(d => ({ ...d, ...fields, ...(fields.project !== undefined && fields.project !== d.project && { requestId: newRequestId(kind.toLowerCase()) }) }))
    if (fields.title !== undefined) setUntitled(false)
  }

  async function create() {
    if (sending.current) return
    const { name, collection } = KINDS[kind]
    if (!draft.title.trim()) {
      setUntitled(true)
      title.current?.focus()
      return
    }
    if (!draft.project) return setProblem('Choose a project first.')
    const input = { requestId: draft.requestId, project: draft.project, title: draft.title.trim(), body: blocksOf(draft.text) }
    const long = tooLong({ ...draft.extra, ...input })
    if (long) return setProblem(long)
    sending.current = true
    setState('busy')
    setProblem(null)
    try {
      const record = await send(input, draft.extra)
      await arrived(collection, record.id)
      const saved = record as unknown as Fields
      const typedSince = Object.fromEntries(Object.entries({ title: input.title, body: input.body, ...draft.extra }).filter(([field, value]) => field in saved && !same(saved[field], value)))
      if (Object.keys(typedSince).length) editRecord(collection, record.id, typedSince)
      made.current = true
      saveDraft(key, '')
      toast(`${record.key} created`, { action: 'View', onAction: () => navigate(recordPath(kind, record.key)) })
      if (here.current) close()
    } catch (error) {
      const sentence = error instanceof ApiError && !error.network && error.status < 500 ? error.message : UNREACHED
      if (!here.current) toast(`The ${name.toLowerCase()} wasn’t created. Your text is kept in the composer.`, { tone: 'error' })
      setState('failed')
      setProblem(sentence)
    } finally {
      sending.current = false
    }
  }

  const setExtra = (fields: Partial<E>) => setDraft(d => ({ ...d, extra: { ...d.extra, ...fields } }))
  const preset = (fields: Partial<E>) => {
    setGiven(before => ({ ...before, ...fields }))
    setExtra(fields)
  }

  return { kind, draft, set, setExtra, preset, state, problem, untitled, title, create, close }
}

type NewRecordProps = {
  form: Omit<ReturnType<typeof useNewRecord<Fields>>, 'setExtra' | 'preset'>
  placeholder: string
  chips?: ReactNode
  children?: ReactNode
}

export function NewRecord({ form, placeholder, chips, children }: NewRecordProps) {
  const { kind, draft, set, state, problem, untitled, title, create, close } = form
  const { name } = KINDS[kind]
  const [wide, setWide] = useState(false)
  const text = useRef<HTMLTextAreaElement>(null)
  const projects = useStore(s => s.projects)
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.nativeEvent.isComposing) return
    e.preventDefault()
    void create()
  }
  return (
    <Dialog width={wide ? 820 : 750} top={wide ? 54 : 117} className={'ni' + (wide ? ' wide' : '')} label={`New ${name.toLowerCase()}`} onClose={close} initialFocus={title}>
      <div className="ni-frame" onKeyDown={onKey}>
        <div className="ni-head">
          <span className="fac-ni-name">New {name.toLowerCase()}</span>
          <span className="spacer" />
          <IconButton size="sm" icon={wide ? 'collapse' : 'expand'} label={wide ? 'Collapse' : 'Expand'} onClick={() => setWide(v => !v)} />
          <IconButton size="sm" icon="close" label="Close" keys="Esc" onClick={close} />
        </div>
        <div className="ni-body">
          <div className="ni-fields fac-ni-fields">
            <Input bare ref={title} className={'ni-title' + (untitled ? ' error' : '')} invalid={untitled} placeholder={`${name} title`} aria-label={`${name} title`} value={draft.title}
              onChange={e => set({ title: e.target.value })}
              onKeyDown={e => {
                if (e.key !== 'Enter' || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return
                e.preventDefault()
                text.current?.focus()
              }} />
            <Textarea bare autoSize ref={text} rows={1} className="ni-desc" placeholder={placeholder} aria-label="Description" value={draft.text} onChange={e => set({ text: e.target.value })} />
            {children}
          </div>
          <div className="ni-foot">
            <div className="ni-chips">
              <ComposerChip icon="project" label={projects.find(p => p.id === draft.project)?.name ?? 'Project'} on={!!draft.project} menuLabel="Project" search
                items={projects.map(p => ({ id: p.id, label: p.name, icon: 'project', radio: true, checked: p.id === draft.project, onSelect: () => set({ project: p.id }) }))} />
              {chips}
            </div>
            <div className="ni-submit"><Button kind="primary" size="sm" loading={state === 'busy'} onClick={() => void create()}>{state === 'failed' ? 'Try again' : `Create ${name.toLowerCase()}`}</Button></div>
          </div>
          {problem && <p className="fac-ni-error" role="alert">{problem}</p>}
        </div>
      </div>
    </Dialog>
  )
}

type ComposerChipProps = { icon: string; iconNode?: ReactNode; label: string; on: boolean; menuLabel: string; items: ComponentProps<typeof Menu>['items']; search?: boolean; width?: number; hint?: string; iconOnly?: boolean; startOpen?: boolean }

export function ComposerChip({ icon, iconNode, label, on, menuLabel, items, search, width = 280, hint = '', iconOnly, startOpen }: ComposerChipProps) {
  const menu = usePopover<HTMLButtonElement>()
  const [text, cut] = useCut<HTMLSpanElement>()
  const about = useId()
  useEffect(() => {
    if (startOpen) menu.show()
  }, [])
  return (
    <>
      <Tooltip label={cut || iconOnly ? label : hint}>
        {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
        <button ref={menu.ref} type="button" className={'ni-chip' + (on ? ' on' : '') + (iconOnly ? ' solo' : '')} aria-haspopup="menu" aria-expanded={menu.open} aria-label={iconOnly ? label : undefined} aria-describedby={hint ? about : undefined} onClick={menu.toggle}>
          {iconNode ?? <Icon name={icon} />}{on && <span className="sr-only">{menuLabel}: </span>}{!iconOnly && <span ref={text} className="ni-chip-label">{label}</span>}
        </button>
      </Tooltip>
      {hint && <span id={about} hidden>{hint}</span>}
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} label={menuLabel} width={width} search={!!search} items={items} />}
    </>
  )
}

let isOpen = false

export function openComposer(render: (close: () => void) => ReactNode): void {
  if (isOpen) return
  isOpen = true
  openDialog(close => <OpenComposer>{render(close)}</OpenComposer>)
}

function OpenComposer({ children }: { children: ReactNode }) {
  useEffect(() => {
    isOpen = true
    return () => { isOpen = false }
  }, [])
  return children
}
