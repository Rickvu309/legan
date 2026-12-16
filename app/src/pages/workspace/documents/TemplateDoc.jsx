import { useState } from 'react'
import { Button, Icon, Input, Popover, Textarea, openDialog, toast, usePopover } from '../../../design-system'
import { getState, patch, useStore } from '../../../lib/store.js'
import { WsDialog } from '../common.jsx'
import { suggestionsFor } from './deckModel.js'
import { missingFields } from './documentBlocks.js'
import { askLeganOnDocument, templateOf } from './documentWork.js'
import { downloadDocx } from './templateWord.js'

// Templated documents: the template's fields above the body, and the Word export that lays them out
// the way the template says (page, margins, type, header and signature).

export function TemplateFields({ doc, template, readOnly, flagged }) {
  const set = (id, value) => patch('documents', doc.id, { fields: { ...doc.fields, [id]: value } })
  if (!template.fields?.length) return null
  return (
    <section className="ws-tfields" aria-label={`${template.name} fields`}>
      {template.fields.map(f => {
        const empty = !String(doc.fields?.[f.id] || '').trim()
        const id = `tf-${doc.id}-${f.id}`
        const Field = f.multiline ? Textarea : Input
        return (
          <div key={f.id} className={'ws-tfield' + (flagged && f.required && empty ? ' wx-missing' : '')}>
            <label htmlFor={id}>{f.label}{f.required && <span className="wx-req" aria-hidden="true">*</span>}</label>
            <Field bare id={id} value={doc.fields?.[f.id] || ''} placeholder={f.placeholder || (f.required ? 'Required' : 'Optional')}
              readOnly={readOnly} required={f.required} aria-invalid={flagged && f.required && empty ? true : undefined}
              {...(f.multiline ? { autoSize: true, rows: 1 } : {})} onChange={e => set(f.id, e.target.value)} />
          </div>
        )
      })}
    </section>
  )
}

// The template layout reads `blocks`; editor-only blocks become plain paragraphs.
export function templatedContent(doc, state = getState()) {
  const blocks = (doc.body || []).map(b => {
    if (b.type === 'issue') return { ...b, type: 'p', text: [b.ref, state.issues.find(i => i.id === b.ref)?.title].filter(Boolean).join(' ') }
    if (b.type === 'doc') return { ...b, type: 'p', text: state.documents.find(d => d.id === b.ref)?.title || '' }
    if (b.type === 'check') return { ...b, type: 'li', text: (b.done ? '☑ ' : '☐ ') + b.text }
    return b
  })
  return { title: doc.title, fields: doc.fields || {}, guidelines: doc.guidelines || [], blocks }
}

function MissingDialog({ missing, close, onFill, onExport }) {
  return (
    <WsDialog title="Some required fields are empty" onClose={close} width={460}>
      <div className="ws-missing">
        <p>The Word file will have gaps where these go:</p>
        <ul>{missing.map(f => <li key={f.id}>{f.label}</li>)}</ul>
      </div>
      <div className="ws-dfoot">
        <Button kind="ghost" onClick={() => { close(); onExport() }}>Export anyway</Button>
        <Button kind="primary" autoFocus onClick={() => { close(); onFill() }}>Fill in fields</Button>
      </div>
    </WsDialog>
  )
}

// Warns before exporting with empty required fields. `onFill` shows and focuses the first one.
export async function exportTemplated(docId, { onFill, force = false } = {}) {
  const state = getState()
  const doc = state.documents.find(d => d.id === docId)
  const template = templateOf(doc, state)
  const missing = missingFields(doc, template)
  const run = async () => {
    try {
      await downloadDocx(templatedContent(getState().documents.find(d => d.id === docId)), template)
    } catch {
      toast('Could not download this document. Try again.', { tone: 'error' })
    }
  }
  if (missing.length && !force) {
    openDialog(close => <MissingDialog missing={missing} close={close} onExport={run}
      onFill={() => { onFill?.(); requestAnimationFrame(() => document.getElementById(`tf-${docId}-${missing[0].id}`)?.focus()) }} />)
    return
  }
  await run()
}

const DOC_SUGGESTIONS = ['Draft the body from the fields', 'Check it against the template’s guidelines', 'Make it more formal']

// Ask Legan to work on a deck or a templated document. It becomes an agent session on an issue.
export function AskLeganButton({ doc }) {
  const pop = usePopover()
  const [prompt, setPrompt] = useState('')
  const issue = useStore(s => doc.issue && s.issues.find(i => i.id === doc.issue))
  const deck = doc.kind === 'deck'
  const suggestions = deck ? suggestionsFor('deck', null, doc.slides.length) : DOC_SUGGESTIONS
  const start = text => {
    if (!text.trim()) return
    if (askLeganOnDocument(doc.id, text)) { setPrompt(''); pop.close() }
  }
  return (
    <>
      <Button ref={pop.ref} className="as-agent-trigger ws-agent" icon="agent" aria-expanded={pop.open} aria-haspopup="dialog" onClick={pop.toggle}>
        <span className="agent-label">Ask Legan</span>
      </Button>
      {pop.open && (
        <Popover anchor={pop.anchor} onClose={pop.close} align="end" width={360} label={deck ? 'Ask Legan to build or revise this deck' : 'Ask Legan about this document'}>
          <form className="ws-ask" onSubmit={e => { e.preventDefault(); start(prompt) }}>
            <div className="ws-ask-h">{deck ? 'Ask Legan to build or revise this deck' : 'Ask Legan to work on this document'}</div>
            <Textarea autoFocus autoSize rows={3} value={prompt} placeholder={deck ? 'For example, build a 6 slide storyline from the project files' : 'What should Legan write or check?'}
              aria-label="Request" onChange={e => setPrompt(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); start(prompt) } }} />
            <div className="ws-ask-suggest">
              {suggestions.map(s => <button key={s} type="button" className="ws-ask-chip" onClick={() => start(s)}>{s}</button>)}
            </div>
            <div className="ws-ask-foot">
              <span className="ws-ask-issue">
                <Icon name="issue" />
                {issue ? <>Runs on <a href={'#/issue/' + issue.id}>{issue.id}</a></> : 'Creates an issue for this work'}
              </span>
              <Button kind="primary" size="sm" type="submit" kbd="⌘↵" disabled={!prompt.trim()}>Start</Button>
            </div>
          </form>
        </Popover>
      )}
    </>
  )
}
