import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../../lib/store.js'
import {
  SettingsCard, Button, IconButton, Icon, Input, Textarea, Select, Field, Toggle, Tabs, FormDialog, EmptyState, openDialog, toast,
} from '../../design-system'
import { Page, RowMenu, confirmDialog } from '../settings/kit.jsx'
import { DOC_TYPES, docTypeLabel, saveGuideline, addGuideline, removeGuideline, addSuggestedGuidelines } from './model.js'

const uid = () => 'x' + Math.random().toString(36).slice(2, 8)

// Edits save on their own after a short pause, and right away when the field loses focus.
function useAutosave(id) {
  const [state, setState] = useState('idle')
  const pending = useRef(null)
  const timer = useRef(null)
  const flush = () => {
    clearTimeout(timer.current)
    if (!pending.current) return
    saveGuideline(id, pending.current)
    pending.current = null
    setState('saved')
  }
  const queue = changes => {
    pending.current = { ...pending.current, ...changes }
    setState('saving')
    clearTimeout(timer.current)
    timer.current = setTimeout(flush, 700)
  }
  useEffect(() => () => {
    clearTimeout(timer.current)
    if (pending.current) saveGuideline(id, pending.current)
  }, [id])
  return { state, queue, flush }
}

function SaveState({ state, updated }) {
  return (
    <span className={'bs-saved ' + (state === 'idle' && updated === 'Just now' ? 'saved' : state)} role="status" aria-live="polite">
      {state === 'saving' && 'Saving…'}
      {state === 'saved' && <><Icon name="check" />Saved</>}
      {state === 'idle' && (updated === 'Just now' ? <><Icon name="check" />Saved</> : `Edited ${updated}`)}
    </span>
  )
}

function Guideline({ g }) {
  const [body, setBody] = useState(g.body)
  const [examples, setExamples] = useState(g.examples)
  const save = useAutosave(g.id)
  // Take outside changes (another tab, a restore) unless this card has unsaved edits.
  useEffect(() => { if (save.state !== 'saving') setBody(g.body) }, [g.body])
  useEffect(() => { if (save.state !== 'saving') setExamples(g.examples) }, [g.examples])
  const setExample = (i, changes) => {
    const next = examples.map((x, j) => j === i ? { ...x, ...changes } : x)
    setExamples(next)
    save.queue({ examples: next })
  }
  return (
    <SettingsCard className={'bs-guide' + (g.enabled ? '' : ' off')} aria-label={g.title} role="group">
      <div className="bs-guide-head">
        <h3>{g.title}</h3>
        <span className="bs-guide-scope">{docTypeLabel(g.scope)}</span>
        <SaveState state={save.state} updated={g.updated} />
        <Toggle checked={g.enabled} label={`Use ${g.title}`} onChange={v => { saveGuideline(g.id, { enabled: v }); toast(v ? `${g.title} is on` : `${g.title} is off`) }} />
        <RowMenu label={`Actions for ${g.title}`} items={[
          { id: 'remove', label: 'Delete guideline', icon: 'trash', danger: true, onSelect: () => confirmDialog({
            title: `Delete ${g.title}?`, danger: true, confirm: 'Delete', body: 'Legan stops following it in new tasks. Documents already written stay as they are.',
            onConfirm: () => { removeGuideline(g.id); toast('Guideline deleted') },
          }) },
        ]} />
      </div>
      <Textarea bare autoSize className="bs-guide-body" value={body} aria-label={`${g.title} guideline`} spellCheck={false}
        onChange={e => { setBody(e.target.value); save.queue({ body: e.target.value }) }} onBlur={save.flush} />
      <div className="bs-examples">
        {examples.length > 0 && <div className="bs-ex-head"><span>Avoid</span><span>Write instead</span></div>}
        {examples.map((x, i) => (
          <div key={x.id} className="bs-ex">
            <Input bare className="avoid" value={x.avoid} aria-label={`Example ${i + 1} to avoid`} placeholder="What Legan should not write"
              onChange={e => setExample(i, { avoid: e.target.value })} onBlur={save.flush} />
            <Input bare className="prefer" value={x.prefer} aria-label={`Example ${i + 1} to write instead`} placeholder="What to write instead"
              onChange={e => setExample(i, { prefer: e.target.value })} onBlur={save.flush} />
            <IconButton icon="close" size="sm" label={`Remove example ${i + 1}`} onClick={() => {
              const next = examples.filter((_, j) => j !== i)
              setExamples(next)
              save.queue({ examples: next })
            }} />
          </div>
        ))}
        <Button kind="ghost" size="sm" icon="plus" className="bs-ex-add" onClick={() => {
          const next = [...examples, { id: uid(), avoid: '', prefer: '' }]
          setExamples(next)
          save.queue({ examples: next })
        }}>Add example</Button>
      </div>
    </SettingsCard>
  )
}

