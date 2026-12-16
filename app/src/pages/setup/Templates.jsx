import { useRef, useState } from 'react'
import { useStore } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import {
  SettingsSection, SettingsCard, SettingsRow, Button, Icon, Select, Input, Field, Checkbox, Chip, FormDialog, EmptyState, openDialog, toast,
} from '../../design-system'
import { Page, Val, TextField, RowMenu, confirmDialog } from '../settings/kit.jsx'
import { DOC_TYPES, docTypeLabel, setDefault, validateTemplate, addTemplate, removeTemplate, renameTemplate, MAX_MB } from './model.js'

const FORMAT = { docx: { label: 'Word', icon: 'file', noun: 'Documents' }, pptx: { label: 'PowerPoint', icon: 'bsDeck', noun: 'Decks' } }
const typesFor = format => DOC_TYPES.filter(t => t.format === format)
const defaultTypes = (defaults, id) => Object.entries(defaults).filter(([, tid]) => tid === id).map(([type]) => type)

// Sample files for reviewing the upload flow without real templates at hand.
export const SAMPLES = [
  { label: 'Sample .docx', name: 'hop-dong-dich-vu-tu-van.docx', size: 96 * 1024 },
  { label: 'Sample .pptx', name: 'bao-cao-quy-iv.pptx', size: 2.6 * 1024 * 1024 },
  { label: 'Invalid .pdf', name: 'ban-scan-hop-dong.pdf', size: 1.4 * 1024 * 1024 },
  { label: 'Too large', name: 'ho-so-thau-day-du.docx', size: 46 * 1024 * 1024 },
]

const fileTitle = f => f.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').replace(/^./, ch => ch.toUpperCase())

function UploadDialog({ close, initialType, initialFile }) {
  const firstError = initialFile ? validateTemplate(initialFile) : ''
  const firstFormat = initialFile && !firstError ? initialFile.name.split('.').pop().toLowerCase() : null
  const [file, setFile] = useState(firstFormat ? initialFile : null)
  const [error, setError] = useState(firstError)
  const [name, setName] = useState(firstFormat ? fileTitle(initialFile) : '')
  const [nameErr, setNameErr] = useState('')
  const [type, setType] = useState(initialType || (firstFormat && typesFor(firstFormat)[0].id) || null)
  const [makeDefault, setMakeDefault] = useState(true)
  const [over, setOver] = useState(false)
  const input = useRef(null)
  const format = file?.name.split('.').pop().toLowerCase()
  const options = (format ? typesFor(format) : DOC_TYPES).map(t => ({ value: t.id, label: t.label }))

  const pick = f => {
    if (!f) return
    const msg = validateTemplate(f)
    setError(msg)
    if (msg) { setFile(null); return }
    const fmt = f.name.split('.').pop().toLowerCase()
    setFile(f)
    if (!name) setName(fileTitle(f))
    if (!type || DOC_TYPES.find(t => t.id === type)?.format !== fmt) setType(typesFor(fmt)[0].id)
  }

  return (
    <FormDialog title="Upload template" submitLabel="Upload" width={520} className="s-dlg bs-upload-dlg" onClose={close}
      onSubmit={() => {
        if (!file) { setError(error || 'Choose a .docx or .pptx file.'); return }
        if (!name.trim()) { setNameErr('Name the template.'); return }
        const t = addTemplate({ file, name: name.trim(), type, makeDefault })
        close()
        toast(makeDefault ? `${t.name} is now the default for ${docTypeLabel(type)}` : `${t.name} uploaded`)
      }}>
      <Field label="File" error={error} description={file ? undefined : `Word .docx or PowerPoint .pptx, up to ${MAX_MB} MB`}>
        <label className={'bs-drop' + (over ? ' over' : '') + (error ? ' invalid' : '')}
          onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
          onDrop={e => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files[0]) }}>
          <input ref={input} type="file" accept=".docx,.pptx" className="bs-file" aria-label="Template file"
            onChange={e => { pick(e.target.files[0]); e.target.value = '' }} />
          {file ? (
            <span className="bs-drop-file">
              <span className="ico-box"><Icon name={FORMAT[format].icon} /></span>
              <span className="main"><span className="a">{file.name}</span><span className="b">{FORMAT[format].label} template</span></span>
              <span className="bs-drop-link">Replace</span>
            </span>
          ) : (
            <span className="bs-drop-empty"><Icon name="bsUpload" /><span>Drop a file here or <span className="bs-drop-link">choose one</span></span></span>
          )}
        </label>
      </Field>
      <div className="bs-samples" aria-label="Demo files">
        <span>Demo files</span>
        {SAMPLES.map(s => <Button key={s.label} size="sm" kind="ghost" onClick={() => pick({ name: s.name, size: s.size })}>{s.label}</Button>)}
      </div>
      <Field label="Name" error={nameErr}>
        <Input value={name} placeholder="Bản ghi nhớ pháp lý" onChange={e => { setName(e.target.value); setNameErr('') }} />
      </Field>
      <Field label="Document type">
        <Select variant="field" value={type} options={options} ariaLabel="Document type" placeholder="Choose a type" width={240}
          onChange={setType} style={{ width: '100%' }} />
      </Field>
      <label className="bs-check">
        <Checkbox checked={makeDefault} onChange={setMakeDefault} label="Use as the default for this type" />
        <span>Use as the default for {type ? docTypeLabel(type) : 'this type'}</span>
      </label>
    </FormDialog>
  )
}

