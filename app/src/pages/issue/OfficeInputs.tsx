import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { Button, Field, Icon, IconButton, Inline, Input, Menu, ProgressRing, Stack, Text, Textarea, usePopover } from '../../design-system/index.ts'
import { useStore } from '../../lib/store.ts'
import { useUploads } from '../../lib/uploads/uploads.ts'
import { documentMark } from '../../lib/documentMark.ts'
import type { Doc } from '../../../../shared/index.ts'
import { chosenName, chosenTitle, openTool, pointsToIssue, problems, sendingFiles, showsAtOnce, takes, toolOf, toolStart, valueOf, withoutGone, type Choices, type ToolDraft, type ToolFile } from './office.ts'
import { OFFICE_TOOLS, type OfficeToolInput } from './officeTools.ts'

export type ChipData = { key: string; label: string; icon: string; state?: string; progress?: number; error?: string | undefined; rm: () => void }

export const toolItems = (onSelect: (id: string) => void) => OFFICE_TOOLS.map(tool => ({
  id: tool.id, label: tool.name, icon: tool.result === 'PowerPoint' ? 'deck' : 'docRow', trail: tool.result, onSelect: () => onSelect(tool.id),
}))

const sending = sendingFiles()

export function useOffice(draft: ToolDraft | null, keep: (change: (draft: ToolDraft | null) => ToolDraft | null) => void, documents: readonly Doc[]) {
  const templates = useStore(s => s.documentTemplates)
  const choices: Choices = { templates, documents: documents.map(doc => ({ id: doc.id, name: chosenTitle(doc) })) }
  const [asked, setAsked] = useState(false)
  const root = useRef<HTMLElement>(null)
  const files = sending.now(draft?.files ?? [])
  const changeFiles = (fn: (list: ToolFile[]) => ToolFile[], key?: string) => {
    if (key) sending.settle(key, fn)
    keep(now => now && { ...now, files: sending.change(now.files, fn) })
  }
  const uploads = useUploads({ kept: { files, change: changeFiles } })
  const current = draft && withoutGone({ ...draft, files }, choices)
  const found = current ? problems(current, choices) : {}
  const focus = (id: string | undefined) => root.current?.querySelector<HTMLElement>(`[data-field="${id}"]`)?.focus()
  const id = draft?.id
  const first = Object.keys(found)[0] ?? toolOf(draft)?.inputs[0]?.id
  const landOn = useRef(first)
  landOn.current = first
  const opened = useRef(false)
  useEffect(() => {
    if (!id || !opened.current) return
    opened.current = false
    const frame = requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-field="${landOn.current}"]`)?.focus())
    return () => cancelAnimationFrame(frame)
  }, [id])
  return {
    draft: current, tool: toolOf(draft), documents, choices, root, uploads,
    open: (tool: string, given?: Parameters<typeof openTool>[2]) => { opened.current = true; setAsked(false); keep(now => openTool(now, tool, given)) },
    close: () => { setAsked(false); keep(() => null) },
    dropIssueText: () => keep(now => { const { issueText: _dropped, ...rest } = now ?? {}; return now && (rest as ToolDraft) }),
    set: (key: string, value: string) => keep(now => now && { ...now, values: { ...now.values, [key]: value } }),
    problem: (key: string) => (asked || showsAtOnce(found[key]) ? found[key] : undefined),
    check: () => {
      setAsked(true)
      focus(Object.keys(found)[0])
      return Object.keys(found).length === 0
    },
    start: () => (current ? toolStart(current, choices) : null),
  }
}
export type Office = ReturnType<typeof useOffice>

export function FileChip({ c }: { c: ChipData }) {
  return (
    <span className={'ni-file' + (c.state === 'failed' ? ' failed' : '')}>
      {c.state === 'uploading' ? <ProgressRing size="sm" value={c.progress} label="" /> : <Icon name={c.icon} />}{c.label}
      {c.state === 'failed' && <span className="ni-file-error">{c.error}</span>}
      <IconButton size="xs" icon="close" aria-label={'Remove ' + c.label} onClick={c.rm} />
    </span>
  )
}

export function OfficeInputs({ office }: { office: Office }) {
  const picker = useRef<HTMLInputElement>(null)
  const { tool, uploads, root } = office
  if (!tool) return null
  return (
    <Stack ref={root} className="office-inputs" gap={3}>
      <input ref={picker} type="file" multiple hidden aria-label="Attach source files" onChange={e => { uploads.add([...(e.target.files ?? [])]); e.target.value = '' }} />
      {tool.inputs.map(input => <OfficeInput key={input.id} office={office} input={input} onAttach={() => picker.current?.click()} />)}
    </Stack>
  )
}

function OfficeInput({ office, input, onAttach }: { office: Office; input: OfficeToolInput; onAttach: () => void }) {
  const { draft, choices, documents, uploads, set, dropIssueText, problem } = office
  if (!draft) return null
  const label = input.optional ? `${input.label} (optional)` : input.label
  const error = problem(input.id)
  const value = valueOf(draft, input)
  if (takes(input, 'text') || takes(input, 'number')) {
    const field = { 'data-field': input.id, value, onChange: (e: { target: { value: string } }) => set(input.id, e.target.value) }
    return (
      <Stack gap={1.5}>
        <Field label={label} {...((error || !takes(input, 'file')) && { error })}>
          {takes(input, 'number') ? <Input {...field} type="number" inputMode="numeric" min={input.min} max={input.max} />
            : <Textarea {...field} bordered autoSize rows={takes(input, 'file') ? 2 : 1} placeholder={input.example ?? undefined} />}
        </Field>
        {takes(input, 'file') && <Inline wrap gap={1.5}><Button size="sm" icon="attach" onClick={onAttach}>Attach file</Button>
          {pointsToIssue(draft, input) && <FileChip c={{ key: 'issue-text', label: 'This issue’s text', icon: 'isNwIssue', rm: dropIssueText }} />}<SourceFiles uploads={uploads} /></Inline>}
      </Stack>
    )
  }
  const template = takes(input, 'template')
  const name = chosenName(draft, input, choices)
  const items = template ? choices.templates.map(t => ({ id: t.id, label: t.name, icon: 'isNwTemplate' })) : documents.map(doc => ({ id: doc.id, label: chosenTitle(doc), icon: documentMark(doc) }))
  const attaches = takes(input, 'file') && !name
  const message = `${input.id}-problem`
  const said = { 'aria-describedby': error ? message : undefined }
  return (
    <Stack gap={1.5} role="group" aria-label={label}>
      <Text size="xs" weight="medium" tone="heading">{label}</Text>
      <Inline wrap gap={1.5}>
        {attaches && <Button {...said} data-field={input.id} size="sm" icon="attach" onClick={onAttach}>Attach file</Button>}
        {(template || (takes(input, 'document') && (name || !uploads.files.length))) && (
          <Picker {...said} label={label} field={attaches ? undefined : input.id} icon={template ? 'isNwTemplate' : 'docRow'} placeholder={template ? 'Search templates…' : 'Search documents…'}
            items={items.length ? items.map(item => ({ ...item, radio: true, checked: item.id === value, onSelect: () => set(input.id, item.id) })) : [{ id: 'none', label: template ? 'No templates yet' : 'No documents yet', disabled: true }]}>
            {name ?? (template ? 'Choose template' : 'Choose Legan document')}
          </Picker>
        )}
        {!template && name && <IconButton size="sm" icon="close" label={`Remove ${name}`} onClick={() => set(input.id, '')} />}
        {attaches && <SourceFiles uploads={uploads} />}
      </Inline>
      {error && <Text as="p" id={message} role="alert" size="xs" tone="error">{error}</Text>}
    </Stack>
  )
}

function Picker({ label, field, icon, placeholder, items, children, ...said }: { label: string; field: string | undefined; icon: string; placeholder: string; items: ComponentProps<typeof Menu>['items']; children: string; 'aria-describedby': string | undefined }) {
  const menu = usePopover<HTMLButtonElement>()
  return (
    <>
      <Button {...said} ref={menu.ref} data-field={field} size="sm" icon={icon} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>{children}<Icon name="chevronDown" /></Button>
      {menu.open && <Menu className="office-menu" anchor={menu.anchor} onClose={menu.close} align="start" width={306} label={label} search placeholder={placeholder} items={items} />}
    </>
  )
}

function SourceFiles({ uploads }: { uploads: Office['uploads'] }) {
  return uploads.files.map(file => <FileChip key={file.key} c={{ key: file.key, label: file.name, icon: 'attach', state: file.state, progress: file.progress, error: file.error, rm: () => uploads.remove(file.key) }} />)
}