const SCOPES = [{ value: 'all', label: 'All documents' }, ...DOC_TYPES.map(d => ({ value: d.id, label: d.label }))]

function AddDialog({ close, scope: initialScope, onAdded }) {
  const [title, setTitle] = useState('')
  const [scope, setScope] = useState(initialScope)
  const [body, setBody] = useState('')
  const [err, setErr] = useState({})
  return (
    <FormDialog title="Add guideline" submitLabel="Add guideline" width={520} className="s-dlg" onClose={close}
      onSubmit={() => {
        const missing = { title: !title.trim(), body: !body.trim() }
        if (missing.title || missing.body) return setErr(missing)
        const g = addGuideline({ title: title.trim(), scope, body: body.trim() })
        close()
        onAdded(g)
        toast('Guideline added')
      }}>
      <Field label="Title" error={err.title && 'Name the guideline.'}>
        <Input value={title} autoFocus placeholder="Numbers and units" onChange={e => { setTitle(e.target.value); setErr({ ...err, title: false }) }} />
      </Field>
      <Field label="Applies to">
        <Select variant="field" value={scope} options={SCOPES} ariaLabel="Applies to" width={240} onChange={setScope} style={{ width: '100%' }} />
      </Field>
      <Field label="Rule" error={err.body && 'Write the rule Legan should follow.'} description="Write it the way you would brief a junior colleague.">
        <Textarea bordered rows={4} value={body} placeholder="Ghi số liệu bằng tỷ đồng, làm tròn 1 chữ số thập phân." onChange={e => { setBody(e.target.value); setErr({ ...err, body: false }) }} />
      </Field>
    </FormDialog>
  )
}

export function Guidelines() {
  const all = useStore(s => s.setupGuidelines)
  const [tab, setTab] = useState('all')
  const tabs = useMemo(() => ['all', ...DOC_TYPES.map(d => d.id)]
    .filter(id => id === 'all' || all.some(g => g.scope === id) || id === tab)
    .map(id => ({ id, label: docTypeLabel(id), count: all.filter(g => g.scope === id).length })), [all, tab])
  const list = all.filter(g => g.scope === tab)
  const openAdd = () => openDialog(close => <AddDialog close={close} scope={tab} onAdded={g => setTab(g.scope)} />)

  return (
    <Page title="Writing guidelines" sub="Rules Legan follows when it writes. Changes apply to new tasks."
      actions={all.length > 0 && <Button kind="primary" icon="plus" onClick={openAdd}>Add guideline</Button>}>
      {all.length === 0 ? (
        <div className="bs-empty">
          <EmptyState icon="edit" title="No writing guidelines yet"
            text="Tell Legan how you write: tone, Vietnamese style and how to cite sources.">
            <Button kind="primary" onClick={() => { addSuggestedGuidelines(); toast('Added 3 suggested guidelines') }}>Use suggested guidelines</Button>
            <Button onClick={openAdd}>Add your own</Button>
          </EmptyState>
        </div>
      ) : (
        <>
          <Tabs className="bs-tabs" label="Document type" tabs={tabs} value={tab} onChange={setTab} />
          <div className="bs-guides">
            {list.map(g => <Guideline key={g.id} g={g} />)}
            {list.length === 0 && <div className="bs-none">No guidelines for {docTypeLabel(tab)} yet. Guidelines for all documents still apply.</div>}
          </div>
        </>
      )}
    </Page>
  )
}