export const openUpload = (initialType, initialFile) => openDialog(close => <UploadDialog close={close} initialType={initialType} initialFile={initialFile} />)

function TemplateRow({ t, defaults }) {
  const types = defaultTypes(defaults, t.id)
  const others = typesFor(t.format).filter(d => !types.includes(d.id))
  return (
    <div className="bs-tpl">
      <a className="bs-tpl-main" href={'#/beta/setup/templates/' + t.id}>
        <span className="ico-box"><Icon name={FORMAT[t.format].icon} /></span>
        <span className="main">
          <span className="a">{t.name}</span>
          <span className="b">{t.file}<span className="s-meta-gap" />{t.size}<span className="s-meta-gap" />{t.builtIn ? 'Included with Legan' : 'Uploaded ' + t.uploaded}</span>
        </span>
        <span className="bs-tpl-chips">
          {types.slice(0, 2).map(type => <Chip key={type}>{docTypeLabel(type)}</Chip>)}
          {types.length > 2 && <Chip>+{types.length - 2}</Chip>}
        </span>
      </a>
      <RowMenu label={`Actions for ${t.name}`} items={[
        { id: 'preview', label: 'Preview', icon: 'details', onSelect: () => navigate('/beta/setup/templates/' + t.id) },
        ...(others.length ? [{
          id: 'default', label: 'Set as default for', icon: 'check',
          submenu: others.map(d => ({ id: d.id, label: d.label, onSelect: () => { setDefault(d.id, t.id); toast(`${t.name} is now the default for ${d.label}`) } })),
        }] : []),
        ...(t.builtIn ? [] : [{ id: 'remove', label: 'Remove', icon: 'trash', danger: true, onSelect: () => confirmRemove(t) }]),
      ]} />
    </div>
  )
}

function confirmRemove(t, after) {
  confirmDialog({
    title: `Remove ${t.name}?`, danger: true, confirm: 'Remove',
    body: 'Document types that use it switch to the Legan standard template. Existing documents keep their formatting.',
    onConfirm: () => { removeTemplate(t.id); toast('Template removed'); after?.() },
  })
}

export function Templates() {
  const { items, defaults } = useStore(s => s.setupTemplates)
  return (
    <Page title="Templates" sub="Legan formats new documents and decks with these files."
      actions={<Button kind="primary" icon="bsUpload" onClick={() => openUpload()}>Upload template</Button>}>
      {['docx', 'pptx'].map(format => {
        const list = items.filter(t => t.format === format)
        return (
          <SettingsSection key={format} className="s-section" title={FORMAT[format].noun}>
            <SettingsCard flush>
              {list.map(t => <TemplateRow key={t.id} t={t} defaults={defaults} />)}
            </SettingsCard>
          </SettingsSection>
        )
      })}
      <SettingsSection className="s-section" title="Default for each type" description="New documents of each type start from this template.">
        <SettingsCard flush>
          {DOC_TYPES.map(d => (
            <SettingsRow key={d.id} label={d.label} description={FORMAT[d.format].label}>
              <Select variant="field" value={defaults[d.id]} ariaLabel={`Default for ${d.label}`} width={260} align="end" style={{ width: 200 }}
                options={items.filter(t => t.format === d.format).map(t => ({ value: t.id, label: t.name }))}
                onChange={(id, o) => { setDefault(d.id, id); toast(`${o.label} is now the default for ${d.label}`) }} />
            </SettingsRow>
          ))}
        </SettingsCard>
      </SettingsSection>
    </Page>
  )
}

/* ---------- Detail and preview ---------- */

function Lines({ n, short }) {
  return Array.from({ length: n }, (_, i) => <i key={i} className={'bs-line' + (short && i === n - 1 ? ' short' : '')} />)
}

