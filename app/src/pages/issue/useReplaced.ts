import { useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { toast } from '../../design-system/index.ts'
import type { IssueTemplate } from '../../../../shared/index.ts'
import { fromTemplate, undone, type Draft, type Replaced } from './issueDrafts.ts'
import { hasInputs, toolOf } from './office.ts'

export function useReplaced(form: Draft, setForm: Dispatch<SetStateAction<Draft>>) {
  const [replaced, setReplaced] = useState<Replaced | null>(null)
  const [ended, setEnded] = useState<Draft | null>(null)
  const own = useMemo(() => replaced && undone(form, replaced), [form, replaced])
  const kept = own && (!ended || ended === form) ? own : form
  const last = useRef(form)
  last.current = form
  const open = useRef<Replaced | null>(null)
  const given = useRef<Draft | null>(null)
  const dismiss = useRef<(() => void) | undefined>(undefined)
  const forget = () => {
    open.current = null
    setReplaced(null)
  }
  const settle = () => {
    forget()
    dismiss.current?.()
  }
  const isMine = (field: 'title' | 'description') => !!kept[field].trim() && kept[field] !== given.current?.[field] && (field !== 'title' || kept.title !== toolOf(kept.tool)?.name)
  const applyTemplate = (template: IssueTemplate) => {
    const inputs = hasInputs(kept.tool), mine = isMine('title') || isMine('description')
    const applied = fromTemplate(kept, template)
    given.current = applied
    setForm(applied)
    if (!inputs && !mine) return settle()
    const next = { before: kept, applied }
    const show = () => {
      open.current = next
      setReplaced(next)
      setEnded(null)
      return () => {
        if (open.current !== next) return
        open.current = null
        setEnded(last.current)
      }
    }
    show()
    dismiss.current = toast(inputs ? 'Inputs discarded' : 'Your text was replaced', { action: 'Undo', replaceKey: 'issue-template', onShow: show, onAction: () => {
      if (open.current !== next) return
      forget()
      setForm(now => undone(now, next))
    } })
  }
  return { kept, applyTemplate, settle }
}