function DocPreview({ t }) {
  return (
    <div className="bs-paper" style={{ fontFamily: `"${t.font}", serif` }} aria-label={`Preview of ${t.name}`} role="img">
      {t.header === 'National motto' && (
        <div className="bs-motto">
          <div className="org">MINH CORP<br /><span>Số: 125/2026/CV-MC</span></div>
          <div className="nat">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM<br /><span>Độc lập - Tự do - Hạnh phúc</span></div>
        </div>
      )}
      {t.header === 'Firm letterhead' && <div className="bs-letterhead"><b>MINH CORP</b><span>Tầng 12, 54 Liễu Giai, Ba Đình, Hà Nội</span></div>}
      <div className="bs-paper-title">{t.name.toUpperCase()}</div>
      {t.sections.map((s, i) => (
        <div key={s} className="bs-paper-sec">
          <div className="h">{i + 1}. {s}</div>
          <Lines n={i === 0 ? 3 : 5} short />
        </div>
      ))}
      <div className="bs-sign"><b>TM. MINH CORP</b><span>Vũ Minh Quân</span></div>
    </div>
  )
}

function DeckPreview({ t }) {
  const [main, accent, muted] = t.colors
  return (
    <div className="bs-slides" role="img" aria-label={`Preview of ${t.name}`} style={{ fontFamily: `"${t.font}", sans-serif` }}>
      <div className="bs-slide cover" style={{ background: main }}>
        <span className="bar" style={{ background: accent }} />
        <b>{t.sections[0]}</b><small>Minh Corp, tháng 12/2026</small>
      </div>
      {t.sections.slice(1).map((s, i) => (
        <div key={s} className="bs-slide">
          <b style={{ color: main }}>{s}</b>
          {i === 1
            ? <span className="chart">{[40, 62, 55, 80].map((h, j) => <i key={j} style={{ height: h + '%', background: j === 3 ? accent : muted }} />)}</span>
            : <span className="lines"><Lines n={3} short /></span>}
          <small>{i + 2}</small>
        </div>
      ))}
    </div>
  )
}

export function TemplateDetail({ id }) {
  const t = useStore(s => s.setupTemplates.items.find(x => x.id === id))
  const defaults = useStore(s => s.setupTemplates.defaults)
  if (!t) {
    return (
      <div style={{ height: '100%' }}>
        <EmptyState title="Template not found" text="It was removed or never existed.">
          <Button kind="primary" onClick={() => navigate('/beta/setup/templates')}>Back to templates</Button>
        </EmptyState>
      </div>
    )
  }
  const types = typesFor(t.format)
  return (
    <Page crumbs={{ to: '/beta/setup/templates', icon: 'documents', label: 'Templates', current: t.name }}>
      <div className="s-brand bs-head">
        <span className="s-icon-box"><Icon name={FORMAT[t.format].icon} size={18} /></span>
        <div style={{ marginTop: 1.5 }}>
          <h1>{t.name}</h1>
          <p>{t.file}<span className="s-meta-gap" />{t.size}<span className="s-meta-gap" />{t.builtIn ? 'Included with Legan' : 'Uploaded ' + t.uploaded}</p>
        </div>
      </div>

      <SettingsSection className="s-section" title="Preview">
        <div className="bs-preview">{t.format === 'docx' ? <DocPreview t={t} /> : <DeckPreview t={t} />}</div>
      </SettingsSection>

      <SettingsSection className="s-section" title="Default for" description="New documents of these types start from this template.">
        <SettingsCard flush>
          {types.map(d => (
            <SettingsRow key={d.id} label={d.label}>
              {defaults[d.id] === t.id
                ? <Val strong>Default</Val>
                : <Button onClick={() => { setDefault(d.id, t.id); toast(`${t.name} is now the default for ${d.label}`) }} aria-label={`Set as default for ${d.label}`}>Set as default</Button>}
            </SettingsRow>
          ))}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection className="s-section" title="What Legan reads from it">
        <SettingsCard flush>
          <SettingsRow label="Font" description={t.fontSize}><Val>{t.font}</Val></SettingsRow>
          <SettingsRow label={t.format === 'docx' ? 'Page' : 'Slide'} description={t.format === 'pptx' ? `${t.slides} sample slides` : 'Margins top, bottom, left, right'}><Val>{t.layout}</Val></SettingsRow>
          <SettingsRow label={t.format === 'docx' ? 'Header' : 'Titles'}><Val>{t.header}</Val></SettingsRow>
          <SettingsRow label="Sections" description={t.sections.join(', ')} />
        </SettingsCard>
      </SettingsSection>

      {!t.builtIn && (
        <SettingsSection className="s-section" title="Manage">
          <SettingsCard flush>
            <SettingsRow label="Name">
              <TextField value={t.name} label="Template name" validate={v => v ? '' : 'Name the template.'} normalize={v => v.trim()}
                onCommit={v => { renameTemplate(t.id, v); toast('Template renamed') }} />
            </SettingsRow>
            <SettingsRow label="Remove template" description="Types that use it switch to the Legan standard template.">
              <Button onClick={() => confirmRemove(t, () => navigate('/beta/setup/templates'))}>Remove</Button>
            </SettingsRow>
          </SettingsCard>
        </SettingsSection>
      )}
    </Page>
  )
}
